/**
 * k6 Metrics Configuration
 * Centralized metric definitions and thresholds
 */

import { Counter, Gauge, Rate, Trend } from 'k6/metrics';

// Timing metrics
export const queueWaitTime = new Trend('queue_wait_ms', true);
export const filingEndTimeToEnd = new Trend('filing_end_to_end_ms', true);
export const apiResponseTime = new Trend('api_response_time_ms', true);

// Counters
export const filingStarted = new Counter('filing_started');
export const durableSubmissions = new Counter('durable_submissions');
export const apiRequests = new Counter('api_requests_total');

// Rates
export const apiErrorRate = new Rate('api_errors');
export const filingCompletionRate = new Rate('filing_completion');
export const queueEntryRate = new Rate('queue_entries');

// Gauges
export const currentQueuePosition = new Gauge('current_queue_position');
export const databaseConnections = new Gauge('database_connections');
export const redisUtilization = new Gauge('redis_utilization_percent');

// Document upload metrics
export const documentUploadTime = new Trend('document_upload_time_ms', true);
export const documentScanTime = new Trend('document_scan_time_ms', true);
export const documentUploadFailures = new Counter('document_upload_failures');

// Database metrics
export const databaseTransactionTime = new Trend('db_transaction_time_ms', true);
export const databaseQueryTime = new Trend('db_query_time_ms', true);

/**
 * Default thresholds for filing tests
 */
export const DEFAULT_THRESHOLDS = {
  http_req_failed: ['rate<0.01'], // Less than 1% failure rate
  http_req_duration: ['p(95)<1000'], // 95th percentile under 1s
  filing_completion: ['rate>0.99'], // 99% filing completion
  durable_submissions: ['count>={{ARRIVALS}}'], // All arrivals submitted
  dropped_iterations: ['count==0'], // No dropped iterations
  queue_wait_ms: ['p(95)<60000', 'p(99)<120000'], // Queue wait under 1-2 minutes
};

/**
 * Strict thresholds for stress testing
 */
export const STRESS_THRESHOLDS = {
  ...DEFAULT_THRESHOLDS,
  api_response_time_ms: ['p(95)<2000', 'p(99)<5000'],
  database_transaction_time_ms: ['p(95)<500', 'p(99)<1000'],
};

/**
 * Lightweight thresholds for smoke testing
 */
export const SMOKE_THRESHOLDS = {
  http_req_failed: ['rate<0.05'],
  http_req_duration: ['p(95)<2000'],
  filing_completion: ['rate>0.95'],
};

/**
 * Load thresholds based on expected capacity
 */
export const CAPACITY_THRESHOLDS = {
  low: { // 100-1,000 users
    http_req_duration: ['p(95)<500'],
    api_response_time_ms: ['p(95)<500'],
  },
  medium: { // 1,000-10,000 users
    http_req_duration: ['p(95)<1000'],
    api_response_time_ms: ['p(95)<1000'],
  },
  high: { // 10,000-50,000 users
    http_req_duration: ['p(95)<2000'],
    api_response_time_ms: ['p(95)<2000'],
  },
  extreme: { // 50,000+ users
    http_req_duration: ['p(95)<5000'],
    api_response_time_ms: ['p(95)<5000'],
  },
};