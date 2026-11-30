/**
 * Thresholds Configuration Library
 * Defines configurable thresholds for different test scenarios
 */

/**
 * Get thresholds for a specific scenario
 * @param {string} scenario - 'smoke', 'baseline', 'load', 'stress', 'burst'
 * @param {number} arrivals - Number of arrivals (for dynamic thresholds)
 * @returns {Object} k6 threshold configuration
 */
export function getThresholds(scenario, arrivals = 100) {
  const baseThresholds = {
    http_req_failed: 'rate<0.01',
    http_req_duration: 'p(95)<1000',
  };

  switch (scenario) {
    case 'smoke':
      return {
        ...baseThresholds,
        http_req_duration: 'p(95)<2000',
      };

    case 'baseline':
      return {
        ...baseThresholds,
        filing_completion: 'rate>0.99',
        durable_submissions: `count>=${arrivals}`,
      };

    case 'load':
      return {
        ...baseThresholds,
        filing_completion: 'rate>0.98',
        durable_submissions: `count>=${arrivals}`,
        queue_wait_ms: 'p(95)<60000',
      };

    case 'stress':
      return {
        ...baseThresholds,
        filing_completion: 'rate>0.95',
        durable_submissions: `count>=${Math.floor(arrivals * 0.95)}`,
        http_req_duration: 'p(95)<3000',
        queue_wait_ms: 'p(95)<120000',
      };

    case 'burst':
      return {
        http_req_failed: 'rate<0.05',
        filing_completion: 'rate>0.90',
        durable_submissions: `count>=${Math.floor(arrivals * 0.90)}`,
        http_req_duration: 'p(95)<5000',
        queue_wait_ms: 'p(99)<180000',
        dropped_iterations: 'count==0',
      };

    default:
      return baseThresholds;
  }
}

/**
 * Get arrival rate for given load level
 * @param {string} level - 'smoke', 'baseline', 'load', 'stress', 'burst'
 * @returns {number} Target arrivals per second
 */
export function getArrivalRate(level) {
  const rates = {
    smoke: 1,
    baseline: 3,
    load: 5,
    stress: 10,
    burst: 33,
  };
  return rates[level] || 3;
}

/**
 * Get queue capacity for given load
 * @param {number} arrivals - Total arrivals
 * @param {string} level - 'smoke', 'baseline', 'load', 'stress', 'burst'
 * @returns {number} Required queue capacity
 */
export function getQueueCapacity(arrivals, level = 'load') {
  const ratios = {
    smoke: 0.01,
    baseline: 0.05,
    load: 0.10,
    stress: 0.15,
    burst: 0.25,
  };
  return Math.ceil(arrivals * ratios[level]);
}