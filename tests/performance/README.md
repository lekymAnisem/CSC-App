# Test 100,000 or 200,000 application submissions

Use an AWS staging deployment you control with empty test data, an SMTP sink, and separate k6 runners. Check the credit balance and budget for staging runtime, storage, and traffic before a long run. This test creates synthetic applicants and drafts, then uses the real API to enter the waiting room, reserve slots, and submit. It measures filing throughput with pre-created sessions. Registration, ClamAV uploads, real payments, and staff review require separate workloads. [Amazon EC2 Testing Policy](https://aws.amazon.com/ec2/testing/)

## Enable backend autoscaling

On a **new** staging EC2 node, set `enable_metrics_server = true` before provisioning with Terraform. On an **existing** staging node, remove `metrics-server` from the K3s `disable` list in `/etc/rancher/k3s/config.yaml` (remove the list if it becomes empty), then run `sudo systemctl restart k3s`. The Terraform bootstrap script only runs when the instance is first provisioned. Verify `kubectl top nodes` and `kubectl -n examdesk top pods` before relying on HPA. [K3s packaged components](https://docs.k3s.io/installation/packaged-components)

Merge these values into staging's `gitops/values.site.yaml` on `deploy` and wait for Argo CD to sync. Keep the flags off on the public portfolio deployment.

```yaml
backendAutoscaling:
  enabled: true
  minReplicas: 1
  maxReplicas: 2
  targetCPUUtilization: 70
loadTesting:
  enabled: true
  skipDocumentUploads: true
```

The fixture generator already creates an exam with zero document requirements. The optional `skipDocumentUploads` flag also removes the upload step and document checks from other exams on the staging deployment, including drafts with unfinished uploads. Use it only with synthetic data. For Compose, set `SKIP_DOCUMENT_UPLOADS=true` in `.env` and recreate the API container. Both deployment defaults keep uploads enabled.

Reapply the updated Argo CD Application definition if the application already exists, so Argo CD lets HPA manage the replica count. The backend requests 250 millicores per replica. The initial CPU target of 70% corresponds to 175 millicores per replica. Start with a ceiling of two replicas and inspect allocatable CPU, memory, and PostgreSQL connections before adjusting it. HPA creates backend Pods within the existing node's capacity. PostgreSQL, Redis, the worker, and monitoring still share that node. More EC2 capacity needs a separate node-scaling design. [Kubernetes HPA](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/) · [Kubernetes node autoscaling](https://kubernetes.io/docs/concepts/cluster-administration/node-autoscaling/)

```sh
kubectl -n examdesk get hpa backend -w
kubectl -n examdesk get pods -w
kubectl -n examdesk top pods
```

For a baseline, run the same workload once with HPA disabled and once with it enabled. Keep the arrival rate, admission rate, schedule inventory, and node size the same. Prepare a fresh fixture file for each run.

## Generate a test event

First use `N=100`. Increase to 1,000, 10,000, and 50,000 before running either large target. The generator prepares its own synthetic region, address, center, and event, with one schedule and exactly `N` slots. It requires migrated tables and the seeded application roles. It prints an exam ID for reconciliation.

```sh
export N=100                            # Increase to 100000 or 200000 after the smoke test
export STAGING_URL=https://your-staging-host.example
export FIXTURES="$PWD/fixtures.json"
REMOTE="/tmp/examdesk-fixtures-$(date +%s).json"
POD=$(kubectl -n examdesk get pod -l app=backend --field-selector=status.phase=Running \
  -o jsonpath='{.items[0].metadata.name}')
kubectl -n examdesk exec "$POD" -- env SYNTHETIC_TARGET=yes \
  node dist/src/load-fixtures.js "$N" "$REMOTE"
(umask 077; kubectl -n examdesk exec "$POD" -- cat "$REMOTE" > "$FIXTURES")
kubectl -n examdesk exec "$POD" -- rm -f "$REMOTE"
```

Treat the fixture file like credentials. Distribute it securely to the load runners only, and remove their copies afterward. Keep fixture generation outside the timed run. Check DB disk, memory, and Redis usage after generating it. Use an unused local output path so you can preserve a prior run for investigation.

## Run the volume test

The default waiting room allows **5 admissions per second**. That alone sets a floor of **5 hours 33 minutes for 100k** and **11 hours 7 minutes for 200k**. Begin below this limit and compare lower and higher rates as the test progresses. Choose a starting window for each fresh fixture set.

| Applicants | Arrival window | Approximate new attempts per second |
|---:|---:|---:|
| 100 | 1m | 1.7 |
| 1,000 | 5m | 3.3 |
| 10,000 | 50m | 3.3 |
| 50,000 | 4h | 3.5 |
| 100,000 | 8h | 3.5 |
| 200,000 | 15h | 3.7 |

```sh
export ARRIVAL_WINDOW=1m               # Match the window to N using the table
SYNTHETIC_TARGET=yes BASE_URL="$STAGING_URL" MODE=filing ARRIVALS="$N" \
  ARRIVAL_WINDOW="$ARRIVAL_WINDOW" FIXTURES="$FIXTURES" PRE_ALLOCATED_VUS=25 MAX_VUS=100 \
  k6 run --summary-export="filing-$N.json" tests/performance/filing.js
```

The VU counts are starting points. Tune them from measured iteration times and queue waits. Check `dropped_iterations` and runner CPU, memory, and network before attributing a missed arrival target to the app. [k6 VU allocation](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/arrival-rate-vu-allocation/) · [Dropped iterations](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/dropped-iterations/)

## Test a filing surge separately

200,000 arrivals in 60 seconds means about **3,333 new applicants per second**, plus queue polling and submission calls. The app's admission limiter has a hard ceiling of 1,000 per second, so a 60-second arrival burst necessarily creates a backlog. A burst measures arrivals, waiting room behavior, and drain time. A successful arrival has not yet committed a filing.

After smaller ramp tests show headroom, set `ARRIVAL_WINDOW=1m` and share the workload across separate runners. Each runner uses the same `ARRIVALS`, fixture file, and `SHARD_COUNT`, with its own zero-based `SHARD_INDEX`. Start them together. The script assigns each shard a distinct range and applies its completion threshold to that range.

```sh
# Example for the first of eight runners. Set each index to 0 through 7.
SYNTHETIC_TARGET=yes BASE_URL="$STAGING_URL" MODE=filing ARRIVALS="$N" \
  ARRIVAL_WINDOW=1m FIXTURES="$FIXTURES" SHARD_COUNT=8 SHARD_INDEX=0 \
  PRE_ALLOCATED_VUS="$RUNNER_PREALLOC" MAX_VUS="$RUNNER_MAX_VUS" \
  QUEUE_WAIT_SECONDS="$MEASURED_QUEUE_DRAIN_SECONDS" \
  k6 run --summary-export=filing-shard-0.json tests/performance/filing.js
```

Size each runner for its number of waiting applicants. The script keeps a VU allocated while that applicant polls the waiting room. `QUEUE_WAIT_SECONDS` defaults to 2,700 seconds, and k6 allows that period plus one minute for the final iterations to finish unless you set `DRAIN_TIME` explicitly. If you see 429 or 5xx errors, OOM kills, pending Pods, or exhausted DB connections or Redis memory, end that stage and record the first bottleneck. Repeat with the smallest configuration change needed to isolate it. [Running large k6 tests](https://grafana.com/docs/k6/latest/testing-guides/running-large-tests/)

## Confirm what actually committed

In Grafana, watch API p95, 5xx responses, PostgreSQL connections, oldest outbox job, worker queue, Redis dependency health, and host CPU, memory, and disk. Watch k6 and ingress readiness from outside the app node. If that node goes down, its local Prometheus and Grafana go down too.

Reconcile `durable_submissions` from k6 with PostgreSQL. Replace the value of `EXAM_ID` with the exam UUID printed by the generator.

```sh
kubectl -n examdesk exec -i database-0 -- psql -U examdesk_owner -d examdesk \
  -v exam_id="$EXAM_ID" -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) AS prepared,
       count(*) FILTER (WHERE "submittedAt" IS NOT NULL) AS committed,
       count(*) - count(DISTINCT reference) AS duplicate_references
FROM "Application"
WHERE "examId" = :'exam_id'::uuid;
SQL
```

For a complete run, expect `committed = N`, `duplicate_references = 0`, and zero dropped iterations across all runners. Record the size and shape of the workload, the first bottleneck or failure, the time to recover, k6 p95/p99 and error rates, achieved throughput, queue drain time, and peak backend replicas. On disposable staging you can run a separate recovery drill by restarting the backend during a small filing test and checking that committed submissions survive. This measures restart recovery on the single node.
