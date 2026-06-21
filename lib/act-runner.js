const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectCapabilities } = require('./act-detect');
const {
  sliceWorkflow,
  injectSentinelSteps,
  prepareActWorkspace,
  isSentinelStepName,
} = require('./act-transform');
const {
  controlDirForSession,
  writeResumeSignal,
  readPauseMarker,
  findLatestActContainer,
  inspectContainer,
} = require('./act-state');
const { matrixLegToActArgs, getSelectedMatrixForJob } = require('./matrix');
const { sanitizeEnv, redactEnv, newSessionId, containerControlMount } = require('./security');
const { mergeSessionEnv } = require('./host-env');
const shellRunner = require('./shell-runner');

const ACT_TIMEOUT_MS = 10 * 60_000;
function createSession(workflow, options = {}) {
  const caps = options.capabilities || detectCapabilities();
  if (!caps.canRunAct) {
    const session = shellRunner.createSession(workflow, options);
    session.engine = 'shell';
    session.fallbackReason = caps.reason;
    return session;
  }

  const cwd = options.cwd || process.cwd();
  const allowedRoots = options.allowedRoots || [cwd];
  const flatSteps = shellRunner.flattenSteps(workflow);
  const actWorkspace = path.join(
    os.tmpdir(),
    'actdebug',
    `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(actWorkspace, { recursive: true });

  const controlDir = path.join(actWorkspace, 'control');
  fs.mkdirSync(controlDir, { recursive: true });

  return {
    id: newSessionId(),
    engine: 'act',
    workflow,
    cwd,
    allowedRoots,
    flatSteps,
    pointer: 0,
    breakpoints: new Set(),
    status: 'idle',
    history: [],
    env: sanitizeEnv({
      GITHUB_WORKSPACE: cwd,
      ...(workflow.env || {}),
      ...(options.env || {}),
    }),
    matrixLegs: options.matrixLegs || {},
    lastResult: null,
    containerState: null,
    actWorkspace,
    actMeta: {
      binary: caps.act.binary,
      docker: caps.docker.binary,
      controlDir,
      containerId: null,
      mode: 'slice',
      sentinelStatus: null,
    },
    actProcess: null,
    actOutput: '',
    actCompletion: null,
    createdAt: new Date().toISOString(),
  };
}

function serializeSession(session) {
  const base = shellRunner.serializeSession(session);
  return {
    ...base,
    engine: session.engine || 'act',
    matrixLegs: session.matrixLegs || {},
    actMeta: session.actMeta ? {
      binary: session.actMeta.binary,
      docker: session.actMeta.docker,
      controlDir: session.actMeta.controlDir,
      containerId: session.actMeta.containerId,
      mode: session.actMeta.mode,
      sentinelStatus: session.actMeta.sentinelStatus,
    } : null,
    fallbackReason: session.fallbackReason || null,
  };
}

function hydrateSession(data) {
  return shellRunner.hydrateSession(data);
}

function toggleBreakpoint(session, stepId) {
  return shellRunner.toggleBreakpoint(session, stepId);
}

function resetSession(session) {
  stopActProcess(session);
  shellRunner.resetSession(session);
  session.actOutput = '';
  session.actCompletion = null;
  if (session.actWorkspace) {
    const controlDir = controlDirForSession(session);
    fs.mkdirSync(controlDir, { recursive: true });
    for (const file of fs.readdirSync(controlDir)) {
      try { fs.unlinkSync(path.join(controlDir, file)); } catch { /* ignore */ }
    }
  }
  if (session.actMeta) {
    session.actMeta.containerId = null;
    session.actMeta.mode = 'slice';
    session.actMeta.sentinelStatus = null;
  }
}

function stopActProcess(session) {
  if (session.actProcess && !session.actProcess.killed) {
    session.actProcess.kill('SIGTERM');
  }
  session.actProcess = null;
}

function appendActOutput(session, chunk) {
  session.actOutput = truncate((session.actOutput || '') + chunk.toString(), 120_000);
  syncPointerFromActOutput(session);
}

function syncPointerFromActOutput(session) {
  const lines = String(session.actOutput || '').split('\n');
  for (const step of session.flatSteps) {
    if (step.globalIndex < session.pointer) continue;
    const escaped = step.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`Success - Main ${escaped}`);
    if (lines.some((line) => re.test(line))) {
      if (step.globalIndex >= session.pointer) {
        session.pointer = step.globalIndex + 1;
      }
    }
  }
}

async function runNext(session, options = {}) {
  if (session.engine === 'shell') {
    return shellRunner.runNext(session, options);
  }

  if (session.actMeta?.mode === 'sentinel' && session.actProcess) {
    return monitorSentinelRun(session);
  }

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
    await refreshContainerState(session);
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

  let actResult;
  try {
    actResult = await runActSlice(session, step);
  } catch (err) {
    actResult = {
      success: false,
      exitCode: 1,
      stdout: '',
      stderr: String(err.message || err),
      simulated: false,
      skipped: false,
    };
  }

  const record = shellRunner.buildHistoryRecord(step, {
    ...actResult,
    durationMs: Date.now() - startedAt,
    note: actResult.note || 'Executed via act (Docker)',
  }, startedAt);
  record.engine = 'act';

  session.history.push(record);
  session.lastResult = record;
  session.pointer += 1;

  await refreshContainerState(session);

  if (!actResult.success && !step.continueOnError) {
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
  if (session.engine === 'shell') {
    return shellRunner.runUntilPause(session);
  }

  if (session.actMeta?.mode === 'sentinel' && session.actProcess) {
    return monitorSentinelRun(session);
  }

  if (session.breakpoints.size > 0 && !session.actProcess) {
    return runUntilPauseSentinel(session);
  }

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

async function launchSentinelAct(session) {
  const controlDir = controlDirForSession(session);
  const inContainerDir = containerControlMount(session.id);
  const doc = injectSentinelSteps(session.workflow, {
    breakpoints: session.breakpoints,
    flatSteps: session.flatSteps,
    controlDir: inContainerDir,
  });

  const firstStep = session.flatSteps[session.pointer];
  const { eventPath } = prepareActWorkspace(session, {
    document: doc,
    subdir: 'sentinel-run',
  });

  session.actMeta.mode = 'sentinel';
  session.actMeta.sentinelStatus = 'running';
  session.actOutput = '';

  const actPromise = spawnAct(session, {
    jobId: firstStep.jobId,
    eventPath,
    workspaceSubdir: 'sentinel-run',
    extraArgs: ['--container-options', `-v ${controlDir}:${inContainerDir}`],
    background: true,
    onStdout: (chunk) => appendActOutput(session, chunk),
    onStderr: (chunk) => appendActOutput(session, chunk),
  });

  session.actProcess = actPromise.child;
  session.actCompletion = actPromise.completion;
}

async function runUntilPauseSentinel(session) {
  if (!session.actProcess) {
    await launchSentinelAct(session);
  }
  return monitorSentinelRun(session);
}

async function monitorSentinelRun(session) {
  const controlDir = controlDirForSession(session);
  const deadline = Date.now() + ACT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (session.actCompletion) {
      const settled = await Promise.race([
        session.actCompletion.then((r) => ({ done: true, result: r })),
        sleep(0).then(() => ({ done: false })),
      ]);
      if (settled.done) {
        return finalizeSentinelRun(session, settled.result);
      }
    }

    for (let i = session.pointer; i < session.flatSteps.length; i += 1) {
      const step = session.flatSteps[i];
      if (!session.breakpoints.has(step.id)) continue;
      if (readPauseMarker(controlDir, i)) {
        session.pointer = i;
        session.status = 'paused';
        session.actMeta.sentinelStatus = 'paused';
        await refreshContainerState(session);
        return {
          done: false,
          paused: true,
          reason: 'breakpoint',
          step,
          pointer: i,
          liveContainer: true,
        };
      }
    }

    syncPointerFromActOutput(session);
    await sleep(250);
  }

  throw new Error('Sentinel run timed out waiting for breakpoint');
}

function finalizeSentinelRun(session, result) {
  stopActProcess(session);
  session.actMeta.sentinelStatus = null;
  session.actMeta.mode = 'slice';

  const success = result?.code === 0;
  session.status = success ? 'completed' : 'failed';
  if (success) session.pointer = session.flatSteps.length;

  return {
    done: success,
    failed: !success,
    results: session.history,
    stdout: filterActOutput(result?.stdout || session.actOutput),
    stderr: filterActOutput(result?.stderr || ''),
  };
}

async function runFrom(session, globalIndex) {
  if (session.engine === 'shell') {
    return shellRunner.runFrom(session, globalIndex);
  }
  if (globalIndex < 0 || globalIndex >= session.flatSteps.length) {
    throw new Error('Invalid step index');
  }
  stopActProcess(session);
  session.actMeta.mode = 'slice';
  session.actMeta.sentinelStatus = null;
  session.pointer = globalIndex;
  session.status = 'idle';
  return runNext(session, { ignoreBreakpoint: true, fromFailureRecovery: true });
}

async function runActSlice(session, step) {
  const doc = sliceWorkflow(session.workflow, step.jobId, step.index, { forAct: true });
  const { eventPath } = prepareActWorkspace(session, { document: doc });
  const { code, stdout, stderr } = await spawnAct(session, {
    jobId: step.jobId,
    eventPath,
  });

  return {
    success: code === 0,
    exitCode: code ?? 1,
    stdout: filterActOutput(stdout),
    stderr: filterActOutput(stderr),
    simulated: false,
    skipped: false,
    note: step.type === 'uses' ? `act ran action: ${step.uses}` : null,
  };
}

function spawnAct(session, options = {}) {
  const caps = detectCapabilities();
  const actBin = session.actMeta?.binary || caps.act.binary;
  const subdir = options.workspaceSubdir || 'current';
  const workflowPath = path.join(
    session.actWorkspace,
    subdir,
    '.github',
    'workflows',
    'actdebug-debug.yml'
  );

  const args = [
    'push',
    '-j', options.jobId,
    '-C', session.cwd,
    '-W', workflowPath,
    '-e', options.eventPath,
    '-b',
    '-P', 'ubuntu-latest=catthehacker/ubuntu:act-latest',
  ];

  const matrixLeg = getSelectedMatrixForJob(session, options.jobId);
  for (const matrixArg of matrixLegToActArgs(matrixLeg)) {
    args.push('--matrix', matrixArg);
  }

  if (options.extraArgs) args.push(...options.extraArgs);

  return new Promise((resolve) => {
    const child = spawn(actBin, args, {
      cwd: session.cwd,
      env: mergeSessionEnv(session.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) child.kill('SIGTERM');
    }, ACT_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      options.onStdout?.(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      options.onStderr?.(chunk);
    });

    const completion = new Promise((done) => {
      child.on('close', (code) => {
        settled = true;
        clearTimeout(timer);
        done({
          code: code ?? 1,
          stdout: truncate(stdout, 96_000),
          stderr: truncate(stderr, 96_000),
        });
      });
      child.on('error', (err) => {
        settled = true;
        clearTimeout(timer);
        done({
          code: 1,
          stdout,
          stderr: `${stderr}\n${err.message}`.trim(),
        });
      });
    });

    if (options.background) {
      resolve({ child, completion });
      return;
    }

    completion.then((result) => resolve(result));
  });
}

function filterActOutput(text) {
  return String(text || '')
    .split('\n')
    .filter((line) => !isSentinelStepName(line))
    .join('\n')
    .trim();
}

async function refreshContainerState(session) {
  if (session.engine !== 'act') return null;
  const dockerBin = session.actMeta?.docker || 'docker';
  const latest = await findLatestActContainer(dockerBin);
  if (latest.container) {
    session.actMeta.containerId = latest.container.id;
  }
  if (!session.actMeta?.containerId) {
    session.containerState = null;
    return null;
  }

  const inspected = await inspectContainer(dockerBin, session.actMeta.containerId);
  if (inspected.ok) {
    session.containerState = {
      ...inspected.state,
      containerId: inspected.containerId,
      inspectedAt: inspected.inspectedAt,
    };
  }
  return session.containerState;
}

async function inspectSessionState(session) {
  if (session.engine !== 'act') {
    return { ok: false, error: 'State inspect requires act engine' };
  }
  await refreshContainerState(session);
  if (!session.containerState) {
    return { ok: false, error: 'No running act container found. Run a step first.' };
  }
  return {
    ok: true,
    state: redactEnv(session.containerState),
    containerId: session.actMeta.containerId,
    liveContainer: session.actMeta.sentinelStatus === 'paused',
  };
}

async function resumeSession(session) {
  if (session.status !== 'paused') {
    return { ok: false, error: 'Session is not paused' };
  }
  if (session.engine === 'shell') {
    session.status = 'idle';
    return { ok: true, session: serializeSession(session) };
  }

  if (session.actMeta?.mode === 'sentinel' && session.actProcess) {
    writeResumeSignal(session);
    session.status = 'running';
    session.actMeta.sentinelStatus = 'running';
    return { ok: true, session: serializeSession(session), liveContainer: true };
  }

  session.status = 'idle';
  return { ok: true, session: serializeSession(session) };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  inspectSessionState,
  resumeSession,
  refreshContainerState,
  monitorSentinelRun,
};