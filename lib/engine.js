const { detectCapabilities } = require('./act-detect');
const actRunner = require('./act-runner');
const shellRunner = require('./shell-runner');
const { evaluateExpression, evaluateText, evaluateAtBreakpoint, collectWorkflowExpressions } = require('./expr-eval');
const { listWorkflowMatrixLegs, workflowHasMatrix } = require('./matrix');
const { assertTrustedActions } = require('./action-trust');

let cachedCapabilities = null;

function getCapabilities(forceRefresh = false) {
  if (!cachedCapabilities || forceRefresh) {
    cachedCapabilities = detectCapabilities();
  }
  return cachedCapabilities;
}

function createSession(workflow, options = {}) {
  assertTrustedActions(workflow, options);
  const caps = getCapabilities();
  const preferEngine = options.engine || process.env.ACTDEBUG_ENGINE || process.env.STEPACT_ENGINE;

  if (preferEngine === 'shell') {
    return shellRunner.createSession(workflow, options);
  }

  if (preferEngine === 'act' && !caps.canRunAct) {
    throw new Error(`act engine requested but unavailable: ${caps.reason}`);
  }

  return actRunner.createSession(workflow, { ...options, capabilities: caps });
}

function serializeSession(session) {
  if (session.engine === 'shell') return shellRunner.serializeSession(session);
  return actRunner.serializeSession(session);
}

function hydrateSession(data) {
  if (data.engine === 'shell') return shellRunner.hydrateSession(data);
  return actRunner.hydrateSession(data);
}

function toggleBreakpoint(session, stepId) {
  if (session.engine === 'shell') return shellRunner.toggleBreakpoint(session, stepId);
  return actRunner.toggleBreakpoint(session, stepId);
}

function resetSession(session) {
  if (session.engine === 'shell') return shellRunner.resetSession(session);
  return actRunner.resetSession(session);
}

async function runNext(session, options = {}) {
  if (session.engine === 'shell') return shellRunner.runNext(session, options);
  return actRunner.runNext(session, options);
}

async function runUntilPause(session) {
  if (session.engine === 'shell') return shellRunner.runUntilPause(session);
  return actRunner.runUntilPause(session);
}

async function runFrom(session, globalIndex) {
  if (session.engine === 'shell') return shellRunner.runFrom(session, globalIndex);
  return actRunner.runFrom(session, globalIndex);
}

async function inspectSessionState(session) {
  if (session.engine === 'shell') {
    return {
      ok: true,
      engine: 'shell',
      state: {
        env: shellRunner.serializeSession(session).env,
        note: 'Shell mode — inspect local env only. Install Docker for container state.',
      },
    };
  }
  return actRunner.inspectSessionState(session);
}

async function resumeSession(session) {
  if (session.engine === 'shell') {
    session.status = 'idle';
    return { ok: true, session: serializeSession(session) };
  }
  return actRunner.resumeSession(session);
}

async function evalExpression(session, expression) {
  try {
    const value = evaluateExpression(expression, session);
    return { ok: true, expression, value };
  } catch (err) {
    return { ok: false, expression, error: err.message };
  }
}

function getMatrixInfo(workflow) {
  const legs = listWorkflowMatrixLegs(workflow);
  return {
    hasMatrix: workflowHasMatrix(workflow),
    legs,
  };
}

module.exports = {
  getCapabilities,
  createSession,
  serializeSession,
  hydrateSession,
  toggleBreakpoint,
  resetSession,
  runNext,
  runUntilPause,
  runFrom,
  inspectSessionState,
  resumeSession,
  evalExpression,
  evaluateText,
  evaluateAtBreakpoint,
  collectWorkflowExpressions,
  getMatrixInfo,
  monitorSentinelRun: (session) => actRunner.monitorSentinelRun(session),
};