'use strict';

const http = require('http');
const https = require('https');

function requestJson(baseUrl, method, path, body, token, csrf) {
  const url = new URL(path, baseUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    return Promise.reject(new Error('ActDebug server must be localhost (privacy).'));
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    return Promise.reject(new Error('ActDebug server URL must use http or https.'));
  }

  const payload = body ? JSON.stringify(body) : null;
  const lib = url.protocol === 'https:' ? https : http;
  const headers = payload
    ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    : {};
  if (token) headers['X-ActDebug-Token'] = token;
  if (csrf) headers['X-ActDebug-CSRF'] = csrf;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method,
        headers,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = data ? JSON.parse(data) : null;
          } catch {
            return reject(new Error(`Invalid JSON from ActDebug (${res.statusCode})`));
          }
          if (res.statusCode >= 400) {
            const msg = parsed?.error || parsed?.message || `HTTP ${res.statusCode}`;
            return reject(new Error(msg));
          }
          resolve(parsed);
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

class ActDebugClient {
  constructor(baseUrl, token = '') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
    this.csrf = '';
  }

  async ensureBootstrap() {
    if (this.csrf) return;
    const data = await requestJson(this.baseUrl, 'GET', '/api/bootstrap', null, this.token);
    this.csrf = data?.csrfToken || '';
  }

  health() {
    return requestJson(this.baseUrl, 'GET', '/api/health', null, this.token);
  }

  async parseWorkflow(source, filename) {
    await this.ensureBootstrap();
    return requestJson(this.baseUrl, 'POST', '/api/workflows/parse', { yaml: source, filename }, this.token, this.csrf);
  }

  async createSession(workflow, cwd, matrixLegs) {
    await this.ensureBootstrap();
    return requestJson(this.baseUrl, 'POST', '/api/sessions', { workflow, cwd, matrixLegs }, this.token, this.csrf);
  }

  async step(sessionId) {
    await this.ensureBootstrap();
    return requestJson(this.baseUrl, 'POST', `/api/sessions/${sessionId}/step`, {}, this.token, this.csrf);
  }

  async runUntilPause(sessionId) {
    await this.ensureBootstrap();
    return requestJson(this.baseUrl, 'POST', `/api/sessions/${sessionId}/run`, {}, this.token, this.csrf);
  }

  inspect(sessionId) {
    return requestJson(this.baseUrl, 'GET', `/api/sessions/${sessionId}/state`, null, this.token);
  }

  async resume(sessionId) {
    await this.ensureBootstrap();
    return requestJson(this.baseUrl, 'POST', `/api/sessions/${sessionId}/resume`, {}, this.token, this.csrf);
  }
}

module.exports = { ActDebugClient };