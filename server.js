const express = require('express');
const fs = require('fs');
const path = require('path');
const { parseWorkflow } = require('./lib/parser');
const {
  getCapabilities,
  createSession,
  serializeSession,
  toggleBreakpoint,
  resetSession,
  runNext,
  runUntilPause,
  runFrom,
  inspectSessionState,
  resumeSession,
  evalExpression,
  evaluateAtBreakpoint,
  getMatrixInfo,
  monitorSentinelRun,
} = require('./lib/engine');
const {
  getAllowedRoots,
  resolveInsideRoot,
  assertYamlSize,
  assertSessionId,
  assertStepId,
  assertLoopbackHost,
  isLoopbackOrigin,
  assertWorkflowLimits,
  sanitizeErrorMessage,
  pruneSessions,
  listYamlFiles,
} = require('./lib/security');
const {
  assertInsecureBindHasToken,
  verifyRequestToken,
  verifyCsrfToken,
  getBootCsrfToken,
  authRequired,
} = require('./lib/auth');
const { analyzeWorkflowPreflight } = require('./lib/preflight');
const { allowRequest } = require('./lib/rate-limit');

assertInsecureBindHasToken();

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3847;
const HOST = assertLoopbackHost(
  process.env.ACTDEBUG_HOST || process.env.STEPACT_HOST || process.env.PIPELINEPAD_HOST || '127.0.0.1'
);
const ALLOWED_ROOTS = getAllowedRoots(ROOT);
const sessions = new Map();

function apiError(res, status, err) {
  const message = sanitizeErrorMessage(err?.message || err, ALLOWED_ROOTS);
  return res.status(status).json({ error: message });
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '512kb' }));

app.use('/api', (req, res, next) => {
  if (!allowRequest(req)) {
    return res.status(429).json({ error: 'Too many requests. Slow down.' });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    const origin = req.get('origin');
    const referer = req.get('referer');
    if (origin && !isLoopbackOrigin(origin)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    if (!origin && referer && !isLoopbackOrigin(referer)) {
      return res.status(403).json({ error: 'Forbidden referer' });
    }
    if (!verifyCsrfToken(req)) {
      return res.status(403).json({ error: 'Invalid or missing CSRF token' });
    }
  }

  const publicHealth = req.method === 'GET' && req.path === '/health';
  if (!publicHealth && !verifyRequestToken(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  next();
});

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.static(path.join(ROOT, 'public'), {
  dotfiles: 'deny',
  index: 'index.html',
}));

function getSession(id) {
  assertSessionId(id);
  pruneSessions(sessions);
  return sessions.get(id) || null;
}

function readWorkflowFile(filePath) {
  const resolved = resolveInsideRoot(filePath, ALLOWED_ROOTS);
  if (!fs.existsSync(resolved)) {
    throw new Error('Workflow file not found');
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error('Not a file');
  const source = fs.readFileSync(resolved, 'utf8');
  assertYamlSize(source);
  return {
    source,
    resolved,
    workflow: parseWorkflow(source, path.basename(resolved)),
  };
}

app.get('/api/bootstrap', (_req, res) => {
  const caps = getCapabilities();
  res.json({
    csrfToken: getBootCsrfToken(),
    engine: caps.engine,
    engineReason: caps.reason,
    authRequired: authRequired(),
  });
});

app.get('/api/health', (req, res) => {
  const caps = getCapabilities();
  const payload = {
    ok: true,
    name: 'actdebug',
    version: '0.4.0',
    mode: 'local-only',
    host: HOST,
    engine: caps.engine,
    engineReason: caps.reason,
    authRequired: authRequired(),
    act: {
      available: caps.act.available,
      bundled: caps.act.bundled,
      version: caps.act.version || null,
    },
    docker: {
      available: caps.docker.available,
    },
    privacy: 'No workflow data leaves your machine. Sessions are in-memory only.',
  };

  if (verifyRequestToken(req)) {
    payload.act = caps.act;
    payload.docker = caps.docker;
    payload.allowedRoots = ALLOWED_ROOTS;
    payload.companion = {
      role: 'debugger',
      engine: 'nektos/act',
      engineUrl: 'https://github.com/nektos/act',
      docs: {
        architecture: 'docs/ARCHITECTURE.md',
        upstreamProposals: 'docs/UPSTREAM_ACT.md',
      },
    };
  }

  res.json(payload);
});

app.post('/api/workflows/parse', (req, res) => {
  try {
    const { yaml: source, filename = 'workflow.yml' } = req.body;
    if (!source || typeof source !== 'string') {
      return res.status(400).json({ error: 'Missing yaml string in body' });
    }
    assertYamlSize(source);
    const workflow = parseWorkflow(source, filename);
    const matrix = getMatrixInfo(workflow);
    const caps = getCapabilities();
    const preflight = analyzeWorkflowPreflight(workflow, caps);
    res.json({ workflow, matrix, preflight });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

app.get('/api/examples', (_req, res) => {
  try {
    const files = listYamlFiles(path.join(ROOT, 'examples'), ALLOWED_ROOTS);
    const examples = files.map((filePath) => {
      const source = fs.readFileSync(filePath, 'utf8');
      return {
        filename: path.basename(filePath),
        label: path.basename(filePath, path.extname(filePath)),
        source,
      };
    });
    res.json({ examples });
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.get('/api/fixtures', (_req, res) => {
  try {
    const demoRoot = path.join(ROOT, 'fixtures', 'demo-repo');
    const workflowPath = path.join(demoRoot, '.github', 'workflows', 'ci.yml');
    const { source, workflow } = readWorkflowFile(workflowPath);
    res.json({
      fixture: {
        id: 'demo-repo',
        name: 'Demo App Repository',
        description: 'Dummy project with scripts and a real-looking CI workflow.',
        workflow,
        source,
      },
    });
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.post('/api/sessions', (req, res) => {
  try {
    const { workflow, cwd, fixtureId } = req.body;
    if (!workflow) {
      return res.status(400).json({ error: 'Missing workflow' });
    }
    assertWorkflowLimits(workflow);

    let sessionCwd = cwd || ROOT;
    if (fixtureId === 'demo-repo') {
      sessionCwd = path.join(ROOT, 'fixtures', 'demo-repo');
    } else if (cwd) {
      sessionCwd = resolveInsideRoot(cwd, ALLOWED_ROOTS);
    }

    const session = createSession(workflow, {
      cwd: sessionCwd,
      allowedRoots: ALLOWED_ROOTS,
      engine: req.body.engine,
      matrixLegs: req.body.matrixLegs || {},
      trustRemoteActions: Boolean(req.body.trustRemoteActions),
    });
    pruneSessions(sessions);
    sessions.set(session.id, session);
    const caps = getCapabilities();
    const preflight = analyzeWorkflowPreflight(workflow, caps);
    res.status(201).json({ session: serializeSession(session), preflight });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

app.get('/api/sessions/:id', (req, res) => {
  try {
    const session = getSession(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    res.json({ session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

app.delete('/api/sessions/:id', (req, res) => {
  try {
    const session = getSession(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    sessions.delete(session.id);
    res.json({ ok: true });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

app.post('/api/sessions/:id/breakpoints', (req, res) => {
  try {
    const session = getSession(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const { stepId } = req.body;
    assertStepId(stepId);
    const breakpoints = toggleBreakpoint(session, stepId);
    res.json({ breakpoints, session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

app.post('/api/sessions/:id/reset', (req, res) => {
  try {
    const session = getSession(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    resetSession(session);
    res.json({ session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

app.post('/api/sessions/:id/step', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const outcome = await runNext(session, { ignoreBreakpoint: Boolean(req.body.ignoreBreakpoint) });
    res.json({ outcome, session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.post('/api/sessions/:id/run', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const outcome = await runUntilPause(session);
    res.json({ outcome, session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.get('/api/sessions/:id/state', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const result = await inspectSessionState(session);
    if (!result.ok) return apiError(res, 400, result.error);
    res.json(result);
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.post('/api/sessions/:id/eval', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const { expression } = req.body;
    if (!expression || typeof expression !== 'string') {
      const auto = evaluateAtBreakpoint(session);
      return res.json({ ok: true, ...auto });
    }
    const result = await evalExpression(session, expression);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.post('/api/sessions/:id/continue', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const outcome = await monitorSentinelRun(session);
    res.json({ outcome, session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.post('/api/sessions/:id/resume', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const result = await resumeSession(session);
    if (!result.ok) return apiError(res, 400, result.error);
    res.json({ session: serializeSession(session), ok: true });
  } catch (err) {
    return apiError(res, 500, err);
  }
});

app.post('/api/sessions/:id/run-from', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const { index } = req.body;
  if (typeof index !== 'number' || !Number.isInteger(index)) {
    return res.status(400).json({ error: 'Missing integer index' });
  }

  try {
    const outcome = await runFrom(session, index);
    res.json({ outcome, session: serializeSession(session) });
  } catch (err) {
    return apiError(res, 400, err);
  }
});

if (require.main === module) {
  const caps = getCapabilities();
  app.listen(PORT, HOST, () => {
    console.log(`ActDebug (local-only) http://${HOST}:${PORT}`);
    console.log('Privacy: workflows and sessions never leave this machine.');
    if (authRequired()) {
      console.log('Auth: API token required (ACTDEBUG_TOKEN / X-ActDebug-Token).');
    }
    if (caps.docker?.available) {
      console.warn('[ActDebug] Docker is enabled — equivalent to elevated local access. Debug trusted workflows only.');
    }
  });
}

module.exports = { app, ROOT, ALLOWED_ROOTS, sessions };