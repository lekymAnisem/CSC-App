# ExamDesk

ExamDesk is an independent, production-oriented demonstration for Professional and Subprofessional Career Service Examination applications. The sample events, filing dates, fees, eligibility configuration, and locations are demonstration data. Use synthetic documents and identities.

## Project layout

| Directory | Contents |
|---|---|
| [`frontend/`](frontend/) | React frontend, Dockerfile, and browser tests |
| [`backend/`](backend/) | NestJS API and worker, Prisma schema and migrations, and Dockerfile |
| [`database/`](database/) | PostgreSQL Dockerfile, initialization, and access configuration |
| [`infra/`](infra/) | Terraform, Helm, and Grafana |
| [`gitops/`](gitops/) | Argo CD application and secret bootstrap |

## Run locally

Install Docker with Compose v2. No AWS account is needed.

```sh
[ -e .env ] || cp .env.example .env
docker compose up --build -d --wait
```

- [ExamDesk](http://localhost:8080) serves the public site, applicant dashboard, and staff portal.
- [Mailpit](http://localhost:8025) receives password reset links and application emails. It can take several seconds for the worker to send them.
- [OpenAPI explorer](http://localhost:8080/api/docs) lists the REST API. The JSON definition is available at [Swagger JSON](http://localhost:8080/api/docs-json).
- Run `docker compose --profile monitoring up -d` to enable [Prometheus](http://localhost:9090) and [Grafana](http://localhost:3003).

If port 8080 is occupied, set `EXAMDESK_PORT` in `.env` and open `http://localhost:<port>`. Compose uses the same port for the default API and upload origin. If your `.env` already sets `APP_ORIGIN`, remove that line to use the default or set it to the exact address you open in the browser, including the scheme and any nonstandard port. Re-run `docker compose up -d --wait` after changing the settings.

The frontend, NestJS backend, and PostgreSQL use separate Docker images. The visitor page reads actual exam events, schedules, and inventory seeded in PostgreSQL. PostgreSQL, Redis, SeaweedFS, ElasticMQ, Mailpit, and ClamAV run locally. Allow time for ClamAV to load signatures before testing uploads. The worker keeps files pending until checks succeed.

### Demonstration accounts

Use the default password `LocalExamDesk2026!`, or the `DEMO_PASSWORD` value on the first seed.

| Account | Workflow |
|---|---|
| `applicant@examdesk.test` | Draft, apply, upload, test payment, track, and download a permit |
| `admin@examdesk.test` | All staff workflows |
| `reviewer@examdesk.test` | NCR review and corrections |
| `regional@examdesk.test` | NCR examination catalog, reviews, and reports |
| `finance@examdesk.test` | NCR payment reconciliation |
| `coordinator@examdesk.test` | NCR seat assignments |
| `proctor@examdesk.test` | Permit verification and attendance for assigned room |
| `support@examdesk.test` | Support tickets |
| `auditor@examdesk.test` | Audit log and masked reports |

New and existing applicants can sign in without email verification in portfolio mode. To require verification again, set `REQUIRE_EMAIL_VERIFICATION=true` in Compose or `requireEmailVerification: true` in the Helm values and configure email delivery. The demo professional exam exercises sandbox payment. The demo subprofessional exam is free. Administrative MFA is enforced in production.

### Develop and test

```sh
npm ci
npm run db:generate
npm run lint
npm test
npm run build

ops/local/integration.sh
npm exec -w frontend -- playwright install chromium
npm run test:e2e -w frontend
```

For Vite development with Docker Compose, set `APP_ORIGIN` in the root `.env` to the exact Vite address you open in the browser, such as `http://localhost:5173` or `http://192.168.1.20:5173` on your LAN. Run `docker compose up -d --wait` and `npm run dev -w frontend` in separate terminals. Vite reads `EXAMDESK_PORT` from the root `.env` and forwards API calls and signed document uploads to Compose. Leave `S3_BROWSER_ENDPOINT` unset to use this upload route. Keep the worker and scanner running so uploads can be checked. Restart Vite after changing its environment settings. If you run the NestJS API separately, set `API_PROXY` to its HTTP address and set `APP_ORIGIN` in the API process. An independent PostgreSQL and Redis test run can use `npm run test:integration -w backend` with test-only connection strings.

## Deploy to AWS

[Deploy on one 8 GiB EC2 node](docs/deployment.md). Terraform provisions the node and K3s, GitHub Actions tests and publishes three image tags to ECR, and Argo CD deploys the Helm chart. Prometheus and Grafana run on the same node.

## Documentation

- [Implementation plan, system architecture, and ER diagram](docs/implementation.md)
- [API workflows](docs/api.md)
- [Applicant manual](docs/applicant-manual.md)
- [Administrator manual](docs/administrator-manual.md)
- [Security and privacy](docs/security.md)
- [AWS deployment and recovery](docs/deployment.md)
- [Performance validation](tests/performance/README.md)
