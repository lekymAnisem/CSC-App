/**
 * Application Submission Workflow
 * Tests the complete application submission process
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend, Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const VU_COUNT = Number(__ENV.VU_COUNT || 50);
const DURATION = __ENV.DURATION || '5m';

if (!BASE_URL) {
  throw new Error('BASE_URL is required');
}

const submissionSuccess = new Rate('submission_success');
const submissionLatency = new Trend('submission_latency_ms');
const verificationLatency = new Trend('verification_latency_ms');
const duplicateSubmissions = new Counter('duplicate_submissions');

const DECLARATION = JSON.stringify({
  declaration: true,
  privacy: true,
  terms: true,
});

const credentials = {
  email: __ENV.USER_EMAIL || 'test@example.com',
  password: __ENV.USER_PASSWORD || 'synthetic-password',
};

export const options = {
  vus: VU_COUNT,
  duration: DURATION,
  thresholds: {
    http_req_failed: ['rate<0.02'],
    submission_success: ['rate>0.98'],
  },
};

export default function () {
  group('Application Submission Flow', () => {
    // 1. Login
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

    if (loginRes.status !== 200) {
      submissionSuccess.add(false);
      return;
    }

    const accessCookie = loginRes.cookies?.access?.[0]?.value;
    const headers = {
      Origin: CLIENT_ORIGIN,
      Cookie: `access=${accessCookie}`,
    };

    // 2. Get available exams
    const catalogRes = http.get(`${BASE_URL}/api/public/exams`, {
      headers,
      tags: { name: 'catalog' },
    });

    check(catalogRes, {
      'catalog returned': (r) => r.status === 200,
    });

    const exams = catalogRes.json();
    const examId = exams[0]?.id;

    if (!examId) {
      submissionSuccess.add(false);
      return;
    }

    // 3. Get examination slots
    const slotsRes = http.get(`${BASE_URL}/api/schedule/${examId}/slots`, {
      headers,
      tags: { name: 'slots' },
    });

    check(slotsRes, {
      'slots returned': (r) => r.status === 200,
    });

    const slots = slotsRes.json();
    const slotId = slots[0]?.id;

    if (!slotId) {
      submissionSuccess.add(false);
      return;
    }

    // 4. Create new application
    const createRes = http.post(
      `${BASE_URL}/api/applications`,
      JSON.stringify({
        examId,
        slotId,
        personalInfo: {
          firstName: 'Test',
          lastName: 'User',
          email: credentials.email,
        },
      }),
      {
        headers: { ...headers, 'Content-Type': 'application/json' },
        tags: { name: 'create_app' },
      }
    );

    if (createRes.status !== 201) {
      // Check for duplicate
      if (createRes.status === 409) {
        duplicateSubmissions.add(1);
      }
      submissionSuccess.add(false);
      return;
    }

    const applicationId = createRes.json('id');
    const submissionStart = Date.now();

    // 5. Submit application
    const submitRes = http.post(
      `${BASE_URL}/api/applications/${applicationId}/submit`,
      DECLARATION,
      {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Idempotency-Key': `${credentials.email}-${applicationId}`,
        },
        tags: { name: 'submit_app' },
      }
    );

    submissionLatency.add(Date.now() - submissionStart);

    if (submitRes.status !== 201) {
      submissionSuccess.add(false);
      return;
    }

    const reference = submitRes.json('reference');
    check(submitRes, {
      'submit returns reference': () => Boolean(reference),
    });

    // 6. Verify application status
    const verifyStart = Date.now();
    const verifyRes = http.get(
      `${BASE_URL}/api/applications/${applicationId}/status`,
      { headers, tags: { name: 'verify' } }
    );
    verificationLatency.add(Date.now() - verifyStart);

    if (verifyRes.status === 200) {
      const status = verifyRes.json('status');
      check(verifyRes, {
        'application verified': (r) => r.status === 200,
        'status acknowledged': () => ['pending', 'processing', 'acknowledged'].includes(status),
      });
    }

    submissionSuccess.add(true);
    
    // Wait between submissions
    sleep(5 + Math.random() * 5);
  });
}