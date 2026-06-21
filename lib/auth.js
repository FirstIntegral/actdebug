'use strict';

const crypto = require('crypto');

function getConfiguredToken() {
  const token = process.env.ACTDEBUG_TOKEN;
  return token && String(token).trim() ? String(token).trim() : null;
}

function authRequired() {
  return Boolean(getConfiguredToken()) || process.env.ACTDEBUG_INSECURE_BIND === '1';
}

function assertInsecureBindHasToken() {
  if (process.env.ACTDEBUG_INSECURE_BIND === '1' && !getConfiguredToken()) {
    console.error('[ActDebug] ACTDEBUG_TOKEN is required when ACTDEBUG_INSECURE_BIND=1');
    process.exit(1);
  }
}

function verifyRequestToken(req) {
  if (!authRequired()) return true;
  const expected = getConfiguredToken();
  if (!expected) return false;
  const provided = req.get('x-actdebug-token') || req.get('authorization')?.replace(/^Bearer\s+/i, '');
  return Boolean(provided && provided === expected);
}

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

/** Per-process CSRF token for the Web UI (defense in depth alongside Origin checks). */
const bootCsrfToken = generateToken();

function getBootCsrfToken() {
  return bootCsrfToken;
}

function verifyCsrfToken(req) {
  if (authRequired()) return true;
  const provided = req.get('x-actdebug-csrf');
  return Boolean(provided && provided === bootCsrfToken);
}

module.exports = {
  getConfiguredToken,
  authRequired,
  assertInsecureBindHasToken,
  verifyRequestToken,
  generateToken,
  getBootCsrfToken,
  verifyCsrfToken,
};