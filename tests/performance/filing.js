import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';

let renewedQueueSession;

const base = __ENV.BASE_URL;
if (!base || __ENV.SYNTHETIC_TARGET !== 'yes')
  throw new Error(
    'Configure BASE_URL and explicitly select a synthetic staging environment',
  );
const clientOrigin = __ENV.CLIENT_ORIGIN || base;
const arrivalWindow = __ENV.ARRIVAL_WINDOW || '1m';
const mode = __ENV.MODE || 'catalog';
const population = Number(__ENV.APPLICANTS || 1000);
const arrivals = Number(__ENV.ARRIVALS || 100000);
const shardCount = Number(__ENV.SHARD_COUNT || 1);
const shardIndex = Number(__ENV.SHARD_INDEX || 0);
const queueWaitSeconds = Number(__ENV.QUEUE_WAIT_SECONDS || 2700);
if (!['catalog', 'queue', 'filing'].includes(mode))
  throw new Error('MODE must be catalog, queue or filing');
if (!Number.isInteger(arrivals) || arrivals < 1 || arrivals > 200000)
  throw new Error('ARRIVALS must be an integer between 1 and 200000');
if (
  !Number.isInteger(shardCount) ||
  shardCount < 1 ||
  shardCount > arrivals ||
  !Number.isInteger(shardIndex) ||
  shardIndex < 0 ||
  shardIndex >= shardCount ||
  (mode !== 'filing' && shardCount > 1)
)
  throw new Error(
    'Sharding requires filing mode and a valid zero-based SHARD_INDEX',
  );
if (
  !Number.isInteger(queueWaitSeconds) ||
  queueWaitSeconds < 1 ||
  queueWaitSeconds > 172800
)
  throw new Error('QUEUE_WAIT_SECONDS must be between 1 and 172800');
const shardStart = Math.floor((arrivals * shardIndex) / shardCount);
const shardArrivals =
  Math.floor((arrivals * (shardIndex + 1)) / shardCount) - shardStart;
const fixtures =
  mode === 'filing' || mode === 'queue'
    ? new SharedArray('applicants', () =>
        JSON.parse(open(__ENV.FIXTURES || './fixtures.json')),
      )
    : [];
const isArrival = mode === 'filing';
if (
  (isArrival && fixtures.length < arrivals) ||
  (mode === 'queue' && fixtures.length < population)
)
  throw new Error('One unique fixture per applicant is required');
export const options = {
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: mode === 'catalog',
  scenarios: {
    traffic: isArrival
      ? {
          executor: 'constant-arrival-rate',
          rate: shardArrivals,
          timeUnit: arrivalWindow,
          duration: arrivalWindow,
          preAllocatedVUs: Number(__ENV.PRE_ALLOCATED_VUS || 1000),
          maxVUs: Number(__ENV.MAX_VUS || 5000),
          gracefulStop: __ENV.DRAIN_TIME || `${queueWaitSeconds + 60}s`,
        }
      : {
          executor: 'constant-vus',
          vus: population,
          duration: __ENV.DURATION || '3m',
          gracefulStop: '15s',
        },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1000'],
    ...(isArrival
      ? {
          filing_completion: ['rate>0.99'],
          durable_submissions: [`count>=${shardArrivals}`],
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
  if (mode === 'catalog') {
    check(http.get(base + '/api/public/exams', { tags: { name: 'catalog' } }), {
      'catalog success': (res) => res.status === 200,
    });
    sleep(2 + Math.random() * 4);
    return;
  }
  const index = isArrival
    ? exec.scenario.iterationInInstance
    : exec.vu.idInTest - 1;
  if (isArrival && index >= shardArrivals) return;
  const f = fixtures[isArrival ? shardStart + index : index];
  if (!f) {
    if (isArrival) completed.add(false);
    return;
  }
  if (isArrival) started.add(1);
  const start = Date.now();
  const headers = {
    Origin: clientOrigin,
    Cookie: (!isArrival && renewedQueueSession) || f.cookie,
  };
  function refresh() {
    http.cookieJar().clear(base);
    const rotate = http.post(base + '/api/auth/refresh', null, {
      headers,
      tags: { name: 'refresh' },
    });
    if (rotate.status !== 201) return false;
    headers.Cookie = ['access', 'refresh']
      .map((key) => key + '=' + rotate.cookies[key][0].value)
      .join('; ');
    if (!isArrival) renewedQueueSession = headers.Cookie;
    return true;
  }
  let grant = null;
  do {
    let gate = http.post(base + '/api/waiting-room', null, {
      headers,
      tags: { name: 'queue' },
      responseCallback: http.expectedStatuses(201, 401),
    });
    if (gate.status === 401 && refresh())
      gate = http.post(base + '/api/waiting-room', null, {
        headers,
        tags: { name: 'queue' },
      });

    if (gate.status !== 201) {
      if (isArrival) completed.add(false);
      return;
    }
    const outcome = gate.json();
    queueDepth.add(outcome.position);
    if (outcome.position === 0) {
      grant = outcome;
      sleep(Math.random());
      break;
    }
    sleep(Math.min(55, Math.max(3, outcome.waitSeconds * 0.8)) + Math.random());
  } while (isArrival && Date.now() - start < queueWaitSeconds * 1000);
  if (!isArrival) {
    sleep(5 + Math.random() * 5);
    return;
  }
  queueTime.add(Date.now() - start);
  if (!grant) {
    completed.add(false);
    return;
  }
  const result = http.post(
    base + '/api/applications/' + f.applicationId + '/submit',
    declaration,
    {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': f.key,
        ...(grant.token ? { 'X-Admission-Token': grant.token } : {}),
      },
      tags: { name: 'submit' },
    },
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
