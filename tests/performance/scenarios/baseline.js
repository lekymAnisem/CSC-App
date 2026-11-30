/**
 * Baseline Load Test Scenario
 * Measures baseline capacity with moderate load
 * 
 * Run: k6 run tests/performance/scenarios/baseline.js \
 *   --env BASE_URL="https://staging.example" \
 *   --env FIXTURES="/path/to/fixtures.json" \
 *   --env ARRIVALS=1000 \
 *   --env ARRIVAL_WINDOW=5m
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';

const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const ARRIVAL_WINDOW = __ENV.ARRIVAL_WINDOW || '5m';
const ARRIVALS = Number(__ENV.ARRIVALS || 1000);
const MODE = __ENV.MODE || 'filing';
const FIXTURES_PATH = __ENV.FIXTURES || './fixtures.json';

if (!BASE_URL) {
  throw new Error('BASE_URL environment variable is required');
}

const fixtures = new SharedArray('baseline-fixtures', () => {
  return JSON.parse(open(FIXTURES_PATH));
});

const isArrival = MODE === 'filing';

export const options = {
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: MODE === 'catalog',
  scenarios: {
    traffic: isArrival
      ? {
          executor: 'constant-arrival-rate',
          rate: ARRIVALS,
          timeUnit: ARRIVAL_WINDOW,
          duration: ARRIVAL_WINDOW,
          preAllocatedVUs: 100,
          maxVUs: 500,
          gracefulStop: '2760s',
        }
      : {
          executor: 'constant-vus',
          vus: 10,
          duration: '3m',
          gracefulStop: '15s',
        },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1000'],
    ...(isArrival
      ? {
          filing_completion: ['rate>0.99'],
          durable_submissions: [`count>=${ARRIVALS}`],
          dropped_iterations: ['count==0'],
        }
      : {}),
  },
};

const completed = new Rate('filing_completion');
const queueDepth = new Trend('queue_position');
const queueTime = new Trend('queue_wait_ms', true);
const filingTime = new Trend('filing_end_to_end_ms', true);
const started = new Counter('filing_started');
const recorded = new Counter('durable_submissions');

const declaration = JSON.stringify({
  declaration: true,
  privacy: true,
  terms: true,
});

export default function () {
  if (MODE === 'catalog') {
    check(http.get(BASE_URL + '/api/public/exams', { tags: { name: 'catalog' } }), {
      'catalog success': (res) => res.status === 200,
    });
    sleep(2 + Math.random() * 4);
    return;
  }

  const index = isArrival
    ? exec.scenario.iterationInInstance
    : exec.vu.idInTest - 1;
  
  if (isArrival && index >= ARRIVALS) return;
  
  const f = fixtures[isArrival ? index : index];
  if (!f) {
    if (isArrival) completed.add(false);
    return;
  }

  if (isArrival) started.add(1);
  
  const start = Date.now();
  const headers = { Origin: CLIENT_ORIGIN };
  
  function refresh() {
    http.cookieJar().clear(BASE_URL);
    const rotate = http.post(BASE_URL + '/api/auth/refresh', null, {
      headers,
      tags: { name: 'refresh' },
    });
    if (rotate.status !== 201) return false;
    headers.Cookie = ['access', 'refresh']
      .map((key) => key + '=' + rotate.cookies[key][0].value)
      .join('; ');
    return true;
  }

  // Enter waiting room
  let queueAttempt = 0;
  const maxQueueAttempts = 50;
  let grant = null;

  do {
    let gate = http.post(BASE_URL + '/api/waiting-room', null, {
      headers,
      tags: { name: 'queue' },
      responseCallback: http.expectedStatuses(201, 401),
    });
    
    if (gate.status === 401 && refresh()) {
      gate = http.post(BASE_URL + '/api/waiting-room', null, {
        headers,
        tags: { name: 'queue' },
      });
    }

    if (gate.status !== 201) {
      if (isArrival) completed.add(false);
      return;
    }

    const outcome = gate.json();
    queueDepth.add(outcome.position);
    
    if (outcome.position === 0) {
      grant = outcome;
      break;
    }

    // Wait with backoff (max 55 seconds)
    const waitTime = Math.min(
      55,
      Math.max(3, Math.round((outcome.waitSeconds || 300) * 0.8))
    );
    queueAttempt++;
    
    if (queueAttempt >= maxQueueAttempts) {
      if (isArrival) completed.add(false);
      return;
    }
    
    sleep(waitTime + Math.random());
  } while (isArrival && Date.now() - start < 2700000);

  if (!isArrival) {
    sleep(5 + Math.random() * 5);
    return;
  }

  queueTime.add(Date.now() - start);
  
  if (!grant) {
    completed.add(false);
    return;
  }

  // Submit application
  const result = http.post(
    BASE_URL + '/api/applications/' + f.applicationId + '/submit',
    declaration,
    {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': f.key,
        ...(grant.token ? { 'X-Admission-Token': grant.token } : {}),
      },
      tags: { name: 'submit' },
    }
  );

  const pass = check(result, {
    'application durably acknowledged': (res) =>
      res.status === 201 && Boolean(res.json('reference')),
  });
  
  completed.add(pass);
  if (pass) {
    recorded.add(1);
    filingTime.add(Date.now() - start);
  }
}