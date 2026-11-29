# Implementation plan

| Phase | Work | Acceptance |
|---|---|---|
| 1 | Repository, schema and migrations, local dependencies, identity, RBAC | Verify account, rotate session, reject cross-account and cross-region access |
| 2 | Catalog, draft, document quarantine, slots and administrative review | Complete a submission and correction, race for the last slot, inspect history |
| 3 | Payment reconciliation, seating, permits, attendance, support and reports | Deduplicate signed receipts, assign a seat, verify a permit, reconcile exports |
| 4 | Queue admission, notifications, metrics, local Compose | Recover background tasks, cap admissions, prove committed acknowledgments |
| 5 | AWS, GitHub Actions, Argo CD, monitoring and performance tests | Validate infrastructure and release gates before synthetic peak and failover runs |

## Original design target

The AWS deployment now uses [one EC2 instance with K3s](deployment.md). The logical flows below describe the original managed-services design. The single-node chart maps the same internal interfaces to Redis, PostgreSQL, SeaweedFS, and ElasticMQ on the node.

## Architecture

Mermaid diagram below uses logical boundaries. The frontend and API share an HTTPS origin. The browser uploads directly to a private quarantine bucket using a short-lived signed request.

```mermaid
flowchart LR
 Browser --> Edge[CloudFront / WAF]
 Edge --> ALB
 ALB --> Web[React static frontend]
 ALB --> API[NestJS API]
 API --> PG[(PostgreSQL)]
 API --> Redis[(Redis)]
 Browser --> Q[Private quarantine]
 API --> Q
 PG --> Worker
 Worker --> Q
 Worker --> Scan[ClamAV]
 Worker --> Clean[Private clean documents]
 Worker --> SQS
 SQS --> Worker
 SQS --> DLQ
 Worker --> Mail[SMTP / SES]
 PSP[Payment provider] --> API
 API --> Metrics[Prometheus / CloudWatch]
```

```mermaid
erDiagram
 USER ||--|| PROFILE : owns
 USER }o--|| ROLE : holds
 ROLE ||--o{ ROLE_PERMISSION : grants
 PERMISSION ||--o{ ROLE_PERMISSION : maps
 REGION ||--o{ CENTER : contains
 CENTER ||--o{ ROOM : contains
 EXAM ||--o{ SCHEDULE : offers
 EXAM ||--o{ REQUIREMENT : requires
 CENTER ||--o{ SCHEDULE : hosts
 SCHEDULE ||--|| SLOT_INVENTORY : limits
 USER ||--o{ APPLICATION : files
 SCHEDULE ||--o{ APPLICATION : receives
 APPLICATION ||--o| RESERVATION : holds
 APPLICATION ||--o{ DOCUMENT : submits
 APPLICATION ||--o{ STATUS_HISTORY : records
 APPLICATION ||--o{ PAYMENT : reconciles
 APPLICATION ||--o| ASSIGNMENT : receives
 ROOM ||--o{ ASSIGNMENT : hosts
 ASSIGNMENT ||--o| PERMIT : authorizes
 ASSIGNMENT ||--o| ATTENDANCE : records
 USER ||--o{ NOTIFICATION : receives
 USER ||--o{ TICKET : opens
 USER ||--o{ AUDIT : acts
 USER ||--o{ IDEMPOTENCY : scopes
```

## API and workflows

- Public GET endpoints expose exam windows, centers, availability, announcements and address choices. Tracking is available under authenticated applications.
- Auth routes cover registration, verification, login, rotation, logout, recovery and MFA. Mutations require matching Origin. Redis stores session state and rate limits.
- Application endpoints create and patch one draft per applicant and event, issue upload grants, complete scans, submit idempotently and return status history. Schedule inventory changes and the status history commit in one database transaction. A database check bounds inventory and unique constraints cover duplicate filings and receipts.
- Review endpoints enforce server-side permission and region gates. A correction reopens the existing record. Approval, slot conversion, expiration, payments and scheduling share the same application row lock.
- Worker consumes durable outbox work and scans immutable snapshots before making files available. Export routes are authenticated and scoped. Permit QR resolves through a staff-only attendance workflow.

## Security and performance acceptance

- Confirm applicable retention, privacy notices, controller identity and eligibility policy before accepting real applicants. Reference the [Data Privacy Act and implementing rules](https://privacy.gov.ph/the-data-privacy-act-and-its-irr/).
- Protect session cookies with HttpOnly and production Secure. Hash passwords with Argon2id. Gate staff login with MFA in production. Separate quarantined and clean content, and use database-backed authorization on every document read.
- Burst target is 100,000 arrivals. Queue accepts arrivals independently from database submission work. Admission must be measured with realistic authentication, Redis state, latency, database contention and admission expiry.
- Release gate requires positive and negative authentication integration tests, overbooking and payment replay tests, mobile/keyboard QA, capacity measurements, rolling deployment and recovery drills. A design target is not a benchmark result.

## Interface direction

Use a public noticeboard layout. A navy masthead frames the application entry point, with a gold rule and a high-contrast navy-and-white examination list. The public layout puts filing windows and testing-center capacity ahead of general guidance. Use a two-column application layout on desktop and a single sequence on mobile, with native labels and persistent draft feedback.
