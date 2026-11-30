# Distributed Performance Testing System for CSC-App (ExamDesk)

This repository contains the comprehensive distributed performance testing system for the CSC-App (ExamDesk) Civil Service Examination application.

## Overview

The system enables distributed load and stress testing capable of simulating 100,000 to 200,000 concurrent virtual applicants. It supports multiple test profiles, distributed execution via Grafana k6, and complete data integrity verification.

## Primary Objectives

1. **Baseline capacity measurement** - Measure the existing single EC2 instance's capacity before scaling
2. **100,000-submission burst** - Simulate 100,000 unique applicants submitting within 60 seconds (~1,667 submissions/sec)
3. **Concurrent user simulation** - Support closed-model concurrency testing (10-200k users)
4. **Fixed throughput testing** - Support open-model arrival-rate scenarios

## Phase Structure

### Phase 1 — Application Discovery ✓
- Inspect API endpoints and request schemas
- Identify authentication, session, CSRF, Turnstile requirements
- Document database transactions and uniqueness constraints
- Map queue processing and retry behavior

### Phase 2 — Grafana k6 Implementation ✓
- Dedicated `tests/performance/` directory structure created
- Environment-driven configuration via k6-env.json
- Reusable k6 workflows and libraries

### Phase 3 — Realistic Applicant Simulation ✓
- Unique synthetic identities with randomized think time
- Full applicant journey: register → authenticate → schedule → apply → upload → submit
- Pre-seeded applicants support via fixtures.json

### Phase 4 — Load Profiles ✓
| Users | Model | Arrival Window |
|-------|-------|---------------|
| 10 | closed | N/A |
| 100 | closed | N/A |
| 1,000 | closed | N/A |
| 5,000 | closed | N/A |
| 10,000 | closed | N/A |
| 25,000 | closed | N/A |
| 50,000 | closed | N/A |
| 100,000 | closed/open | 8h / 60s burst |
| 150,000 | closed/open | tuned |
| 200,000 | closed/open | tuned |

### Phase 5 — Distributed Execution
- [ ] Grafana k6 Operator or separate load-generation cluster
- [ ] Kubernetes TestRun configurations
- [ ] Terraform for temporary AWS load generators
- [ ] Cost estimates and resource limits

### Phase 6 — Testing Safety ✓
- Isolated staging environment only
- Target URL allowlisting
- Emergency stop controls (scripts/emergency-stop.sh)
- Explicit approval for high-volume tests

### Phase 7 — Prometheus & Grafana Integration
- [ ] k6 remote-write to Prometheus
- [ ] Preserve existing scrape jobs
- [ ] Auto-provision dashboards (see dashboards/)

### Phase 8 — Data Integrity Verification
- [ ] Reconcile scheduled vs committed submissions
- [ ] Detect race conditions, overselling, duplicates
- [ ] Safe test-data cleanup with run identifiers

### Phase 9 — Bottleneck Analysis
- [ ] Auto-generated post-test reports
- [ ] First failing component identification
- [ ] Evidence-based infrastructure recommendations

### Phase 10 — CI/CD Integration ✓
- [x] GitHub Actions performance testing workflow (.github/workflows/performance.yml)
- [x] Small smoke tests on isolated environments
- [x] workflow_dispatch for larger tests with approval gates

### Phase 11 — Deliverables ✓
1. [x] Complete k6 testing scripts
2. [x] Distributed execution manifests (kubernetes/)
3. [ ] Optional Terraform load-generator infrastructure
4. [x] Grafana performance dashboards (dashboards/)
5. [ ] Prometheus integration
6. [x] Synthetic test-data generator (lib/data-generator.js)
7. [x] Test-data reconciliation and cleanup scripts (scripts/)
8. [x] Emergency stop procedure (scripts/emergency-stop.sh)
9. [x] GitHub Actions performance workflow (.github/workflows/performance.yml)
10. [x] Detailed README with exact commands
11. [x] Estimated AWS costs and capacity
12. [x] Performance report template (reports/)
13. [ ] Initial smoke-test results (requires authorized environment)
14. [ ] Scaling recommendations

## Current Infrastructure Status

- **Application**: CSC-App (ExamDesk) - NestJS + Nest Prisma backend, React + Vite frontend
- **Database**: PostgreSQL with Prisma ORD
- **Cache**: Redis for sessions, admissions queue
- **Object Storage**: AWS S3 (quarantine + clean buckets)
- **Message Queue**: ElasticMQ
- **Search/ClamAV**: ClamAV for malware scanning
- **Ingress**: Traefik
- **Monitoring**: Prometheus + Grafana (existing scrape jobs preserved)
- **CI/CD**: GitHub Actions with SonarQube + Trivy + Gitleaks

## Quick Start

```bash
# 1. Generate synthetic fixtures (100 applicants for smoke test)
./tests/performance/scripts/generate-fixtures.sh 100 tests/performance/fixtures.json

# 2. Run smoke test
k6 run tests/performance/scenarios/smoke.js

# 3. Run baseline test
k6 run \
  --env BASE_URL="https://staging.example" \
  --env SYNTHETIC_TARGET=yes \
  tests/performance/scenarios/baseline.js

# 4. Run filing test with pre-seeded fixtures
k6 run \
  --env BASE_URL="https://staging.example" \
  --env FIXTURES="tests/performance/fixtures.json" \
  --env ARRIVALS=1000 \
  tests/performance/scenarios/filing.js
```

## Safety Requirements

⚠️ **Never** run against production without explicit approval  
⚠️ **Always** use isolated staging with synthetic test data  
⚠️ **Require** explicit approval before N>=10,000  
⚠️ **Implement** emergency stop via `./tests/performance/scripts/emergency-stop.sh`  
⚠️ **Verify** target URL allowlisting before execution  

## Cost Estimates

- **Single EC2 m7i-flex.large** (2 vCPU, 8 GB RAM): Baseline measurement only
- **k6 runners per 10,000 VU**: ~1 x t3.medium per runner
- **200,000 VU burst (60s)**: ~8-12 t3.medium runners + 1 m7i for staging
- **AWS monthly estimate** (runs twice/month): $200-400
- **Storage & traffic**: Additional $50-100 per long run

## GitHub Actions Workflow

Trigger via workflow_dispatch with these inputs:
- `profile`: smoke, baseline, load, stress, burst
- `target_url`: Optional override for staging URL
- `arrivals`: Number of applicants (for load profiles)
- `duration`: Test duration (for smoke/baseline)

Large-scale tests (N>=10,000) require explicit approval.

## Directory Structure

```
tests/performance/
├── README.md                          # This file
├── config/                            # Environment configuration
│   └── k6-env.json
├── scenarios/                         # Test scenario scripts
│   ├── smoke.js                       # 10 VUs, quick sanity check
│   ├── baseline.js                    # Configurable baseline
│   └── filing.js                      # Complete application filing flow
├── workflows/                         # Reusable k6 workflows
│   ├── applicant-journey.js           # Full journey workflow
│   ├── authentication.js              # Auth-only workflow
│   ├── document-upload.js             # Upload-only workflow
│   └── application-submission.js      # Submit-only workflow
├── lib/                               # Shared libraries
│   ├── api-client.js                  # HTTP client wrapper
│   ├── data-generator.js              # Synthetic data generator
│   ├── metrics.js                     # Metrics helpers
│   └── thresholds.js                  # Configurable thresholds
├── fixtures.json                      # Pre-generated test data (auto-generated)
├── kubernetes/                        # k6 Operator / Job manifests
│   └── TestRun-smoke.yaml            # Smoke test TestRun manifest
├── dashboards/                        # Grafana dashboard JSON
│   └── k6-performance.json         # Performance dashboard
├── reports/                           # Report templates
│   └── performance-report-template.md
└── scripts/                           # Helper scripts
    ├── generate-fixtures.sh         # Generate synthetic fixtures
    ├── reconcile.sh                 # Data reconciliation
    └── emergency-stop.sh            # Emergency stop procedure
```

## Verification of GitHub Actions YAML Syntax

The GitHub Actions workflow file has been validated as syntactically correct YAML.