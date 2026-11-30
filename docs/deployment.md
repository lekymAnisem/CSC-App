# Deploy ExamDesk on one EC2 instance

ExamDesk follows the WonderKids layout with infrastructure in `infra/terraform`, Kubernetes deployments and monitoring in `infra/helm`, and Grafana assets under `infra`. One K3s node hosts the frontend, NestJS backend, and PostgreSQL tiers. The worker and migration job reuse the backend image. Redis, SeaweedFS, ElasticMQ, ClamAV, Argo CD, Prometheus, Grafana, and Node Exporter run on the same node. Provide an external SMTP relay.

For this single-instance deployment, set `eks_enabled = false` in your Terraform variables before planning. The K3s instance has an encrypted 30 GiB gp3 root volume and is a single failure domain. GitOps can restore deployment definitions and image versions, while data recovery needs backups.

## Confirm AWS Free Tier coverage

The Terraform module selects `m7i-flex.large` with 2 vCPUs and 8 GiB. AWS lists it as Free Tier–eligible for qualifying newer accounts. The legacy EC2 micro-instance benefit does not provide 8 GiB. Confirm your plan, credit balance, and time remaining. The instance, EBS storage, public IPv4, and transfer use credits or can accrue charges depending on the account. [EC2 Free Tier](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html) · [M7i specifications](https://aws.amazon.com/ec2/instance-types/m7i/) · [Public IPv4 pricing](https://aws.amazon.com/vpc/pricing/)

```sh
aws ec2 describe-instance-types --region ap-southeast-2 \
  --filters Name=instance-type,Values=m7i-flex.large Name=free-tier-eligible,Values=true \
  --query 'InstanceTypes[].[InstanceType,MemoryInfo.SizeInMiB]' --output table
aws ec2 describe-instance-type-offerings --region ap-southeast-2 --location-type availability-zone \
  --filters Name=instance-type,Values=m7i-flex.large --query 'InstanceTypeOfferings[].Location'
```

If the instance is unavailable or your Free Tier cannot cover it, stop before applying. The module has no smaller or paid fallback. Check billing before and after deploying. K3s, image pulls, and local storage share one disk, so monitor free space closely. The PVC sizes on the default `local-path` provisioner are requests, and the application data still shares the root filesystem.

## Provision the node

1. Copy `infra/terraform/terraform.tfvars.example` to `infra/terraform/terraform.tfvars`. Set the AZ, operator IP with `/32`, your public SSH key path, and a supported [K3s release tag](https://github.com/k3s-io/k3s/releases) with Traefik v3. Set `confirm_free_tier` after confirming coverage.
2. Run `terraform -chdir=infra/terraform init`, `plan -out=examdesk.tfplan`, then `apply examdesk.tfplan` using the same `-chdir` option. Protect the resulting Terraform state. Retrieve the address with `terraform -chdir=infra/terraform output -raw public_ip`.
3. Point an application hostname and an upload hostname at the instance IP. Use trusted TLS certificates for both names. DNS-01 certificate issuance works with the 443-only public ingress. Update DNS if the auto-assigned IPv4 changes after a stop and start.
4. SSH as `ec2-user` using your SSH key. Check `sudo cloud-init status --wait` and `sudo k3s kubectl get nodes,pods -A`. K3s runs Traefik on the node and encrypts Kubernetes Secrets at rest. The security group exposes 443 to the configured clients and 22 to your operator IP. Keep the Kubernetes API private.

The node can reach external HTTPS endpoints and SMTP relays on port 465 or 587. Keep generated Terraform plans out of Git. If you manage an existing EKS cluster with this module, review the plan for managed node group replacement when adding the launch template and confirm you have VPC connectivity to the private Kubernetes API before applying. [EKS managed node group launch templates](https://docs.aws.amazon.com/eks/latest/userguide/launch-templates.html)

For local Kubernetes administration, copy `/etc/rancher/k3s/k3s.yaml` securely, keep its file mode at 600, and forward API traffic over SSH with `ssh -N -L 16443:127.0.0.1:6443 ec2-user@NODE_IP`. Use `https://127.0.0.1:16443` in the copied kubeconfig. Keep the tunnel open while running `kubectl`.

## GitHub Actions and Argo CD

1. Push this project to your GitHub repository. Set its `TURNSTILE_SITE_KEY` Actions variable for your public application hostname. Add the `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` Actions secrets for the ECR publisher and check that the registry and repository names in the workflow match your deployment. Pull requests run validation. Successful main builds publish all three ECR images under a unique release tag and upload a `gitops-release-*` artifact containing `images.yaml`.
2. To deploy with the Helm Application, promote the matching chart and source to `deploy`, and save the downloaded `images.yaml` as `gitops/values.release.yaml` on that branch. Copy `gitops/values.site.example.yaml` to `gitops/values.site.yaml` and set `appHost`. Omit `objectsHost` to use the same hostname for signed uploads. Force-add only this non-secret site values file using `git add -f gitops/values.site.yaml`. Commit and push the release files to `deploy`. If your Argo CD Application already tracks `infra/k8s`, update the three `newName` and `newTag` entries in that directory's `kustomization.yaml` with the repositories and tags from the same artifact.
3. Install a pinned, supported Argo CD release using the official non-HA install manifest. Access the UI through Kubernetes port forwarding, set a strong admin password, and configure read-only repository credentials if your repo is private. ECR repositories can remain private. If the node role cannot read ECR, create an image-pull Secret in the `examdesk` namespace with a read-only registry credential and set its name in `values.site.yaml`. [Argo CD installation](https://argo-cd.readthedocs.io/en/stable/getting_started/) · [Helm values from Git](https://argo-cd.readthedocs.io/en/stable/user-guide/multiple_sources/)
4. Set `TURNSTILE_SECRET`, `SMTP_URL`, `MAIL_FROM`, and the paths `APP_TLS_CERT` and `APP_TLS_KEY`. If you configure a separate upload hostname, also set `OBJECTS_TLS_CERT` and `OBJECTS_TLS_KEY`. Run `gitops/bootstrap-secrets.sh` once against the intended cluster. Use percent-encoded SMTP credentials in the URL. The script generates database and Redis credentials, internal TLS, metrics authentication, and the Grafana admin password. Store only real gateway settings if enabling paid production events.
5. Apply the Argo CD Application using your repository URL. The `envsubst` argument limits substitution to the repository variable and keeps the literal Argo CD values reference.

```sh
export EXAMDESK_REPO_URL=https://github.com/YOUR-OWNER/YOUR-REPO.git
envsubst '${EXAMDESK_REPO_URL}' < gitops/application.template.yaml | kubectl apply -f -
kubectl -n examdesk get deployments,statefulsets,pods,pvc
```

Argo CD creates storage and supporting services before running the Prisma migration and role seed job. It then deploys the frontend, API, worker, ingress, and monitoring. Confirm the Argo CD application is Synced and Healthy, then visit the app and check `/api/health/ready`. Portfolio sign-up skips verification by default. To require it, set `requireEmailVerification: true` in `gitops/values.site.yaml` and confirm SMTP delivery. For staff onboarding, register the operator account, request a verification link at `/account/resend` if needed, and enroll MFA. Then elevate the verified account with `kubectl -n examdesk exec deploy/backend -- node dist/src/bootstrap-admin.js operator@example.org`.

If signup returns “Request origin is not allowed,” check the exact browser address. For an Argo CD Application that tracks `infra/k8s`, set `APP_ORIGIN` in `infra/k8s/configmap.yaml` to your public origin, such as `https://exams.example.org`. Use the scheme seen by the browser at the public endpoint and a standard HTTP or HTTPS port for the Ingress. Kustomize derives the Ingress hostname and triggers a backend rollout when the origin changes. For the Helm deployment, set `appHost: exams.example.org` in `gitops/values.site.yaml`. Helm sets the corresponding HTTPS origin. Sync the change through Argo CD and open the configured address.

Only the app and signed upload routes are public in the HTTPS deployment. The upload route forwards PUT and CORS preflight requests to quarantine, and scanned files are read through the authorized API. PostgreSQL, Redis, SeaweedFS administration, Prometheus, Grafana, and Argo CD use private services. Redis and PostgreSQL clients verify internal TLS. The payments mock is disabled in the cluster.

### Test without a DNS hostname

In Argo CD, select the repository and updated branch or commit, set the source path to `infra/helm/examdesk`, and set the destination namespace to `examdesk`. You can leave Helm Values and Parameters empty for a smoke deployment. When `appHost` is empty, the chart uses localhost test access and the pinned ECR test images listed in `infra/helm/examdesk/values.yaml`. The cluster still needs permission to pull from private ECR. Override `images:` with the block from a successful release artifact when you want to test a different build.

The Argo CD Application name and its destination namespace are independent. If the destination is `csc-app` and sync reports that it does not exist, enable **Create Namespace** under the Application's sync options or bootstrap that namespace directly. For a fresh test deployment, use `EXAMDESK_NAMESPACE=csc-app EXAMDESK_TEST_ACCESS=true ./gitops/bootstrap-secrets.sh`. This creates the namespace if needed and generates database and Redis credentials and TLS certificates for services in `csc-app`. Use `kubectl -n csc-app` for commands against that deployment.

If you use Helm values files, set `testAccess.enabled: true` to explicitly select localhost access. Set `testAccess.enabled: false` and provide `appHost` and release images for the HTTPS deployment.

For a fresh test cluster, verify your Kubernetes context and bootstrap the internal secrets before syncing. After the frontend is ready, open [ExamDesk on localhost](http://localhost:18080) while the port forward is running.

```sh
kubectl config current-context
EXAMDESK_TEST_ACCESS=true ./gitops/bootstrap-secrets.sh
# Sync the Argo CD Application before port-forwarding.
kubectl -n examdesk port-forward --address localhost service/frontend 18080:8080
```

Test access uses development authentication settings and exposes the frontend through a loopback port forward. It creates no IngressRoute and still uses internal PostgreSQL and Redis TLS. Set `SMTP_URL` and `MAIL_FROM` during bootstrap if you plan to test email delivery.

### Three-tier filing deployment

For synthetic filing tests, paste the `images:` block from the release built with three-tier support into the Argo CD Helm values, and add:

```yaml
testAccess:
  enabled: true
threeTier:
  enabled: true
```

Argo CD renders two Deployments, `frontend` and `backend`, plus the `database` StatefulSet. The database image also runs a single shared Redis sidecar. Each backend pod uses the backend image for a reservation maintenance sidecar. The startup migration Job reuses the backend image. Services, ConfigMaps, a NetworkPolicy, and storage claims are Kubernetes resources that connect or configure those workloads. The frontend remains available through the localhost port forward.

This profile measures filing with synthetic data. Document uploading and email delivery are outside the profile. The waiting room, sessions, in-app notifications, and durable submissions remain enabled. Prometheus can still scrape the authenticated backend metrics through `backend-metrics`. Use an existing Prometheus and Grafana deployment for this profile.

When switching an existing test application, check the Argo CD prune preview to remove the previously deployed support workloads. The chart retains their data claims. Redis uses a separate test cache claim, so sign in again and regenerate any existing load fixtures after switching.

### SonarQube networking

Set the GitHub Actions secrets `SONAR_HOST_URL` to the base URL of the SonarQube Server and `SONAR_TOKEN` to a project analysis token for `csc-app`. The hosted runner must be able to reach that URL. A localhost address refers to the runner itself. The job checks the version endpoint first, then waits for the quality gate before allowing ECR publishing.

If you open SonarQube at `http://localhost:9000` through an SSH port forward, use the actual server's reachable URL in Actions. For private access, configure the route on the machine running SonarQube so CI can reach it even when your laptop or SSH session is off.

For a private SonarQube server, the workflow can join a Tailscale network from an ephemeral GitHub-hosted runner. Configure the server or a subnet router in your tailnet. Create a federated OIDC identity restricted to this repository's `main` branch and allow its `tag:examdesk-sonar-ci` tag to reach only the SonarQube listener. Add the `TS_OAUTH_CLIENT_ID` and `TS_AUDIENCE` Actions secrets, set the repository variable `SONAR_TAILSCALE=true`, and use the server's tailnet URL in `SONAR_HOST_URL`. In this mode the SonarQube job runs on `main`. The regular CI checks still run on pull requests. [Tailscale GitHub Action](https://tailscale.com/docs/integrations/github/github-action)

In GitHub, add `SONAR_TAILSCALE` under **Settings → Secrets and variables → Actions → Variables**. Store `SONAR_HOST_URL`, `SONAR_TOKEN`, and the Tailscale credentials on the **Secrets** tab. If **Connect to private SonarQube network** shows **Skipped** on a main run, check the variable before rerunning the job.

To use an auth key, generate a short-lived, reusable, ephemeral key tagged `tag:examdesk-sonar-ci` in the Tailscale admin console. Pre-approve the key if device approval is enabled. Save it as the GitHub Actions secret `TAILSCALE_AUTHKEY`. CI uses this key when the OIDC secret pair is incomplete or absent. Keep the tag limited to the SonarQube listener. [Tailscale auth keys](https://tailscale.com/docs/features/access-control/auth-keys)

## Monitoring and recovery

```sh
kubectl -n examdesk port-forward svc/prometheus 9090:9090
kubectl -n examdesk port-forward svc/grafana 3000:3000
```

Open Prometheus **Targets** and Grafana **ExamDesk Overview**. Grafana reads its initial admin password from the `examdesk-grafana` Secret. The dashboard includes request throughput, p95 latency, errors, slot capacity, admissions, outbox age, queue depth, retries, PostgreSQL connections, disk, CPU, and memory. Prometheus keeps up to seven days of metrics with a 1 GB retention target. The alert rules are viewable in Prometheus. [Monitoring files](../infra/grafana/README.md)

Revert the relevant release commit on `deploy` to restore the prior chart and image digests. Check migration compatibility before rollback. Back up PostgreSQL and the private object data to a separate approved storage location. Use `kubectl -n examdesk exec database-0 -- pg_dump -U examdesk_owner -d examdesk -Fc > examdesk.dump` for a database export. Test restoring both data sets. Protect backups, Secret exports, and Terraform state. The local PVCs and single-node K3s datastore will not automatically follow a replacement instance. The root EBS volume is retained on termination and can continue incurring charges until removed.

Plan to rotate internal and public certificates before they expire. Updating the internal CA requires replacing the TLS Secret and restarting PostgreSQL, Redis, the worker, and API together. The single node has no automatic failover. Use the [HPA and 100k–200k load-test runbook](../tests/performance/README.md) in isolated staging. Capacity at those volumes has not been measured on this 8 GiB deployment.
