const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_YAML_BYTES = 512 * 1024;
const MAX_YAML_DEPTH = 64;
const MAX_YAML_ANCHORS = 128;
const MAX_SESSIONS = 50;
const MAX_WORKFLOW_JOBS = 50;
const MAX_WORKFLOW_STEPS = 500;
const MAX_MATRIX_LEGS = 256;
const MAX_EXTRA_ROOTS = 8;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const STEP_TIMEOUT_MS = 60_000;
const SESSION_ID_RE = /^sess_[a-z0-9]+_[a-f0-9]{16}$/;
const STEP_ID_RE = /^[a-zA-Z0-9._-]+:\d+$/;
const JOB_ID_RE = /^[a-zA-Z0-9._-]+$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

const SECRET_ENV_KEYS = /^(.*)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|PRIVATE)(.*)$/i;

function getAllowedRoots(appRoot) {
  const roots = [
    path.resolve(appRoot),
    path.resolve(appRoot, 'fixtures'),
    path.resolve(appRoot, 'examples'),
  ];

  const extra = process.env.ACTDEBUG_ALLOWED_ROOTS;
  if (!extra) return [...new Set(roots)];

  if (process.env.ACTDEBUG_TRUST_EXTRA_ROOTS !== '1') {
    console.warn('[ActDebug] Ignoring ACTDEBUG_ALLOWED_ROOTS until ACTDEBUG_TRUST_EXTRA_ROOTS=1');
    return [...new Set(roots)];
  }

  const homeRoot = (() => {
    try {
      return fs.realpathSync.native(os.homedir());
    } catch {
      return path.resolve(os.homedir());
    }
  })();

  const parts = extra.split(path.delimiter).map((p) => p.trim()).filter(Boolean);
  if (parts.length > MAX_EXTRA_ROOTS) {
    console.warn(`[ActDebug] ACTDEBUG_ALLOWED_ROOTS has ${parts.length} entries; max ${MAX_EXTRA_ROOTS}`);
  }

  for (const part of parts.slice(0, MAX_EXTRA_ROOTS)) {
    try {
      const resolved = path.resolve(part);
      const real = fs.realpathSync.native(resolved);
      if (process.env.ACTDEBUG_ALLOW_ANY_ROOT !== '1' && !isPathInside(real, homeRoot)) {
        console.warn(`[ActDebug] Skipping extra root outside home directory: ${part}`);
        continue;
      }
      roots.push(real);
    } catch {
      console.warn(`[ActDebug] Skipping invalid extra root: ${part}`);
    }
  }

  return [...new Set(roots)];
}

function isPathInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function realAllowedRoots(allowedRoots) {
  const out = [];
  for (const root of allowedRoots) {
    try {
      out.push(fs.realpathSync.native(path.resolve(root)));
    } catch {
      out.push(path.resolve(root));
    }
  }
  return [...new Set(out)];
}

function resolveInsideRoot(requested, allowedRoots) {
  if (!requested || typeof requested !== 'string') {
    throw new Error('Invalid path');
  }
  if (requested.includes('\0')) {
    throw new Error('Invalid path');
  }

  const resolved = path.resolve(requested);
  const roots = realAllowedRoots(allowedRoots);

  for (const root of roots) {
    if (!isPathInside(resolved, root)) continue;
    let real;
    try {
      real = fs.realpathSync.native(resolved);
    } catch (err) {
      if (err && err.code === 'ENOENT') throw new Error('Path not found');
      throw err;
    }
    for (const realRoot of roots) {
      if (isPathInside(real, realRoot)) {
        return real;
      }
    }
    throw new Error('Path escapes allowed directories via symlink.');
  }
  throw new Error('Path is outside allowed directories. For privacy, ActDebug only reads files inside its own project folder.');
}

function assertLoopbackHost(host) {
  const value = String(host || '127.0.0.1').trim();
  if (LOOPBACK_HOSTS.has(value)) return value;
  if (process.env.ACTDEBUG_INSECURE_BIND === '1') {
    console.warn(`[ActDebug] WARNING: binding to non-loopback host "${value}" (ACTDEBUG_INSECURE_BIND=1). Anyone who can reach this port can trigger code execution.`);
    return value;
  }
  console.warn(`[ActDebug] Refusing to bind to "${value}". Using 127.0.0.1. Set ACTDEBUG_INSECURE_BIND=1 to override.`);
  return '127.0.0.1';
}

function isLoopbackOrigin(value) {
  if (!value || typeof value !== 'string') return true;
  try {
    const url = value.includes('://') ? new URL(value) : new URL(value, 'http://local');
    return LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function newSessionId() {
  const stamp = Date.now().toString(36);
  const rand = crypto.randomBytes(8).toString('hex');
  return `sess_${stamp}_${rand}`;
}

function assertWorkflowLimits(workflow) {
  if (!workflow || !Array.isArray(workflow.jobs)) {
    throw new Error('Invalid workflow');
  }
  if (workflow.jobs.length > MAX_WORKFLOW_JOBS) {
    throw new Error(`Workflow has too many jobs (${workflow.jobs.length}). Max ${MAX_WORKFLOW_JOBS}.`);
  }
  let steps = 0;
  for (const job of workflow.jobs) {
    if (!JOB_ID_RE.test(job.id)) {
      throw new Error(`Invalid job id: ${job.id}`);
    }
    steps += job.steps?.length || 0;
  }
  if (steps > MAX_WORKFLOW_STEPS) {
    throw new Error(`Workflow has too many steps (${steps}). Max ${MAX_WORKFLOW_STEPS}.`);
  }
}

function assertYamlComplexity(source) {
  let depth = 0;
  let maxDepth = 0;
  let anchors = 0;
  for (const ch of source) {
    if (ch === '\n') depth = 0;
    if (ch === ' ') depth += 1;
    else if (ch === '\t') depth += 2;
    else depth = 0;
    if (depth > maxDepth) maxDepth = depth;
  }
  anchors = (source.match(/&[A-Za-z0-9_-]+/g) || []).length;
  if (maxDepth > MAX_YAML_DEPTH) {
    throw new Error(`Workflow YAML nesting too deep (max ${MAX_YAML_DEPTH} spaces).`);
  }
  if (anchors > MAX_YAML_ANCHORS) {
    throw new Error(`Workflow YAML has too many anchors (max ${MAX_YAML_ANCHORS}).`);
  }
}

function assertYamlSize(source) {
  if (typeof source !== 'string') throw new Error('YAML must be a string');
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > MAX_YAML_BYTES) {
    throw new Error(`Workflow YAML too large (${bytes} bytes). Max ${MAX_YAML_BYTES} bytes.`);
  }
  assertYamlComplexity(source);
}

function sanitizeErrorMessage(message, allowedRoots = []) {
  let text = String(message || 'Request failed');
  const home = os.homedir();
  if (home) text = text.split(home).join('~');
  for (const root of allowedRoots) {
    text = text.split(root).join('<project>');
  }
  return text.replace(/\/(?:home|Users)\/[^/\s]+/g, '~').slice(0, 500);
}

function assertSessionId(id) {
  if (!SESSION_ID_RE.test(id)) {
    throw new Error('Invalid session id');
  }
}

function assertStepId(id) {
  if (!STEP_ID_RE.test(id)) {
    throw new Error('Invalid step id');
  }
}

function sanitizeEnv(env = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof key !== 'string' || key.includes('\0')) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = String(value);
    }
  }
  return clean;
}

function redactEnv(env = {}) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    out[key] = SECRET_ENV_KEYS.test(key) ? '[redacted]' : value;
  }
  return out;
}

function resolveWorkingDirectory(sessionCwd, workingDirectory, allowedRoots) {
  if (!workingDirectory) {
    return resolveInsideRoot(sessionCwd, allowedRoots);
  }
  const base = resolveInsideRoot(sessionCwd, allowedRoots);
  const target = path.resolve(base, workingDirectory);
  return resolveInsideRoot(target, allowedRoots);
}

function pruneSessions(sessions) {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    const age = now - new Date(session.createdAt).getTime();
    if (age > SESSION_TTL_MS) sessions.delete(id);
  }
  if (sessions.size > MAX_SESSIONS) {
    const sorted = [...sessions.entries()].sort(
      (a, b) => new Date(a[1].createdAt) - new Date(b[1].createdAt)
    );
    while (sessions.size > MAX_SESSIONS) {
      sessions.delete(sorted.shift()[0]);
    }
  }
}

function listYamlFiles(dir, allowedRoots) {
  const resolvedDir = resolveInsideRoot(dir, allowedRoots);
  if (!fs.existsSync(resolvedDir)) return [];
  const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /\.ya?ml$/i.test(e.name))
    .map((e) => path.join(resolvedDir, e.name));
}

function containerControlMount(sessionId) {
  const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '');
  return `/tmp/actdebug-control-${safe}`;
}

module.exports = {
  MAX_YAML_BYTES,
  MAX_SESSIONS,
  MAX_WORKFLOW_JOBS,
  MAX_WORKFLOW_STEPS,
  MAX_MATRIX_LEGS,
  containerControlMount,
  SESSION_TTL_MS,
  STEP_TIMEOUT_MS,
  JOB_ID_RE,
  getAllowedRoots,
  resolveInsideRoot,
  assertLoopbackHost,
  isLoopbackOrigin,
  newSessionId,
  assertWorkflowLimits,
  assertYamlSize,
  assertYamlComplexity,
  sanitizeErrorMessage,
  assertSessionId,
  assertStepId,
  sanitizeEnv,
  redactEnv,
  resolveWorkingDirectory,
  pruneSessions,
  listYamlFiles,
  isPathInside,
};