const yamlInput = document.getElementById('yamlInput');
const parseBtn = document.getElementById('parseBtn');
const loadExampleBtn = document.getElementById('loadExampleBtn');
const loadDemoBtn = document.getElementById('loadDemoBtn');
const exampleSelect = document.getElementById('exampleSelect');
const jobsList = document.getElementById('jobsList');
const outputBox = document.getElementById('outputBox');
const outputMeta = document.getElementById('outputMeta');
const historyList = document.getElementById('historyList');
const sessionStatus = document.getElementById('sessionStatus');
const progressBar = document.getElementById('progressBar');
const progressLabel = document.getElementById('progressLabel');
const parseHint = document.getElementById('parseHint');
const resetBtn = document.getElementById('resetBtn');
const stepBtn = document.getElementById('stepBtn');
const runBtn = document.getElementById('runBtn');
const healthHost = document.getElementById('healthHost');
const engineBadge = document.getElementById('engineBadge');
const resumeBtn = document.getElementById('resumeBtn');
const inspectBtn = document.getElementById('inspectBtn');
const statePanel = document.getElementById('statePanel');
const stateBox = document.getElementById('stateBox');
const matrixPanel = document.getElementById('matrixPanel');
const matrixLegFields = document.getElementById('matrixLegFields');
const exprInput = document.getElementById('exprInput');
const evalBtn = document.getElementById('evalBtn');
const exprBox = document.getElementById('exprBox');
const runHero = document.getElementById('runHero');
const resultIcon = document.getElementById('resultIcon');
const resultLabel = document.getElementById('resultLabel');
const resultTitle = document.getElementById('resultTitle');
const runStats = document.getElementById('runStats');
const errorDigest = document.getElementById('errorDigest');
const errorDigestList = document.getElementById('errorDigestList');
const consoleTitle = document.getElementById('consoleTitle');
const consoleTabs = document.getElementById('consoleTabs');
const copyOutputBtn = document.getElementById('copyOutputBtn');
const preflightPanel = document.getElementById('preflightPanel');
const preflightList = document.getElementById('preflightList');

let session = null;
let csrfToken = '';
let demoFixture = null;
let examples = [];
let health = null;
let pendingWorkflow = null;
let pendingMatrix = null;
let pendingSessionOptions = {};
let lastOutputText = '';
let currentLogTab = 'all';
let cachedLogResult = null;
let lastRenderedStepId = null;

const ERROR_PATTERNS = [
  /^.*❌.*$/i,
  /\bFailure\b/i,
  /\bfailed\b/i,
  /\berror\b/i,
  /\bERROR:/i,
  /exitcode/i,
  /command not found/i,
  /no such file/i,
  /OCI runtime exec failed/i,
  /Job '.*' failed/i,
];

const WARN_PATTERNS = [/^.*⚠.*$/i, /\bwarning\b/i, /\bWARN\b/];
const OK_PATTERNS = [/^.*✅.*$/i, /\bSuccess\b/i, /\bpassed\b/i, /\bOK\b/];

function getApiToken() {
  return sessionStorage.getItem('actdebugToken') || '';
}

function rememberApiToken(token) {
  if (token) sessionStorage.setItem('actdebugToken', token);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const token = getApiToken();
  if (token) headers['X-ActDebug-Token'] = token;
  if (csrfToken) headers['X-ActDebug-CSRF'] = csrfToken;

  const res = await fetch(path, {
    headers,
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === 'Unauthorized') {
    const entered = window.prompt('ActDebug API token required (ACTDEBUG_TOKEN):', getApiToken() || '');
    if (entered) {
      rememberApiToken(entered.trim());
      return api(path, options);
    }
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function setControlsEnabled(enabled) {
  resetBtn.disabled = !enabled;
  stepBtn.disabled = !enabled;
  runBtn.disabled = !enabled;
  inspectBtn.disabled = !enabled;
  evalBtn.disabled = !enabled;
  updateResumeButton();
}

function updateResumeButton() {
  resumeBtn.disabled = !session || session.status !== 'paused';
}

function classifyLine(line) {
  if (ERROR_PATTERNS.some((re) => re.test(line))) return 'err';
  if (WARN_PATTERNS.some((re) => re.test(line))) return 'warn';
  if (OK_PATTERNS.some((re) => re.test(line))) return 'ok';
  if (/^\s*\|/.test(line) || /^\[.*\]/.test(line)) return 'dim';
  return '';
}

function extractErrorLines(result) {
  const pool = [result.stderr, result.stdout, result.note].filter(Boolean).join('\n');
  const lines = pool.split('\n').map((l) => l.trim()).filter(Boolean);
  const hits = lines.filter((line) => classifyLine(line) === 'err');
  const unique = [...new Set(hits)];
  return unique.slice(0, 4);
}

function buildLogRows(text, startLine = 1) {
  if (!text) return { html: '', count: 0, errors: 0 };
  const lines = text.split('\n');
  let errors = 0;
  const rows = lines.map((line, i) => {
    const cls = classifyLine(line);
    if (cls === 'err') errors += 1;
    const ln = startLine + i;
    return `<tr class="log-row ${cls}"><td class="log-ln">${ln}</td><td class="log-gutter"><i></i></td><td class="log-text">${escapeHtml(line) || ' '}</td></tr>`;
  }).join('');
  return { html: rows, count: lines.length, errors };
}

function renderLogTable(result, tab) {
  const allText = [result.note, result.stdout, result.stderr].filter(Boolean).join('\n');
  const totalErrors = allText.split('\n').filter((l) => classifyLine(l) === 'err').length;

  if (tab === 'errors') {
    const errLines = allText.split('\n').filter((l) => classifyLine(l) === 'err');
    if (!errLines.length) return { html: '', errors: 0 };
    const { html } = buildLogRows(errLines.join('\n'), 1);
    return {
      html: `<table class="log-table"><tbody><tr class="log-section-head"><td colspan="3"><span class="log-section-tag stderr">Errors only</span></td></tr>${html}</tbody></table>`,
      errors: totalErrors,
    };
  }

  const chunks = [];
  let lineNo = 1;

  const maybeSection = (tag, label, text) => {
    if (!text) return;
    if (tab !== 'all' && tab !== tag) return;
    const { html, count } = buildLogRows(text, lineNo);
    lineNo += count;
    chunks.push(`<tr class="log-section-head"><td colspan="3"><span class="log-section-tag ${tag}">${label}</span></td></tr>${html}`);
  };

  maybeSection('note', 'Note', result.note);
  maybeSection('stdout', 'Stdout', result.stdout);
  maybeSection('stderr', 'Stderr', result.stderr);

  if (!chunks.length) return { html: '', errors: totalErrors };

  return {
    html: `<table class="log-table"><tbody>${chunks.join('')}</tbody></table>`,
    errors: totalErrors,
  };
}

function renderErrorDigest(result) {
  if (!result || result.success) {
    errorDigest.classList.add('hidden');
    errorDigestList.innerHTML = '';
    return;
  }

  const lines = extractErrorLines(result);
  if (!lines.length) {
    errorDigest.classList.add('hidden');
    return;
  }

  errorDigest.classList.remove('hidden');
  errorDigestList.innerHTML = lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('');
}

function renderConsole(result) {
  cachedLogResult = result;

  if (result && !result.success && result.stepId !== lastRenderedStepId && extractErrorLines(result).length) {
    currentLogTab = 'errors';
  }
  if (result?.stepId) lastRenderedStepId = result.stepId;

  if (!result) {
    lastRenderedStepId = null;
    outputBox.innerHTML = `<div class="console-empty"><span class="console-empty-icon">▸</span><p>Logs show up here with line numbers.<br>Failed lines jump into the digest above.</p></div>`;
    consoleTitle.textContent = 'pipeline output';
    copyOutputBtn.classList.add('hidden');
    lastOutputText = '';
    updateConsoleTabs(0);
    return;
  }

  consoleTitle.textContent = `${result.stepName || 'step'} · exit ${result.exitCode}`;

  const { html, errors } = renderLogTable(result, currentLogTab);
  if (!html) {
    outputBox.innerHTML = `<div class="console-empty"><span class="console-empty-icon">○</span><p>No lines in this tab.</p></div>`;
  } else {
    outputBox.innerHTML = html;
  }

  const plain = [result.note, result.stdout, result.stderr].filter(Boolean).join('\n\n');
  lastOutputText = plain;
  copyOutputBtn.classList.toggle('hidden', !plain);
  updateConsoleTabs(errors);
}

function updateConsoleTabs(errorCount) {
  consoleTabs.querySelectorAll('.console-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === currentLogTab);
    btn.classList.toggle('has-errors', btn.dataset.tab === 'errors' && errorCount > 0);
  });
}

function renderRunHero(result, sessionStatus, engine) {
  runHero.className = 'run-hero';
  runStats.innerHTML = '';

  if (!result) {
    if (sessionStatus === 'paused') {
      runHero.classList.add('warn');
      resultIcon.textContent = '⏸';
      resultLabel.textContent = 'Paused';
      resultTitle.textContent = 'Breakpoint hit';
      outputMeta.textContent = 'Container may still be alive — Inspect, then Resume.';
      return;
    }
    if (sessionStatus === 'running') {
      runHero.classList.add('run');
      resultIcon.textContent = '◎';
      resultLabel.textContent = 'Running';
      resultTitle.textContent = 'Step in progress…';
      outputMeta.textContent = 'Waiting for output from the runner.';
      return;
    }
    runHero.classList.add('idle');
    resultIcon.textContent = '—';
    resultLabel.textContent = 'Standby';
    resultTitle.textContent = 'No step run yet';
    outputMeta.textContent = 'Hit Step or Run all — failures surface up top automatically.';
    return;
  }

  const failed = !result.success;
  runHero.classList.add(failed ? 'bad' : 'ok');
  resultIcon.textContent = failed ? '✕' : '✓';
  resultLabel.textContent = failed ? 'Failed' : 'Passed';
  resultTitle.textContent = result.stepName || 'Step';

  outputMeta.textContent = failed
    ? 'Check the digest and stderr tab for details.'
    : 'Step completed without errors.';

  const exitClass = failed || result.exitCode !== 0 ? 'bad-val' : 'good-val';
  runStats.innerHTML = [
    statPill('Exit', result.exitCode, exitClass),
    statPill('Time', `${result.durationMs}ms`),
    statPill('Engine', result.engine || engine || 'shell'),
    result.index != null ? statPill('Step', `#${result.index + 1}`) : '',
    result.simulated ? statPill('Mode', 'simulated') : '',
  ].filter(Boolean).join('');
}

function statPill(label, value, extraClass = '') {
  return `<span class="run-stat ${extraClass}"><strong>${escapeHtml(label)}</strong>${escapeHtml(String(value))}</span>`;
}

function renderSession() {
  if (!session) {
    sessionStatus.textContent = 'No session';
    sessionStatus.className = 'chip status';
    progressBar.style.width = '0%';
    progressLabel.textContent = '0 / 0';
    renderRunHero(null);
    renderConsole(null);
    renderErrorDigest(null);
    return;
  }

  const { status, progress, breakpoints, flatSteps, pointer, history, lastResult, engine } = session;
  sessionStatus.textContent = status;
  sessionStatus.className = `chip status ${status}`;
  engineBadge.textContent = engine === 'act' ? 'act + Docker' : 'shell mode';
  engineBadge.className = `chip engine ${engine || 'shell'}`;
  updateResumeButton();
  progressBar.style.width = `${progress.percent}%`;
  progressLabel.textContent = `${progress.current}/${progress.total}`;

  const bpSet = new Set(breakpoints);
  jobsList.innerHTML = '';

  for (const job of session.workflow.jobs) {
    const jobEl = document.createElement('div');
    jobEl.className = 'job';
    jobEl.innerHTML = `
      <div class="job-head">
        <strong>${escapeHtml(job.name)}</strong>
        · ${escapeHtml(job.runsOn)}
        ${job.needs?.length ? ` · needs ${escapeHtml(job.needs.join(', '))}` : ''}
      </div>
    `;

    for (const step of job.steps) {
      const flat = flatSteps.find((s) => s.id === step.id);
      const globalIndex = flat?.globalIndex ?? -1;
      const isCurrent = globalIndex === pointer;
      const record = history.find((h) => h.stepId === step.id);
      const failed = record && !record.success;
      const passed = record && record.success;

      const stepEl = document.createElement('div');
      stepEl.className = 'step'
        + (isCurrent ? ' current' : '')
        + (passed ? ' done' : '')
        + (failed ? ' failed' : '');

      const statusHtml = failed
        ? '<span class="step-status fail">fail</span>'
        : passed
          ? '<span class="step-status ok">ok</span>'
          : `<span class="step-index">#${globalIndex + 1}</span>`;

      stepEl.innerHTML = `
        <button class="bp-toggle ${bpSet.has(step.id) ? 'active' : ''}" title="Breakpoint" data-step-id="${escapeHtml(step.id)}">●</button>
        <div>
          <div class="step-name">${escapeHtml(step.name)}</div>
          <div class="step-type">${step.type === 'run' ? 'run' : step.type === 'uses' ? `uses ${escapeHtml(step.uses || '')}` : step.type}</div>
        </div>
        ${statusHtml}
      `;

      stepEl.querySelector('.bp-toggle').addEventListener('click', (e) => {
        e.stopPropagation();
        toggleBreakpoint(step.id);
      });
      stepEl.addEventListener('click', () => runFromStep(globalIndex));
      jobEl.appendChild(stepEl);
    }

    jobsList.appendChild(jobEl);
  }

  historyList.innerHTML = history.length
    ? history.map((h, idx) => `
      <li class="history-item ${h.success ? 'ok' : 'fail'}" data-index="${idx}">
        <span class="history-badge">${h.success ? 'PASS' : 'FAIL'}</span>
        <div class="history-body">
          <div class="history-name">#${h.index + 1} ${escapeHtml(h.stepName)}</div>
          <div class="history-detail">exit ${h.exitCode} · ${h.durationMs}ms${h.simulated ? ' · simulated' : ''}</div>
        </div>
      </li>
    `).join('')
    : '<li class="empty" style="padding:12px">No steps run yet.</li>';

  historyList.querySelectorAll('.history-item').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.index);
      const item = history[idx];
      if (item) {
        renderRunHero(item, status, engine);
        renderErrorDigest(item);
        renderConsole(item);
      }
    });
  });

  renderRunHero(lastResult, status, engine);
  renderErrorDigest(lastResult);
  renderConsole(lastResult);

  if (session.containerState) {
    statePanel.open = true;
    stateBox.textContent = JSON.stringify(session.containerState, null, 2);
  }

  if (status === 'paused' && session.actMeta?.sentinelStatus === 'paused') {
    runHero.className = 'run-hero warn';
    resultLabel.textContent = 'Live pause';
    resultTitle.textContent = lastResult?.stepName || 'Breakpoint';
    outputMeta.textContent = 'Container is still running — Inspect state, then Resume.';
  }

  if (status === 'paused') loadAutoExpressions();
}

function renderMatrixPicker(matrix) {
  if (!matrix?.hasMatrix) {
    matrixPanel.classList.add('hidden');
    matrixLegFields.innerHTML = '';
    return;
  }

  matrixPanel.classList.remove('hidden');
  const byJob = {};
  for (const leg of matrix.legs) {
    byJob[leg.jobId] = byJob[leg.jobId] || [];
    byJob[leg.jobId].push(leg);
  }

  matrixLegFields.innerHTML = Object.entries(byJob).map(([jobId, legs]) => `
    <label>
      <span>${escapeHtml(jobId)}</span>
      <select data-job-id="${escapeHtml(jobId)}">
        ${legs.map((leg) => `<option value="${escapeHtml(leg.id)}">${escapeHtml(leg.label)}</option>`).join('')}
      </select>
    </label>
  `).join('');
}

function collectMatrixLegs(matrix) {
  if (!matrix?.hasMatrix) return {};
  const legs = {};
  for (const select of matrixLegFields.querySelectorAll('select[data-job-id]')) {
    const jobId = select.dataset.jobId;
    const leg = matrix.legs.find((l) => l.id === select.value);
    if (leg) legs[jobId] = leg;
  }
  return legs;
}

function renderPreflight(preflight) {
  if (!preflight?.warnings?.length) {
    preflightPanel.classList.add('hidden');
    preflightList.innerHTML = '';
    return;
  }
  preflightPanel.classList.remove('hidden');
  preflightList.innerHTML = preflight.warnings.map((w) => {
    const cls = w.level === 'info' ? 'info' : '';
    return `<li class="${cls}">${escapeHtml(w.message)}</li>`;
  }).join('');
}

async function confirmRemoteActions(remoteActions) {
  const sample = remoteActions.slice(0, 5).map((a) => `  • ${a}`).join('\n');
  const more = remoteActions.length > 5 ? `\n  …and ${remoteActions.length - 5} more` : '';
  return window.confirm(
    `This workflow uses third-party GitHub Actions:\n${sample}${more}\n\n`
    + 'Allow them for this debug session? (runs code inside Docker via act)\n\n'
    + 'Cancel to abort, OK to trust for this session only.',
  );
}

async function startSession(workflow, options = {}) {
  const { _preflight, ...sessionOptions } = options;
  let body = { workflow, ...sessionOptions };
  let data;
  const preflightHint = _preflight || options._preflight;

  try {
    data = await api('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (err) {
    const remoteMatch = err.message?.includes('Third-party actions');
    const remoteActions = preflightHint?.remoteActions;
    if (remoteMatch && remoteActions?.length && !body.trustRemoteActions) {
      const ok = await confirmRemoteActions(remoteActions);
      if (!ok) throw err;
      body = { ...body, trustRemoteActions: true };
      data = await api('/api/sessions', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    } else {
      throw err;
    }
  }

  const { session: created, preflight } = data;
  session = created;
  if (preflight) renderPreflight(preflight);
  matrixPanel.classList.add('hidden');
  setControlsEnabled(true);
  const matrixNote = Object.keys(created.matrixLegs || {}).length
    ? ` · ${Object.values(created.matrixLegs).map((l) => l.label).join('; ')}`
    : '';
  parseHint.textContent = `${workflow.name} — ${created.flatSteps.length} steps${matrixNote}`;
  renderRunHero(null);
  renderConsole(null);
  renderErrorDigest(null);
  renderSession();
}

async function parseWorkflow() {
  const yaml = yamlInput.value.trim();
  if (!yaml) {
    parseHint.textContent = 'Load the demo repo or an example first.';
    return;
  }

  if (pendingWorkflow && pendingMatrix?.hasMatrix) {
    await startSession(pendingWorkflow, {
      ...pendingSessionOptions,
      matrixLegs: collectMatrixLegs(pendingMatrix),
    });
    pendingWorkflow = null;
    pendingMatrix = null;
    return;
  }

  parseBtn.disabled = true;
  parseHint.textContent = 'Parsing…';

  try {
    const { workflow, matrix, preflight } = await api('/api/workflows/parse', {
      method: 'POST',
      body: JSON.stringify({ yaml, filename: 'workflow.yml' }),
    });

    renderPreflight(preflight);

    const body = { workflow, _preflight: preflight };
    if (demoFixture && yaml === demoFixture.source.trim()) {
      body.fixtureId = 'demo-repo';
    }

    pendingWorkflow = workflow;
    pendingMatrix = matrix;
    pendingSessionOptions = body;

    if (matrix?.hasMatrix) {
      renderMatrixPicker(matrix);
      parseHint.textContent = 'Pick a matrix leg, then click Start debugging again.';
      return;
    }

    await startSession(workflow, body);
  } catch (err) {
    parseHint.textContent = err.message;
    showError(err.message);
  } finally {
    parseBtn.disabled = false;
  }
}

function showError(message) {
  runHero.className = 'run-hero bad';
  resultIcon.textContent = '!';
  resultLabel.textContent = 'Error';
  resultTitle.textContent = 'Request failed';
  outputMeta.textContent = message;
  errorDigest.classList.remove('hidden');
  errorDigestList.innerHTML = `<li>${escapeHtml(message)}</li>`;
  outputBox.innerHTML = `<table class="log-table"><tbody><tr class="log-row err"><td class="log-ln">1</td><td class="log-gutter"><i></i></td><td class="log-text">${escapeHtml(message)}</td></tr></tbody></table>`;
}

async function refreshSession() {
  if (!session) return;
  const { session: latest } = await api(`/api/sessions/${session.id}`);
  session = latest;
  renderSession();
}

async function toggleBreakpoint(stepId) {
  if (!session) return;
  const { session: updated } = await api(`/api/sessions/${session.id}/breakpoints`, {
    method: 'POST',
    body: JSON.stringify({ stepId }),
  });
  session = updated;
  renderSession();
}

async function resetSession() {
  if (!session) return;
  const { session: updated } = await api(`/api/sessions/${session.id}/reset`, { method: 'POST' });
  session = updated;
  renderRunHero(null);
  renderConsole(null);
  renderErrorDigest(null);
  renderSession();
}

async function stepOnce() {
  if (!session) return;
  stepBtn.disabled = true;
  try {
    await api(`/api/sessions/${session.id}/step`, {
      method: 'POST',
      body: JSON.stringify({ ignoreBreakpoint: false }),
    });
    await refreshSession();
  } catch (err) {
    showError(err.message);
  } finally {
    stepBtn.disabled = false;
  }
}

async function runToBreakpoint() {
  if (!session) return;
  runBtn.disabled = true;
  try {
    await api(`/api/sessions/${session.id}/run`, { method: 'POST' });
    await refreshSession();
  } catch (err) {
    showError(err.message);
  } finally {
    runBtn.disabled = false;
  }
}

async function runFromStep(index) {
  if (!session || index < 0) return;
  try {
    await api(`/api/sessions/${session.id}/run-from`, {
      method: 'POST',
      body: JSON.stringify({ index }),
    });
    await refreshSession();
  } catch (err) {
    showError(err.message);
  }
}

async function resumeSession() {
  if (!session) return;
  resumeBtn.disabled = true;
  try {
    const result = await api(`/api/sessions/${session.id}/resume`, { method: 'POST' });
    await refreshSession();
    if (result.liveContainer) {
      runHero.className = 'run-hero warn';
      resultIcon.textContent = '▶';
      resultLabel.textContent = 'Resumed';
      resultTitle.textContent = 'Continuing…';
      outputMeta.textContent = 'Container alive — Run all to reach the next breakpoint.';
    }
  } catch (err) {
    showError(err.message);
  } finally {
    updateResumeButton();
  }
}

async function loadAutoExpressions() {
  if (!session) return;
  try {
    const result = await api(`/api/sessions/${session.id}/eval`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (result.evaluations?.length) {
      exprBox.textContent = JSON.stringify(result.evaluations, null, 2);
    }
  } catch { /* optional */ }
}

async function evalExpression() {
  if (!session) return;
  const expression = exprInput.value.trim();
  if (!expression) return;
  evalBtn.disabled = true;
  try {
    const result = await api(`/api/sessions/${session.id}/eval`, {
      method: 'POST',
      body: JSON.stringify({ expression }),
    });
    exprBox.textContent = JSON.stringify(result, null, 2);
  } catch (err) {
    exprBox.textContent = err.message;
  } finally {
    evalBtn.disabled = false;
  }
}

async function inspectState() {
  if (!session) return;
  inspectBtn.disabled = true;
  try {
    const [result] = await Promise.all([
      api(`/api/sessions/${session.id}/state`),
      loadAutoExpressions(),
    ]);
    statePanel.open = true;
    stateBox.textContent = JSON.stringify(result.state, null, 2);
    await refreshSession();
  } catch (err) {
    statePanel.open = true;
    stateBox.textContent = err.message;
  } finally {
    inspectBtn.disabled = false;
  }
}

async function copyOutput() {
  if (!lastOutputText) return;
  try {
    await navigator.clipboard.writeText(lastOutputText);
    copyOutputBtn.textContent = 'Copied';
    setTimeout(() => { copyOutputBtn.textContent = 'Copy'; }, 1500);
  } catch { /* ignore */ }
}

async function loadDemoRepo() {
  const { fixture } = await api('/api/fixtures');
  demoFixture = fixture;
  yamlInput.value = fixture.source;
  parseHint.textContent = `${fixture.name} loaded.`;
}

async function loadExamplesList() {
  const data = await api('/api/examples');
  examples = data.examples;
  exampleSelect.innerHTML = '<option value="">Examples…</option>';
  for (const ex of examples) {
    const opt = document.createElement('option');
    opt.value = ex.filename;
    opt.textContent = ex.label;
    exampleSelect.appendChild(opt);
  }
}

function loadSelectedExample() {
  const filename = exampleSelect.value;
  if (!filename) return;
  const ex = examples.find((e) => e.filename === filename);
  if (!ex) return;
  demoFixture = null;
  yamlInput.value = ex.source;
  parseHint.textContent = `Loaded ${ex.filename}`;
}

function renderEngineHealth() {
  if (!health) return;
  const label = health.engine === 'act' ? 'act + Docker' : 'shell';
  engineBadge.textContent = label;
  engineBadge.className = `chip engine ${health.engine}`;
  engineBadge.title = health.engineReason || '';
  healthHost.textContent = `${health.host} · ${label}`;
}

async function loadBootstrap() {
  const data = await api('/api/bootstrap');
  csrfToken = data.csrfToken || '';
}

async function init() {
  try {
    await loadBootstrap();
    health = await api('/api/health');
    renderEngineHealth();
    await loadExamplesList();
    await loadDemoRepo();
  } catch (err) {
    parseHint.textContent = `Cannot reach server: ${err.message}`;
    showError(err.message);
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

parseBtn.addEventListener('click', parseWorkflow);
loadExampleBtn.addEventListener('click', loadSelectedExample);
loadDemoBtn.addEventListener('click', loadDemoRepo);
resetBtn.addEventListener('click', resetSession);
stepBtn.addEventListener('click', stepOnce);
runBtn.addEventListener('click', runToBreakpoint);
resumeBtn.addEventListener('click', resumeSession);
inspectBtn.addEventListener('click', inspectState);
evalBtn.addEventListener('click', evalExpression);
copyOutputBtn.addEventListener('click', copyOutput);

consoleTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.console-tab');
  if (!btn) return;
  currentLogTab = btn.dataset.tab;
  if (cachedLogResult) renderConsole(cachedLogResult);
});

init();