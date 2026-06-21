const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const SENTINEL_PREFIX = '__actdebug_pause_';

/**
 * Rebuild a GitHub Actions workflow document for act execution.
 */
function workflowToDocument(workflow, options = {}) {
  const jobs = {};
  for (const job of workflow.jobs) {
    jobs[job.id] = {
      name: job.name,
      'runs-on': job.runsOn || 'ubuntu-latest',
      ...(job.needs?.length ? { needs: job.needs } : {}),
      ...(job.if ? { if: job.if } : {}),
      ...(Object.keys(job.env || {}).length ? { env: job.env } : {}),
      steps: job.steps.map((step) => stepToYaml(step, options)),
    };
  }

  return {
    name: workflow.name,
    on: workflow.on?.length === 1 ? workflow.on[0] : (workflow.on || ['push']),
    ...(Object.keys(workflow.env || {}).length ? { env: workflow.env } : {}),
    jobs,
  };
}

function stepToYaml(step, options = {}) {
  const out = { name: step.name };
  if (step.uses) {
    out.uses = step.uses;
    if (step.with && Object.keys(step.with).length) out.with = step.with;
  }
  if (step.run) {
    let run = step.run;
    if (options.forAct && step.workingDirectory) {
      run = `cd ${shellQuote(step.workingDirectory)} && ${run}`;
    }
    out.run = run;
    if (step.shell) out.shell = step.shell;
  }
  if (step.env && Object.keys(step.env).length) out.env = step.env;
  if (step.if) out.if = step.if;
  if (step.workingDirectory && !options.forAct) out['working-directory'] = step.workingDirectory;
  if (step.timeoutMinutes) out['timeout-minutes'] = step.timeoutMinutes;
  if (step.continueOnError) out['continue-on-error'] = true;
  return out;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function sliceWorkflow(workflow, targetJobId, upToStepIndex, options = {}) {
  const doc = workflowToDocument(workflow, { forAct: options.forAct });
  const job = doc.jobs[targetJobId];
  if (!job) throw new Error(`Job not found: ${targetJobId}`);
  job.steps = job.steps.slice(0, upToStepIndex + 1);
  return doc;
}

function sentinelStep(globalIndex, controlDir) {
  const marker = `at_step_${globalIndex}`;
  return {
    name: `${SENTINEL_PREFIX}${globalIndex}`,
    run: [
      'set -euo pipefail',
      `CONTROL_DIR="${controlDir}"`,
      'mkdir -p "$CONTROL_DIR"',
      `echo "paused" > "$CONTROL_DIR/${marker}"`,
      'rm -f "$CONTROL_DIR/resume"',
      'while [ ! -f "$CONTROL_DIR/resume" ]; do',
      '  sleep 0.3',
      'done',
      `rm -f "$CONTROL_DIR/${marker}" "$CONTROL_DIR/resume"`,
    ].join('\n'),
    shell: 'bash',
    env: {
      ACTDEBUG_CONTROL_DIR: controlDir,
    },
  };
}

/**
 * Inject sentinel pause steps before each real step (and optionally after the last).
 * Sentinels block until the host writes CONTROL_DIR/resume.
 */
function injectSentinelSteps(workflow, options = {}) {
  const doc = workflowToDocument(workflow, { forAct: true });
  const controlDir = options.controlDir || '/tmp/actdebug-control';
  const breakpoints = options.breakpoints || new Set();
  let globalIndex = 0;

  for (const [jobId, job] of Object.entries(doc.jobs)) {
    const expanded = [];
    for (const step of job.steps) {
      const stepId = `${jobId}:${expanded.filter((s) => !s.name?.startsWith(SENTINEL_PREFIX)).length}`;
      const flatId = options.flatSteps?.[globalIndex]?.id || stepId;
      const shouldPause = options.pauseAll
        || breakpoints.has(flatId)
        || options.pauseBefore?.has(globalIndex);

      if (shouldPause) {
        expanded.push(sentinelStep(globalIndex, controlDir));
      }
      expanded.push(step);
      globalIndex += 1;
    }
    job.steps = expanded;
  }

  return doc;
}

function writeWorkflowFile(doc, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const yamlText = yaml.dump(doc, { lineWidth: 120, noRefs: true });
  fs.writeFileSync(destPath, yamlText, 'utf8');
  return destPath;
}

function writeEventFile(destDir, eventName = 'push') {
  fs.mkdirSync(destDir, { recursive: true });
  const eventPath = path.join(destDir, 'event.json');
  const payload = {
    ref: 'refs/heads/main',
    repository: {
      name: 'actdebug-local',
      full_name: 'local/actdebug-local',
    },
  };
  fs.writeFileSync(eventPath, JSON.stringify(payload), 'utf8');
  return { eventPath, eventName };
}

function prepareActWorkspace(session, options = {}) {
  const base = path.join(session.actWorkspace, options.subdir || 'current');
  fs.mkdirSync(base, { recursive: true });

  const workflowsDir = path.join(base, '.github', 'workflows');
  fs.mkdirSync(workflowsDir, { recursive: true });

  const workflowPath = path.join(workflowsDir, 'actdebug-debug.yml');
  writeWorkflowFile(options.document, workflowPath);

  const { eventPath, eventName } = writeEventFile(base, options.eventName || 'push');
  return { base, workflowPath, eventPath, eventName };
}

function isSentinelStepName(name) {
  return String(name || '').startsWith(SENTINEL_PREFIX);
}

module.exports = {
  SENTINEL_PREFIX,
  workflowToDocument,
  sliceWorkflow,
  injectSentinelSteps,
  writeWorkflowFile,
  writeEventFile,
  prepareActWorkspace,
  isSentinelStepName,
};