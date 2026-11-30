/**
 * Smoke Test Scenario
 * Quick sanity check with minimal load
 * 
 * Run: k6 run tests/performance/scenarios/smoke.js
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';

const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const FIXTURES_PATH = __ENV.FIXTURES || './tests/performance/fixtures.json';

if (!BASE_URL) {
  throw new Error('BASE_URL environment variable is required');
}

const fixtures = new SharedArray('smoke-fixtures', () => {
  return JSON.parse(open(FIXTURES_PATH));
});

export const options = {
  vus: 10,
  duration: '1m',
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<2000'],
    checks: ['rate>0.95'],
  },
};

const declaration = JSON.stringify({
  declaration: true,
  privacy: true,
  terms: true,
});

export default function () {
  // 1. Catalog / Exams
  const catalogRes = http.get(BASE_URL + '/api/public/exams', {
    headers: { Origin: CLIENT_ORIGIN },
    tags: { name: 'catalog' },
  });
  check(catalogRes, {
    'catalog success': (r) => r.status === 200,
  });

  // 2. Registration (for first 10 applicants)
  const idx = __VU - 1;
  if (idx < 10 && fixtures[idx]) {
    const f = fixtures[idx];
    
    // Login using pre-generated session
    const loginRes = http.post(
      BASE_URL + '/api/auth/login',
      JSON.stringify({ email: f.email, password: 'synthetic-password' }),
      {
        headers: {
          Origin: CLIENT_ORIGIN,
          'Content-Type': 'application/json',
        },
        tags: { name: 'login' },
      }
    );
    
    if (loginRes.status === 200) {
      // 3. Get application
      const appRes = http.get(
        BASE_URL + `/api/applications/${f.applicationId}`,
        {
          headers: {
            Origin: CLIENT_ORIGIN,
            Cookie: loginRes.cookies?.access 
              ? `access=${loginRes.cookies.access.value}` 
              : '',
          },
          tags: { name: 'get_app' },
        }
      );
      
      // 4. Submit application
      const submitRes = http.post(
        BASE_URL + `/api/applications/${f.applicationId}/submit`,
        declaration,
        {
          headers: {
            Origin: CLIENT_ORIGIN,
            'Content-Type': 'application/json',
            Cookie: loginRes.cookies?.access 
              ? `access=${loginRes.cookies.access.value}` 
              : '',
            'Idempotency-Key': f.key,
          },
          tags: { name: 'submit' },
        }
      );
      
      check(submitRes, {
        'submission success': (r) => r.status === 201,
        'has reference': (r) => r.status === 201 && Boolean(r.json('reference')),
      });
    }
  }

  // Wait for next iteration
  sleep(5);
}