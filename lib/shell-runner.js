const { spawn } = require('child_process');
const os = require('os');
const {
  STEP_TIMEOUT_MS,
  sanitizeEnv,
  redactEnv,
  resolveWorkingDirectory,
  newSessionId,
} = require('./security');
const { mergeSessionEnv } = require('./host-env');

const DEFAULT_GITHUB_CONTEXT = {
  GITHUB_WORKSPACE: process.cwd(),
  GITHUB_REPOSITORY: 'local/debug',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: 'local-debug-sha',
  GITHUB_ACTOR: os.userInfo().username || 'actdebug',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_JOB: 'debug',
  GITHUB_RUN_ID: String(Date.now()),
  GITHUB_RUN_NUMBER: '1',
  GITHUB_WORKFLOW: 'actdebug-local',
};

function createSession(workflow, options = {}) {
  const cwd = options.cwd || process.cwd();
  const allowedRoots = options.allowedRoots || [cwd];
  const flatSteps = flattenSteps(workflow);

  return {
    id: newSessionId(),
    engine: 'shell',
    workflow,
    cwd,
    allowedRoots,
    flatSteps,
    pointer: 0,
    breakpoints: new Set(),
    status: 'idle',
    history: [],
    env: sanitizeEnv({
      ...DEFAULT_GITHUB_CONTEXT,
      GITHUB_WORKSPACE: cwd,
      ...(workflow.env || {}),
      ...(options.env || {}),
    }),
    lastResult: null,
    containerState: null,
    createdAt: new Date().toISOString(),
  };
}

function flattenSteps(workflow) {
  const steps = [];
  for (const job of workflow.jobs) {
    for (const step of job.steps) {
      steps.push({
        ...step,
        jobName: job.name,
        runsOn: job.runsOn,
        globalIndex: steps.length,
      });
    }
  }
  return steps;
}

function serializeSession(session) {
  return {
    id: session.id,
    engine: session.engine || 'shell',
    workflow: session.workflow,
    cwd: session.cwd,
    flatSteps: session.flatSteps,
    pointer: session.pointer,
    breakpoints: [...session.breakpoints],
    status: session.status,
    history: session.history,
    env: redactEnv(session.env),
    lastResult: session.lastResult,
    containerState: session.containerState || null,
    actMeta: session.actMeta || null,
    createdAt: session.createdAt,
    progress: {
      current: session.pointer,
      total: session.flatSteps.length,
      percent: session.flatSteps.length
        ? Math.round((session.pointer / session.flatSteps.length) * 100)
        : 0,
    },
  };
}

function hydrateSession(data) {
  return {
    ...data,
    breakpoints: new Set(data.breakpoints || []),
  };
}

function toggleBreakpoint(session, stepId) {
  if (session.breakpoints.has(stepId)) {
    session.breakpoints.delete(stepId);
  } else {
    session.breakpoints.add(stepId);
  }
  return [...session.breakpoints];
}

function resetSession(session) {
  session.pointer = 0;
  session.status = 'idle';
  session.history = [];
  session.lastResult = null;
  session.containerState = null;
}

async function runNext(session, options = {}) {
  if (session.status === 'failed' && !options.fromFailureRecovery) {
    return { done: false, failed: true, result: session.lastResult, halted: true };
  }

  if (session.pointer >= session.flatSteps.length) {
    session.status = 'completed';
    return { done: true, result: null };
  }

  const step = session.flatSteps[session.pointer];

  if (session.breakpoints.has(step.id) && !options.ignoreBreakpoint) {
    session.status = 'paused';
    return {
      done: false,
      paused: true,
      reason: 'breakpoint',
      step,
      pointer: session.pointer,
    };
  }

  session.status = 'running';
  const startedAt = Date.now();
  let result;

  try {
    result = await executeStep(step, session);
  } catch (err) {
    result = {
      success: false,
      exitCode: 1,
      stdout: '',
      stderr: String(err.message || err),
      durationMs: Date.now() - startedAt,
      skipped: false,
      simulated: false,
    };
  }

  const record = buildHistoryRecord(step, result, startedAt);
  session.history.push(record);
  session.lastResult = record;
  session.pointer += 1;

  if (!result.success && !step.continueOnError) {
    session.status = 'failed';
    return { done: false, failed: true, result: record, step };
  }

  if (session.pointer >= session.flatSteps.length) {
    session.status = 'completed';
    return { done: true, result: record };
  }

  if (session.breakpoints.has(session.flatSteps[session.pointer].id)) {
    session.status = 'paused';
    return { done: false, paused: true, reason: 'breakpoint', result: record };
  }

  session.status = 'idle';
  return { done: false, result: record };
}

async function runUntilPause(session) {
  const results = [];
  while (session.pointer < session.flatSteps.length && session.status !== 'paused' && session.status !== 'failed') {
    const outcome = await runNext(session);
    if (outcome.result) results.push(outcome.result);
    if (outcome.paused || outcome.failed || outcome.done) {
      return { ...outcome, results };
    }
  }
  return { done: session.status === 'completed', results };
}

async function runFrom(session, globalIndex) {
  if (globalIndex < 0 || globalIndex >= session.flatSteps.length) {
    throw new Error('Invalid step index');
  }
  session.pointer = globalIndex;
  session.status = 'idle';
  return runNext(session, { ignoreBreakpoint: true, fromFailureRecovery: true });
}

function buildHistoryRecord(step, result, startedAt) {
  return {
    stepId: step.id,
    stepName: step.name,
    jobId: step.jobId,
    index: step.globalIndex,
    startedAt: new Date(startedAt).toISOString(),
    durationMs: result.durationMs,
    success: result.success,
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    skipped: result.skipped,
    simulated: result.simulated,
    note: result.note || null,
    engine: 'shell',
  };
}

async function executeStep(step, session) {
  const startedAt = Date.now();

  if (step.type === 'uses') {
    return {
      success: true,
      exitCode: 0,
      stdout: '',
      stderr: '',
      durationMs: Date.now() - startedAt,
      skipped: false,
      simulated: true,
      note: 'Action is simulated in shell mode. Install Docker to run via act.',
    };
  }

  if (step.type !== 'run' || !step.run) {
    return {
      success: true,
      exitCode: 0,
      stdout: '',
      stderr: '',
      durationMs: Date.now() - startedAt,
      skipped: true,
      simulated: false,
      note: 'Empty or unsupported step — skipped.',
    };
  }

  const env = sanitizeEnv({
    ...mergeSessionEnv(),
    ...session.env,
    ...step.env,
  });

  const cwd = resolveWorkingDirectory(
    session.cwd,
    step.workingDirectory,
    session.allowedRoots || [session.cwd]
  );

  const shell = pickShell(step.shell);
  const { stdout, stderr, exitCode, timedOut } = await runShell(shell, step.run, cwd, env);

  return {
    success: exitCode === 0 && !timedOut,
    exitCode: timedOut ? 124 : exitCode,
    stdout,
    stderr: timedOut ? `${stderr}\nStep timed out after ${STEP_TIMEOUT_MS}ms`.trim() : stderr,
    durationMs: Date.now() - startedAt,
    skipped: false,
    simulated: false,
    timedOut,
  };
}

function pickShell(shell) {
  if (shell === 'pwsh' || shell === 'powershell') {
    return process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
  }
  if (shell === 'python') return 'python3';
  if (shell === 'sh') return 'sh';
  return 'bash';
}

function runShell(shellBin, script, cwd, env) {
  return new Promise((resolve) => {
    let timedOut = false;
    let settled = false;

    const child = spawn(shellBin, ['-lc', script], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 1000);
    }, STEP_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    };

    child.on('close', (code) => {
      finish({
        stdout: truncate(stdout, 64_000),
        stderr: truncate(stderr, 64_000),
        exitCode: code ?? 1,
        timedOut,
      });
    });

    child.on('error', (err) => {
      finish({
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        exitCode: 1,
        timedOut,
      });
    });
  });
}

function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max) + '\n… [truncated]';
}

module.exports = {
  createSession,
  serializeSession,
  hydrateSession,
  toggleBreakpoint,
  resetSession,
  runNext,
  runUntilPause,
  runFrom,
  flattenSteps,
  buildHistoryRecord,
};