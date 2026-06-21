/**
 * Host environment variables safe to pass to act/docker child processes.
 * Never forward the full process.env — host secrets must not leak into containers.
 */

const ALLOWLIST = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_RUNTIME_DIR',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_TLS_VERIFY',
  'DOCKER_CERT_PATH',
  'DOCKER_CONFIG',
  'ACT_RUNNER_IMAGE',
  'CI',
]);

function pickHostEnv(extraKeys = []) {
  const env = {};
  for (const key of ALLOWLIST) {
    if (process.env[key] != null) env[key] = process.env[key];
  }
  for (const key of extraKeys) {
    if (typeof key === 'string' && process.env[key] != null) {
      env[key] = process.env[key];
    }
  }
  return env;
}

function mergeSessionEnv(sessionEnv = {}) {
  return { ...pickHostEnv(), ...sessionEnv };
}

module.exports = { ALLOWLIST, pickHostEnv, mergeSessionEnv };