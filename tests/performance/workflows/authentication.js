/**
 * Authentication Workflow
 * Simulates login/logout patterns for authenticated users
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const VU_COUNT = Number(__ENV.VU_COUNT || 100);
const DURATION = __ENV.DURATION || '5m';

if (!BASE_URL) {
  throw new Error('BASE_URL is required');
}

const authSuccess = new Rate('auth_success');
const authLatency = new Trend('auth_latency_ms');
const tokenRefreshSuccess = new Rate('token_refresh_success');

const credentials = {
  email: __ENV.USER_EMAIL || 'test@example.com',
  password: __ENV.USER_PASSWORD || 'synthetic-password',
};

export const options = {
  vus: VU_COUNT,
  duration: DURATION,
  thresholds: {
    http_req_failed: ['rate<0.02'],
    auth_success: ['rate>0.98'],
  },
};

export default function () {
  group('Authentication Flow', () => {
    // 1. Initial login
    const loginStart = Date.now();
    const loginRes = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify(credentials),
      {
        headers: {
          Origin: CLIENT_ORIGIN,
          'Content-Type': 'application/json',
        },
        tags: { name: 'login' },
      }
    );

    const loginTime = Date.now() - loginStart;
    authLatency.add(loginTime);

    const accessCookie = loginRes.cookies?.access?.[0]?.value;
    const refreshCookie = loginRes.cookies?.refresh?.[0]?.value;

    check(loginRes, {
      'login returns 200': (r) => r.status === 200,
      'has access cookie': () => Boolean(accessCookie),
      'has refresh cookie': () => Boolean(refreshCookie),
    }) || accessCookie === '';

    if (!accessCookie) {
      authSuccess.add(false);
      return;
    }

    authSuccess.add(true);

    // 2. Test authenticated API call
    const authRes = http.get(`${BASE_URL}/api/users/me`, {
      headers: {
        Origin: CLIENT_ORIGIN,
        Cookie: `access=${accessCookie}; refresh=${refreshCookie || ''}`,
      },
      tags: { name: 'authenticated_api' },
    });

    check(authRes, {
      'authenticated API succeeds': (r) => r.status === 200,
    });

    // 3. Simulate session duration (think time)
    sleep(30 + Math.random() * 60);

    // 4. Token refresh (if needed)
    if (refreshCookie) {
      const refreshRes = http.post(
        `${BASE_URL}/api/auth/refresh`,
        JSON.stringify({}),
        {
          headers: {
            Origin: CLIENT_ORIGIN,
            Cookie: `refresh=${refreshCookie}`,
          },
          tags: { name: 'refresh' },
        }
      );

      if (refreshRes.status === 201) {
        tokenRefreshSuccess.add(true);
      } else {
        tokenRefreshSuccess.add(false);
      }
    }

    // 5. Logout
    http.post(
      `${BASE_URL}/api/auth/logout`,
      JSON.stringify({}),
      {
        headers: {
          Origin: CLIENT_ORIGIN,
          Cookie: `access=${accessCookie}; refresh=${refreshCookie || ''}`,
        },
        tags: { name: 'logout' },
      }
    );

    // Wait between login cycles
    sleep(5 + Math.random() * 5);
  });
}