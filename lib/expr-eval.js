/**
 * Evaluate GitHub Actions-style ${{ }} expressions at breakpoints.
 * Uses live session + container context (act env when available).
 */

function extractExpressions(text) {
  if (!text || typeof text !== 'string') return [];
  const matches = [];
  const re = /\$\{\{\s*([\s\S]*?)\s*\}\}/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    matches.push({ full: m[0], inner: m[1].trim() });
  }
  return matches;
}

function buildEvalContext(session) {
  const step = session.flatSteps?.[session.pointer] || session.flatSteps?.[session.pointer - 1];
  let matrixLeg = step ? getSelectedMatrixForJob(session, step.jobId) : null;
  if (!matrixLeg && session.matrixLegs) {
    const legs = Object.values(session.matrixLegs);
    if (legs.length) matrixLeg = legs[0];
  }

  const githubEnv = session.containerState?.githubEnv || {};
  const runnerEnv = session.containerState?.runnerEnv || {};
  const env = { ...session.env, ...githubEnv, ...runnerEnv };

  const github = {
    workspace: session.cwd,
    repository: env.GITHUB_REPOSITORY || 'local/actdebug-local',
    ref: env.GITHUB_REF || 'refs/heads/main',
    sha: env.GITHUB_SHA || 'local-debug-sha',
    actor: env.GITHUB_ACTOR || 'actdebug',
    event_name: env.GITHUB_EVENT_NAME || 'push',
    job: step?.jobId || env.GITHUB_JOB || 'debug',
    run_id: env.GITHUB_RUN_ID || '1',
    run_number: env.GITHUB_RUN_NUMBER || '1',
    workflow: env.GITHUB_WORKFLOW || session.workflow?.name || 'workflow',
  };

  const matrix = matrixLeg?.values || {};

  return {
    github,
    env,
    vars: {},
    matrix,
    job: {
      status: session.status === 'completed' ? 'success' : session.status === 'failed' ? 'failure' : 'in_progress',
    },
    steps: buildStepsContext(session),
    needs: {},
  };
}

function getSelectedMatrixForJob(session, jobId) {
  const legs = session.matrixLegs || {};
  return legs[jobId] || null;
}

function buildStepsContext(session) {
  const out = {};
  for (const record of session.history || []) {
    const stepId = record.stepId?.split(':').pop() || String(record.index);
    out[stepId] = {
      outputs: {},
      conclusion: record.success ? 'success' : 'failure',
      outcome: record.success ? 'success' : 'failure',
    };
  }
  return out;
}

function resolvePath(ctx, pathExpr) {
  const parts = pathExpr.trim().split('.').filter(Boolean);
  let cur = ctx;
  for (const part of parts) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

function tokenize(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    if (/\s/.test(expr[i])) { i += 1; continue; }

    const two = expr.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('()'.includes(expr[i])) {
      tokens.push({ type: 'paren', value: expr[i] });
      i += 1;
      continue;
    }
    if (expr[i] === "'" || expr[i] === '"') {
      const q = expr[i];
      let j = i + 1;
      let value = '';
      while (j < expr.length && expr[j] !== q) {
        value += expr[j];
        j += 1;
      }
      tokens.push({ type: 'string', value });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(expr[i]) || (expr[i] === '-' && /[0-9]/.test(expr[i + 1]))) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j += 1;
      tokens.push({ type: 'number', value: Number(expr.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(expr[i])) {
      let j = i;
      while (j < expr.length && /[a-zA-Z0-9_.]/.test(expr[j])) j += 1;
      tokens.push({ type: 'ident', value: expr.slice(i, j) });
      i = j;
      continue;
    }
    throw new Error(`Unexpected token near: ${expr.slice(i, i + 12)}`);
  }
  return tokens;
}

function parseExpression(tokens, ctx) {
  let pos = 0;

  function peek() { return tokens[pos]; }
  function consume(type, value) {
    const t = tokens[pos];
    if (!t || t.type !== type || (value != null && t.value !== value)) {
      throw new Error(`Expected ${type}${value ? ` ${value}` : ''}`);
    }
    pos += 1;
    return t;
  }

  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === 'op' && peek().value === '||') {
      consume('op', '||');
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  function parseAnd() {
    let left = parseCompare();
    while (peek()?.type === 'op' && peek().value === '&&') {
      consume('op', '&&');
      const right = parseCompare();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  function parseCompare() {
    let left = parsePrimary();
    const op = peek();
    if (op?.type === 'op' && ['==', '!=', '>=', '<='].includes(op.value)) {
      consume('op', op.value);
      const right = parsePrimary();
      switch (op.value) {
        case '==': return left == right;
        case '!=': return left != right;
        case '>=': return left >= right;
        case '<=': return left <= right;
        default: return false;
      }
    }
    return left;
  }

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');

    if (t.type === 'paren' && t.value === '(') {
      consume('paren', '(');
      const val = parseOr();
      consume('paren', ')');
      return val;
    }
    if (t.type === 'string') {
      consume('string');
      return t.value;
    }
    if (t.type === 'number') {
      consume('number');
      return t.value;
    }
    if (t.type === 'ident') {
      consume('ident');
      if (t.value === 'true') return true;
      if (t.value === 'false') return false;
      if (t.value === 'null') return null;
      return resolvePath(ctx, t.value);
    }
    throw new Error(`Unexpected token: ${t.value}`);
  }

  const result = parseOr();
  if (pos < tokens.length) throw new Error('Unexpected trailing tokens');
  return result;
}

function evaluateExpression(expr, session) {
  const inner = String(expr).replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '').trim();
  const ctx = buildEvalContext(session);

  if (inner.startsWith('contains(') && inner.endsWith(')')) {
    const args = inner.slice('contains('.length, -1);
    const comma = args.indexOf(',');
    if (comma === -1) throw new Error('contains() expects 2 arguments');
    const hay = evaluateExpression(args.slice(0, comma).trim(), session);
    const needle = evaluateExpression(args.slice(comma + 1).trim(), session);
    return String(hay).includes(String(needle));
  }

  if (inner.startsWith('startsWith(') && inner.endsWith(')')) {
    const args = inner.slice('startsWith('.length, -1);
    const comma = args.indexOf(',');
    const hay = evaluateExpression(args.slice(0, comma).trim(), session);
    const needle = evaluateExpression(args.slice(comma + 1).trim(), session);
    return String(hay).startsWith(String(needle));
  }

  if (inner.startsWith('endsWith(') && inner.endsWith(')')) {
    const args = inner.slice('endsWith('.length, -1);
    const comma = args.indexOf(',');
    const hay = evaluateExpression(args.slice(0, comma).trim(), session);
    const needle = evaluateExpression(args.slice(comma + 1).trim(), session);
    return String(hay).endsWith(String(needle));
  }

  if (/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(inner)) {
    return resolvePath(ctx, inner);
  }

  const tokens = tokenize(inner);
  return parseExpression(tokens, ctx);
}

function evaluateText(text, session) {
  const parts = extractExpressions(text);
  if (!parts.length) return { text, evaluations: [] };

  let rendered = text;
  const evaluations = [];
  for (const part of parts) {
    try {
      const value = evaluateExpression(part.inner, session);
      evaluations.push({ expression: part.full, value, ok: true });
      rendered = rendered.replace(part.full, String(value ?? ''));
    } catch (err) {
      evaluations.push({ expression: part.full, error: err.message, ok: false });
    }
  }
  return { text: rendered, evaluations };
}

function collectWorkflowExpressions(workflow) {
  const found = [];
  const add = (source, expr) => found.push({ source, expression: expr });

  for (const job of workflow.jobs) {
    if (job.if) extractExpressions(job.if).forEach((e) => add(`job ${job.id} if`, e.full));
    for (const step of job.steps) {
      if (step.if) extractExpressions(step.if).forEach((e) => add(`step ${step.id} if`, e.full));
      for (const [k, v] of Object.entries(step.env || {})) {
        extractExpressions(String(v)).forEach((e) => add(`step ${step.id} env.${k}`, e.full));
      }
    }
  }
  return found;
}

function evaluateAtBreakpoint(session) {
  const step = session.flatSteps?.[session.pointer] ?? session.flatSteps?.[session.pointer - 1];
  if (!step) return { step: null, evaluations: [] };

  const targets = [];
  if (step.if) targets.push({ source: 'step if', text: step.if });
  for (const [k, v] of Object.entries(step.env || {})) {
    if (String(v).includes('${{')) targets.push({ source: `env ${k}`, text: String(v) });
  }

  const evaluations = targets.map((t) => {
    const result = evaluateText(t.text, session);
    return { source: t.source, ...result };
  });

  return { step: { id: step.id, name: step.name }, evaluations };
}

module.exports = {
  extractExpressions,
  buildEvalContext,
  evaluateExpression,
  evaluateText,
  collectWorkflowExpressions,
  evaluateAtBreakpoint,
};