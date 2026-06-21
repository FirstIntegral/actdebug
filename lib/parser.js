const yaml = require('js-yaml');
const { assertWorkflowLimits } = require('./security');

/**
 * Parse a GitHub Actions workflow YAML into a debuggable structure.
 */
function parseWorkflow(source, filename = 'workflow.yml') {
  let doc;
  try {
    doc = yaml.load(source, { schema: yaml.JSON_SCHEMA });
  } catch (err) {
    throw new Error(`Invalid YAML in ${filename}: ${err.message}`);
  }

  if (!doc || typeof doc !== 'object') {
    throw new Error('Workflow file is empty or invalid');
  }

  const workflow = {
    name: doc.name || filename.replace(/\.ya?ml$/, ''),
    filename,
    on: normalizeTriggers(doc.on),
    env: doc.env || {},
    jobs: [],
  };

  const jobs = doc.jobs || {};
  for (const [jobId, jobDef] of Object.entries(jobs)) {
    workflow.jobs.push(parseJob(jobId, jobDef, workflow.env));
  }

  if (workflow.jobs.length === 0) {
    throw new Error('No jobs found in workflow');
  }

  assertWorkflowLimits(workflow);
  return workflow;
}

function normalizeTriggers(on) {
  if (!on) return ['manual'];
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on;
  return Object.keys(on);
}

function parseJob(jobId, jobDef, workflowEnv) {
  const mergedEnv = { ...workflowEnv, ...(jobDef.env || {}) };
  const steps = [];

  for (let i = 0; i < (jobDef.steps || []).length; i++) {
    steps.push(parseStep(jobId, i, jobDef.steps[i], mergedEnv));
  }

  const strategy = jobDef.strategy || {};

  return {
    id: jobId,
    name: jobDef.name || jobId,
    runsOn: jobDef['runs-on'] || 'ubuntu-latest',
    needs: normalizeNeeds(jobDef.needs),
    if: jobDef.if || null,
    env: jobDef.env || {},
    matrix: strategy.matrix || null,
    failFast: strategy['fail-fast'] !== false,
    maxParallel: strategy['max-parallel'] ?? null,
    steps,
  };
}

function normalizeNeeds(needs) {
  if (!needs) return [];
  return Array.isArray(needs) ? needs : [needs];
}

function parseStep(jobId, index, stepDef, inheritedEnv) {
  const id = `${jobId}:${index}`;
  const name = stepDef.name || stepDef.id || stepDef.uses || stepDef.run || `Step ${index + 1}`;
  const type = stepDef.run ? 'run' : stepDef.uses ? 'uses' : 'unknown';

  return {
    id,
    jobId,
    index,
    name: String(name),
    type,
    run: stepDef.run || null,
    uses: stepDef.uses || null,
    with: stepDef.with || {},
    env: { ...inheritedEnv, ...(stepDef.env || {}) },
    if: stepDef.if || null,
    shell: stepDef.shell || 'bash',
    workingDirectory: stepDef['working-directory'] || null,
    timeoutMinutes: stepDef['timeout-minutes'] || null,
    continueOnError: Boolean(stepDef['continue-on-error']),
  };
}

module.exports = { parseWorkflow };