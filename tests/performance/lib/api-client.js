/**
 * k6 API Client Library
 * Reusable HTTP client wrapper with automatic origin handling and session management
 */

import http from 'k6/http';

/**
 * Creates an API client with configured base URL and origin
 * @param {string} baseUrl - Base URL for the target application
 * @param {string} [clientOrigin] - Origin header value (defaults to baseUrl)
 * @returns {Object} API client instance
 */
export function createApiClient(baseUrl, clientOrigin) {
  const origin = clientOrigin || baseUrl;
  
  return {
    /**
     * Get request with proper headers
     */
    get(path, options = {}) {
      const url = baseUrl + path;
      const headers = options.headers || {};
      headers['Origin'] = origin;
      return http.get(url, { ...options, headers });
    },
    
    /**
     * Post request with JSON body
     */
    post(path, body, options = {}) {
      const url = baseUrl + path;
      const headers = options.headers || {};
      headers['Origin'] = origin;
      headers['Content-Type'] = 'application/json';
      return http.post(url, JSON.stringify(body), { ...options, headers });
    },
    
    /**
     * Put request
     */
    put(path, body, options = {}) {
      const url = baseUrl + path;
      const headers = options.headers || {};
      headers['Origin'] = origin;
      headers['Content-Type'] = 'application/json';
      return http.put(url, JSON.stringify(body), { ...options, headers });
    },
    
    /**
     * Patch request
     */
    patch(path, body, options = {}) {
      const url = baseUrl + path;
      const headers = options.headers || {};
      headers['Origin'] = origin;
      headers['Content-Type'] = 'application/json';
      return http.patch(url, JSON.stringify(body), { ...options, headers });
    },
    
    /**
     * Delete request
     */
    del(path, options = {}) {
      const url = baseUrl + path;
      const headers = options.headers || {};
      headers['Origin'] = origin;
      return http.del(url, { ...options, headers });
    }
  };
}

/**
 * Session manager for authentication tokens
 */
export function createSession(client) {
  let accessToken = null;
  let refreshToken = null;
  
  return {
    /**
     * Refresh session using refresh token
     */
    async refresh() {
      if (!refreshToken) return false;
      
      const res = client.post('/api/auth/refresh', {});
      if (res.status !== 201) return false;
      
      accessToken = res.cookies.access?.value;
      refreshToken = res.cookies.refresh?.value;
      return true;
    },
    
    /**
     * Login with email/password
     */
    async login(email, password) {
      const res = client.post('/api/auth/login', { email, password });
      if (res.status !== 200) return false;
      
      accessToken = res.cookies.access?.value;
      refreshToken = res.cookies.refresh?.value;
      return true;
    },
    
    /**
     * Get headers with auth cookies
     */
    getAuthHeaders() {
      return {
        Cookie: accessToken && refreshToken 
          ? `access=${accessToken}; refresh=${refreshToken}`
          : undefined
      }.filter(Boolean);
    }
  };
}