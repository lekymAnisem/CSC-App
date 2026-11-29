# Security and privacy

ExamDesk uses synthetic data in the demonstration. Before collecting applicant information, the operator must supply its controller identity, approved privacy notice, contact channels, data-processing inventory, retention schedule, and incident procedures. The deployment team should obtain DPO review for the application data, vendors and transfers under the [Philippine Data Privacy Act and implementing rules](https://privacy.gov.ph/the-data-privacy-act-and-its-irr/). Accessibility acceptance should include keyboard, zoom, screen-reader, contrast, and mobile testing against [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

## Implemented controls

- Argon2id password hashing, short-lived HttpOnly same-site access JWTs, Redis-backed rotation, session revocation, origin checks, per-account and network rates, verification tokens stored as hashes, and staff TOTP in production. Password reset and staff role changes increment the durable authentication version.
- Backend role and regional checks, owner checks for private records, short-lived presigned upload grants, signature and size checks, ClamAV quarantine, and an immutable clean copy. PDFs are delivered as attachments with a no-sniff header. Applicant and reviewer document reads are audited.
- Parameterized PostgreSQL access, transactional inventory allocation, uniqueness constraints, audited application transitions, masked analyst exports, formula-safe CSV cells, and redacted HTTP errors.
- Signed webhook verification on the raw request, replay and receipt uniqueness, documented settlement boundary and disabled production sandbox. Payment credentials are handled by the external provider adapter.
- The single-node deployment terminates HTTPS at Traefik, uses encrypted EBS storage and Kubernetes Secrets encryption, and requires verified TLS for PostgreSQL and Redis. PostgreSQL separates the runtime and migration credentials. The data services are private, with a scoped HTTPS route for presigned quarantine uploads.

## Operational responsibilities

- Keep production credentials in the cluster’s encrypted Secrets and in secured operator backups, rotate them with a controlled rollout, and restrict access to Terraform state, PostgreSQL maintenance jobs, DLQs and logs. The verification token remains in the private outbox until SMTP delivery, then the worker clears the payload. Restrict application DB access and cap backup retention accordingly.
- Define a deletion job for applicant records and audited data disposal from the controller’s retention/legal-hold decisions. Storage expiration alone does not remove associated PostgreSQL records or backups. Test document restore before transferring any real records.
- Use Prometheus and Grafana to track authorization failures, 5xx errors, DLQ depth, dependency failures, storage exceptions, oldest queue age, and abnormal traffic. Keep request bodies, cookies, credentials and uploads out of observability pipelines. Review ingress, proxy and third-party logging for incident data exposure.
- If compromise is suspected, isolate affected services, stop or suspend filing, revoke affected sessions, rotate relevant credentials, and preserve authorized audit evidence. Document incident scope and coordinate notification with the controller and DPO. Restore from a validated recovery point and reconcile confirmed records, receipts, and any unsettled requests.
