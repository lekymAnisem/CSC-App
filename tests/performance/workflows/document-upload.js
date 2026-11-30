/**
 * Document Upload Workflow
 * Simulates document upload patterns including multipart handling
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL;
const CLIENT_ORIGIN = __ENV.CLIENT_ORIGIN || BASE_URL;
const VU_COUNT = Number(__ENV.VU_COUNT || 20);
const UPLOAD_SIZE_MB = Number(__ENV.UPLOAD_SIZE_MB || 0.5);
const DURATION = __ENV.DURATION || '3m';

if (!BASE_URL) {
  throw new Error('BASE_URL is required');
}

const uploadSuccess = new Rate('upload_success');
const uploadLatency = new Trend('upload_latency_ms');
const scanLatency = new Trend('document_scan_latency_ms');
const uploadFailures = new Counter('upload_failures');

const credentials = {
  email: __ENV.USER_EMAIL || 'test@example.com',
  password: __ENV.USER_PASSWORD || 'synthetic-password',
};

export const options = {
  vus: VU_COUNT,
  duration: DURATION,
  thresholds: {
    http_req_failed: ['rate<0.05'],
    upload_success: ['rate>0.95'],
  },
};

/**
 * Generate synthetic document content
 */
function generateDocumentContent(sizeMb) {
  const size = Math.floor(sizeMb * 1024 * 1024);
  // Generate random bytes for realistic upload simulation
  return new Array(size).fill(0).map(() => Math.floor(Math.random() * 256)).join('');
}

export default function () {
  group('Document Upload Flow', () => {
    // 1. Login first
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
      uploadFailures.add(1);
      return;
    }

    const accessCookie = loginRes.cookies?.access?.[0]?.value;
    const headers = {
      Origin: CLIENT_ORIGIN,
      Cookie: `access=${accessCookie}`,
    };

    // 2. Get upload URL
    const uploadUrlRes = http.get(`${BASE_URL}/api/documents/upload-url`, {
      headers,
      tags: { name: 'get_upload_url' },
    });

    check(uploadUrlRes, {
      'get upload URL': (r) => r.status === 200,
    });

    const uploadUrl = uploadUrlRes.json('url');
    const documentId = uploadUrlRes.json('documentId');

    if (!uploadUrl || !documentId) {
      uploadFailures.add(1);
      return;
    }

    // 3. Upload document (multipart form data)
    const documentContent = generateDocumentContent(UPLOAD_SIZE_MB);
    
    const uploadParams = {
      headers: {
        'Content-Type': 'application/pdf',
      },
      tags: { name: 'document_upload' },
    };

    const uploadStart = Date.now();
    const uploadRes = http.put(uploadUrl, documentContent, uploadParams);
    uploadLatency.add(Date.now() - uploadStart);

    if (uploadRes.status === 200 || uploadRes.status === 201) {
      uploadSuccess.add(true);
      
      // 4. Wait for virus scan
      const scanStart = Date.now();
      let scanStatus = 'pending';
      let attempts = 0;
      
      while (scanStatus === 'pending' && attempts < 30) {
        const statusRes = http.get(
          `${BASE_URL}/api/documents/${documentId}/status`,
          { headers, tags: { name: 'document_status' } }
        );
        
        if (statusRes.status === 200) {
          scanStatus = statusRes.json('status');
          if (scanStatus === 'completed') {
            scanLatency.add(Date.now() - scanStart);
            uploadSuccess.add(true);
            break;
          } else if (scanStatus === 'failed') {
            uploadFailures.add(1);
            break;
          }
        }
        
        attempts++;
        sleep(2);
      }
    } else {
      uploadFailures.add(1);
    }

    // Cleanup session
    http.post(
      `${BASE_URL}/api/auth/logout`,
      JSON.stringify({}),
      { headers, tags: { name: 'logout' } }
    );

    sleep(10);
  });
}