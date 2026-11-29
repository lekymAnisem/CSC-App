# REST API and workflows

The API is rooted at `/api`. In development, use `/api/docs` and `/api/docs-json` to inspect routes. JSON mutations require the configured origin header and session cookies where applicable. UUIDs identify private resources. Applicant application responses expose public history and scoped payment references.

| Routes | Access and behavior |
|---|---|
| `GET /public/exams`, `/public/announcements`, `/public/addresses?parent=CODE` | Published catalog and address tree |
| `GET /auth/registration-policy`, `POST /auth/register`, `/resend`, `/verify`, `/login`, `/refresh`, `/logout`, `/forgot`, `/reset` | Account lifecycle, session rotation, and recovery |
| `GET /auth/me`, `PATCH /auth/profile`, `POST /auth/mfa/setup`, `/auth/mfa/enable` | Profile and authenticator enrollment |
| `GET /applications`, `GET/PATCH /applications/:id`, `POST /applications` | Own drafts, review details, and status history |
| `POST /applications/:id/submit`, `/applications/:id/cancel` | Durable submission with a UUID `Idempotency-Key` and optionally `X-Admission-Token`; cancellation releases a hold |
| `POST /documents/upload`, `/documents/:id/complete`, `GET /documents/:id` | Obtain signed PUT grant, request scan, retrieve authorized clean file |
| `POST /waiting-room` | Queue position and estimated wait, followed by signed admission |
| `POST /payments/start`, `/sandbox`, `/reconcile`, `/webhook`; `GET /payments/transactions` | Applicant checkout, local sandbox, finance reconciliation, provider callback, and scoped transaction list |
| `GET /admin/catalog`, `POST /admin/catalog/:resource`, `PATCH /admin/catalog/exam/:id`, `PATCH /admin/catalog/schedule/:id` | Exam, address, venue, room, requirement, and announcement administration |
| `GET /admin/applications`, `GET/PATCH /admin/applications/:id`, `POST /admin/applications/bulk`, `POST /admin/applications/:id/internal-note`, `PATCH /admin/applications/:id/documents/:documentId` | Region-scoped review |
| `GET /exam-operations/approved`, `POST /exam-operations/assign`, `GET /exam-operations/permit/:id`, `GET /exam-operations/verify`, `POST /exam-operations/attendance` | Seat assignment, permit issuance, and staff verification |
| `GET /admin/reports/dashboard`, `GET /admin/reports/:type/:format`, `GET /admin/audit` | Scoped statistics, exports, and audit |
| `GET /notifications`, `PATCH /notifications/:id`, `GET/POST /tickets`, `GET/PATCH /admin/tickets` | Applicant communications and support |
| `GET/PATCH /admin/users` | Super-administrator identity lookup and role assignment |
| `GET /health/live`, `/health/ready`, `/metrics` | API process, database/Redis readiness, and Prometheus metrics |

## Filing and verification

A draft contains a schedule ID and details. Save personal and residential details, education, employment, and eligibility answers. Upload each requirement through the signed URL, then call complete. The worker checks content and malware, copies the checked bytes into the clean store, and marks the document clean.

Submit with `{"declaration":true,"privacy":true,"terms":true}` and a UUID idempotency key. The transaction reserves a slot, writes history and the outbox, stores the result under the idempotency key, and returns the reference. Exact replays use the same key and application. Full schedules and stale holds return a conflict. Resubmit corrections with a fresh key. The reviewer marks each current document verified to approve an application. Fees are recorded in Philippine centavos.

## Payment gateway adapter

Configure a trusted HTTPS checkout adapter that accepts the platform reference, method and display amount, looks up the authoritative charge, and maps verified provider settlement events to ExamDesk. Supported method codes are `GCASH`, `MAYA`, `ONLINE_BANKING`, `GATEWAY`, and `OVER_THE_COUNTER`. The adapter owns each provider's checkout and webhook protocol. Sign only verified settlements and keep adapter credentials server-side.

The callback body contains `reference`, `receipt`, amount in centavos, and `currency: "PHP"`. Send epoch seconds in `X-Payment-Time` and a lowercase hex `X-Payment-Signature` for HMAC-SHA256 of `timestamp + "." + raw JSON bytes`. The timestamp must be within five minutes. Exact receipt replay is recognized and cross-reference receipt reuse is rejected. A late settlement enters reconciliation for finance follow-up. The production API disables the development payment endpoint.
