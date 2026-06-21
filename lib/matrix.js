const { MAX_MATRIX_LEGS } = require('./security');

/**
 * Expand GitHub Actions matrix definitions into debuggable legs.
 */

function cartesianProduct(dimensions) {
  const keys = Object.keys(dimensions);
  if (!keys.length) return [{}];

  const [first, ...rest] = keys;
  const restProduct = cartesianProduct(
    Object.fromEntries(rest.map((k) => [k, dimensions[k]]))
  );

  const out = [];
  for (const value of dimensions[first]) {
    for (const combo of restProduct) {
      out.push({ [first]: value, ...combo });
    }
  }
  return out;
}

function normalizeMatrixValues(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value && typeof value === 'object') return Object.entries(value).map(([k, v]) => `${k}:${v}`);
  return [String(value)];
}

function parseMatrixDefinition(matrixDef = {}) {
  const dimensions = {};
  for (const [key, value] of Object.entries(matrixDef)) {
    if (key === 'include' || key === 'exclude') continue;
    dimensions[key] = normalizeMatrixValues(value);
  }
  return dimensions;
}

function applyIncludeExclude(legs, matrixDef = {}) {
  let result = [...legs];

  if (Array.isArray(matrixDef.include)) {
    for (const item of matrixDef.include) {
      if (item && typeof item === 'object') result.push({ ...item });
    }
  }

  if (Array.isArray(matrixDef.exclude)) {
    result = result.filter((leg) => {
      return !matrixDef.exclude.some((ex) => {
        if (!ex || typeof ex !== 'object') return false;
        return Object.entries(ex).every(([k, v]) => String(leg[k]) === String(v));
      });
    });
  }

  return result;
}

function expandJobMatrix(job) {
  if (!job.matrix || !Object.keys(job.matrix).length) {
    return [];
  }

  const dimensions = parseMatrixDefinition(job.matrix);
  let legs = cartesianProduct(dimensions);
  legs = applyIncludeExclude(legs, job.matrix);

  return legs.map((values, index) => ({
    id: `${job.id}:leg-${index}`,
    jobId: job.id,
    jobName: job.name,
    index,
    values,
    label: Object.entries(values).map(([k, v]) => `${k}=${v}`).join(', '),
  }));
}

function listWorkflowMatrixLegs(workflow) {
  const legs = [];
  for (const job of workflow.jobs) {
    legs.push(...expandJobMatrix(job));
    if (legs.length > MAX_MATRIX_LEGS) {
      throw new Error(`Matrix has too many legs (${legs.length}). Max ${MAX_MATRIX_LEGS}.`);
    }
  }
  return legs;
}

function workflowHasMatrix(workflow) {
  return workflow.jobs.some((job) => job.matrix && Object.keys(job.matrix).length > 0);
}

function matrixLegToActArgs(leg) {
  if (!leg?.values) return [];
  return Object.entries(leg.values).map(([key, value]) => `${key}:${value}`);
}

function getSelectedMatrixForJob(session, jobId) {
  const selected = session.matrixLegs || {};
  return selected[jobId] || null;
}

module.exports = {
  expandJobMatrix,
  listWorkflowMatrixLegs,
  workflowHasMatrix,
  matrixLegToActArgs,
  getSelectedMatrixForJob,
  cartesianProduct,
};