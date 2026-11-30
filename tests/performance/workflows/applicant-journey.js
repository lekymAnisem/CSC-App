/**
 * Applicant Journey Workflow
 * End-to-end simulation of a typical applicant's experience
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const EMAIL = __ENV.USER_EMAIL || 'test@example.com';
const PASSWORD = __ENV.USER_PASSWORD || 'synthetic-password';

if (!BASE_URL) {
  throw new Error('BASE_URL is required');
}

const metrics = {
  pageLoad: new Trend('applicant_journey_page_load_ms', true),
  apiLatency: new Trend('applicant_journey_api_ms', true),
  journeySuccess: new Rate('applicant_journey_success'),
};

const DECLARATION = JSON.stringify({
  declaration: true,
  privacy: true,
  terms: true,
});

export const options = {
  vus: 50,
  duration: '10m',
  thresholds: {
    http_req_failed: ['rate<0.02'],
    applicant_journey_success: ['rate>0.95'],
  },
};

export default function () {
  group('Applicant Journey', () => {
    // 1. Load landing page
    const pageStart = Date.now();
    const landingRes = http.get(BASE_URL + '/', {
      headers: { Origin: CLIENT_ORIGIN },
      tags: { name: 'landing_page' },
    });
    metrics.pageLoad.add(Date.now() - pageStart);
    
    check(landingRes, {
      'landing page loads': (r) => r.status === 200,
    });

    // 2. View catalog of exams
    const catalogStart = Date.now();
    const catalogRes = http.get(BASE_URL + '/api/public/exams', {
      headers: { Origin: CLIENT_ORIGIN },
      tags: { name: 'exam_catalog' },
    });
    metrics.apiLatency.add(Date.now() - catalogStart);
    
    check(catalogRes, {
      'catalog accessible': (r) => r.status === 200,
      'catalog returns exams': (r) => r.json().length > 0,
    });

    // 3. Login
    const loginStart = Date.now();
    const loginRes = http.post(
      BASE_URL + '/api/auth/login',
      JSON.stringify({ email: EMAIL, password: PASSWORD }),
      {
        headers: {
          Origin: CLIENT_ORIGIN,
          'Content-Type': 'application/json',
        },
        tags: { name: 'login' },
      }
    );
    metrics.apiLatency.add(Date.now() - loginStart);
    
    const sessionCookie = loginRes.cookies?.access?.[0]?.value;
    
    check(loginRes, {
      'login succeeds': (r) => r.status === 200,
      'has session cookie': () => Boolean(sessionCookie),
    }) || sessionCookie === '';

    if (!sessionCookie) {
      metrics.journeySuccess.add(false);
      return;
    }

    const authHeaders = {
      Origin: CLIENT_ORIGIN,
      Cookie: `access=${sessionCookie}`,
    };

    // 4. Get application form
    const appRes = http.get(BASE_URL + '/api/applications', {
      headers: authHeaders,
      tags: { name: 'get_applications' },
    });
    
    check(appRes, {
      'can list applications': (r) => r.status === 200,
    });

    // 5. Submit application
    const submitStart = Date.now();
    const submitRes = http.post(
      BASE_URL + '/api/applications',
      JSON.stringify({ personalInfo: { email: EMAIL } }),
      {
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        tags: { name: 'create_application' },
      }
    );
    metrics.apiLatency.add(Date.now() - submitStart);

    if (submitRes.status === 201) {
      const appId = submitRes.json('id');
      
      // 6. Complete application
      const completeRes = http.patch(
        BASE_URL + `/api/applications/${appId}`,
        JSON.stringify({ personalInfo: { firstName: 'Test', lastName: 'User' } }),
        {
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          tags: { name: 'complete_application' },
        }
      );

      check(completeRes, {
        'application completed': (r) => r.status === 200,
      });

      metrics.journeySuccess.add(true);
    } else {
      metrics.journeySuccess.add(false);
    }

    // Wait between iterations
    sleep(5 + Math.random() * 5);
  });
}