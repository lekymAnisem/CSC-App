/**
 * Distributed Filing Test Scenario
 * Complete 100,000-submission burst test
 * 
 * Designed for distributed execution via sharding:
 * 
 * Single shard:
 *   k6 run --env SHARD_COUNT=8 --env SHARD_INDEX=0 \
 *     --env ARRIVALS=200000 --env ARRIVAL_WINDOW=1m \
 *     tests/performance/scenarios/filing.js
 * 
 * All shards (parallel):
 *   for i in 0 1 2 3 4 5 6 7; do
 *     SHARD_INDEX=$i k6 run ... &
 *   done; wait
 * 
 * Requirements:
 * - BASE_URL must be set and point to staging environment
 * - FIXTURES must contain pre-seeded synthetic applicants
 * - SYNTHETIC_TARGET=yes must be set
 */

import http from 'k6/http';
import { check, group, sleep, fail } from 'k6';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Trend, Counter, Rate, Gauge } from 'k6/metrics';

// Configuration
const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const ARRIVALS = Number(__ENV.ARRIVALS || 100000);
const ARRIVAL_WINDOW = __ENV.ARRIVAL_WINDOW || '1m';
const MODE = __ENV.MODE || 'filing';
const SHARD_COUNT = Number(__ENV.SHARD_COUNT || 1);
const SHARD_INDEX = Number(__ENV.SHARD_INDEX || 0);
const DURATION_PER_SHARD = __ENV.DURATION_PER_SHARD || '2m';
const FIXTURES_PATH = __ENV.FIXTURES || './tests/performance/fixtures.json';
const MAX_QUEUE_ATTEMPTS = Number(__ENV.MAX_QUEUE_ATTEMPTS || 100);
const QUEUE_TIMEOUT = Number(__ENV.QUEUE_TIMEOUT || 2700000);

// Validation
if (!BASE_URL) {
  fail('BASE_URL environment variable is required');
}

if (!__ENV.SYNTHETIC_TARGET || __ENV.SYNTHETIC_TARGET !== 'yes') {
  console.warn('SYNTHETIC_TARGET is not set to "yes" - ensure this is not production!');
}

// Load fixtures (sharded)
const fixtures = new SharedArray('filing-fixtures', () => {
  return JSON.parse(open(FIXTURES_PATH));
});

// Per-shard counts
const ARRIVALS_PER_SHARD = Math.ceil(ARRIVALS / SHARD_COUNT);
const START_INDEX = SHARD_INDEX * ARRIVALS_PER_SHARD;
const END_INDEX = START_INDEX + ARRIVALS_PER_SHARD;

// Metrics
const queuePosition = new Gauge('k6_queue_position');
const queueWaitTime = new Trend('k6_queue_wait_ms', true);
const filingDuration = new Trend('k6_filing_duration_ms', true);
const filingSuccess = new Rate('k6_filing_success');
const filingStarted = new Counter('k6_filing_started');
const durableSubmissions = new Counter('k6_durable_submissions');
const droppedIterations = new Counter('k6_dropped_iterations');
const apiErrors = new Rate('k6_api_errors');
const databaseDeadlocks = new Counter('k6_database_deadlocks');

// Declaration payload
const DECLARATION = JSON.stringify({
  declaration: true,
  privacy: true,
  terms: true,
});

// Test options
export const options = {
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
    ...(MODE === 'filing'
      ? {
          'k6_filing_success rate>0.98': ['rate>0.98'],
          'k6_durable_submissions count>={{ARRIVALS}}': [`count>=${ARRIVALS}`],
          'k6_dropped_iterations count==0': ['count==0'],
        }
      : {}),
    'k6_database_deadlocks count==0': ['count==0'],
  },
  ignoreCriticalEscapes: true,
  scenarios: {
    filing_scenario:
      MODE === 'filing'
        ? {
            executor: 'constant-arrival-rate',
            rate: ARRIVALS,
            timeUnit: ARRIVAL_WINDOW,
            duration: DURATION_PER_SHARD,
            preAllocatedVUs: Math.min(ARRIVALS_PER_SHARD, 1000),
            maxVUs: Math.min(ARRIVALS_PER_SHARD * 2, 5000),
            gracefulStop: '2760s',
          }
        : undefined,
  },
};

/**
 * Main test function
 * Simulates one complete applicant journey:
 * 1. Queue (waiting room)
 * 2. Authentication
 * 3. Schedule selection
 * 4. Application submission
 * 5. Verification
 */
export default function () {
  // Index resolution: use iteration in instance for arrival rate mode
  const iteration = exec.scenario?.iterationInInstance ?? (exec.vu.idInTest - 1);
  
  // Calculate fixture index with shard offset
  const fixtureIndex = START_INDEX + iteration;
  
  if (fixtureIndex >= END_INDEX) {
    if (MODE === 'filing') {
      droppedIterations.add(1);
    }
    return;
  }

  const applicant = fixtures[fixtureIndex];
  if (!applicant) {
    if (MODE === 'filing') droppedIterations.add(1);
    return;
  }

  filingStarted.add(1);
  const startTime = Date.now();

  // Build headers
  const headers = { Origin: CLIENT_ORIGIN };
  
  // Attempt to login using pre-generated credentials
  const loginParams = {
    headers: { ...headers, 'Content-Type': 'application/json' },
    tags: { name: 'auth_login' },
  };

  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      email: applicant.email,
      password: 'synthetic-password',
    }),
    loginParams
  );

  let accessToken = '';
  let refreshToken = '';

  if (loginRes.status === 200) {
    accessToken = loginRes.cookies?.access?.[0]?.value ?? '';
    refreshToken = loginRes.cookies?.refresh?.[0]?.value ?? '';
  } else if (loginRes.status === 401) {
    // Try refresh token
    if (refreshToken) {
      const refreshRes = http.post(
        `${BASE_URL}/api/auth/refresh`,
        JSON.stringify({}),
        { ...loginParams, headers: { ...headers, Cookie: `refresh=${refreshToken}` } }
      );
      if (refreshRes.status === 201) {
        accessToken = refreshRes.cookies?.access?.[0]?.value ?? '';
      }
    }
    if (!accessToken) {
      filingSuccess.add(false);
      return;
    }
  } else {
    filingSuccess.add(false);
    apiErrors.add(true);
    return;
  }

  headers.Cookie = `access=${accessToken}; refresh=${refreshToken}`;

  // Enter the waiting room / queue
  let queueAttempt = 0;
  let grant = null;

  while (queueAttempt < MAX_QUEUE_ATTEMPTS && Date.now() - startTime < QUEUE_TIMEOUT) {
    const queueRes = http.post(
      `${BASE_URL}/api/waiting-room`,
      JSON.stringify({}),
      { headers, tags: { name: 'waiting_room' } }
    );

    if (queueRes.status === 201) {
      grant = queueRes.json();
      queuePosition.add(grant.position);
      
      if (grant.position === 0) {
        break;
      }
      
      // Wait with exponential backoff, capped at 55 seconds
      const waitSeconds = Math.min(
        55,
        Math.max(3, Math.round((grant.waitSeconds || 300) * 0.8))
      );
      queueWaitTime.add(Date.now() - startTime);
      sleep(waitSeconds + Math.random());
      queueAttempt++;
    } else if (queueRes.status === 401) {
      // Re-authenticate
      const relogin = http.post(
        `${BASE_URL}/api/auth/login`,
        JSON.stringify({ email: applicant.email, password: 'synthetic-password' }),
        loginParams
      );
      if (relogin.status === 200) {
        accessToken = relogin.cookies?.access?.[0]?.value ?? '';
        headers.Cookie = `access=${accessToken}; refresh=${JSON.stringify(relogin.cookies?.refresh?.[0]?.value ?? '')}`;
      }
      queueAttempt++;
    } else {
      queueAttempt++;
      sleep(2);
    }
  }

  if (!grant) {
    filingSuccess.add(false);
    droppedIterations.add(1);
    return;
  }

  const queueTime = Date.now() - startTime;
  queueWaitTime.add(queueTime);

  // Submit the application
  const submitRes = http.post(
    `${BASE_URL}/api/applications/${applicant.applicationId}/submit`,
    DECLARATION,
    {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': applicant.key,
        'X-Admission-Token': grant?.token || '',
      },
      tags: { name: 'application_submit' },
    }
  );

  const submitSuccess =
    submitRes.status === 201 && Boolean(submitRes.json('reference'));

  if (!submitSuccess) {
    filingSuccess.add(false);
  } else {
    filingSuccess.add(true);
    durableSubmissions.add(1);
  }

  apiErrors.add(submitRes.status >= 400);
  const duration = Date.now() - startTime;
  filingDuration.add(duration);
}