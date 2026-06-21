#!/usr/bin/env node
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
process.chdir(ROOT);

const { parseWorkflow } = require('../lib/parser');
const {
  getCapabilities,
  createSession,
  runNext,
  runUntilPause,
  resetSession,
  getMatrixInfo,
  evalExpression,
} = require('../lib/engine');
const { sliceWorkflow } = require('../lib/act-transform');
const { evaluateExpression } = require('../lib/expr-eval');
const { analyzeWorkflowPreflight } = require('../lib/preflight');
const { getBootCsrfToken } = require('../lib/auth');
const { expandJobMatrix } = require('../lib/matrix');
const {
  getAllowedRoots,
  resolveInsideRoot,
  assertYamlSize,
  assertSessionId,
  redactEnv,
} = require('../lib/security');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

function request(port, method, urlPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = { ...extraHeaders };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        resolve({ status: res.statusCode, body: data ? JSON.parse(data) : {} });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  console.log('\nActDebug test suite\n');

  test('preflight warns on shell mode with linux runs-on', () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'examples/ci.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const preflight = analyzeWorkflowPreflight(workflow, { engine: 'shell', reason: 'test' });
    assert.ok(preflight.warnings.some((w) => w.code === 'SHELL_EXPERT_MODE'));
  });

  test('parser reads demo workflow', () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'fixtures/demo-repo/.github/workflows/ci.yml'), 'utf8');
    const wf = parseWorkflow(yaml, 'ci.yml');
    assert.equal(wf.jobs.length, 2);
    assert.equal(wf.jobs[0].steps.length, 4);
  });

  test('yaml size limit enforced', () => {
    assert.throws(() => assertYamlSize('x'.repeat(600_000)), /too large/);
  });

  test('path sandbox blocks traversal', () => {
    const roots = getAllowedRoots(ROOT);
    assert.throws(
      () => resolveInsideRoot('/etc/passwd', roots),
      /outside allowed/
    );
    const inside = resolveInsideRoot(path.join(ROOT, 'examples/ci.yml'), roots);
    assert.ok(inside.endsWith('examples/ci.yml'));
  });

  test('env secrets are redacted in API shape', () => {
    const redacted = redactEnv({ NODE_ENV: 'test', API_SECRET: 'abc', GITHUB_TOKEN: 'tok' });
    assert.equal(redacted.NODE_ENV, 'test');
    assert.equal(redacted.API_SECRET, '[redacted]');
    assert.equal(redacted.GITHUB_TOKEN, '[redacted]');
  });

  test('invalid session ids rejected', () => {
    assert.throws(() => assertSessionId('../etc'), /Invalid session/);
    assert.throws(() => assertSessionId('sess_bad'), /Invalid session/);
  });

  test('platform actReleaseAsset matches nektos/act naming', () => {
    const { actReleaseAsset, validateActVersion } = require('../lib/platform');
    validateActVersion('0.2.89');
    assert.throws(() => validateActVersion('not-a-version'), /Invalid ACTDEBUG_ACT_VERSION/);
    const asset = actReleaseAsset();
    assert.match(asset.filename, /^act_(Darwin|Linux|Windows)_/);
    assert.ok(['tar.gz', 'zip'].includes(asset.archive));
  });

  test('resolveActBinary prefers runnable bundled act', () => {
    const { resolveActBinary, BUNDLED_ACT } = require('../lib/act-detect');
    const { canExecuteBinary } = require('../lib/platform');
    if (canExecuteBinary(BUNDLED_ACT)) {
      assert.equal(resolveActBinary(), BUNDLED_ACT);
    } else {
      assert.ok(resolveActBinary() === null || resolveActBinary() === 'act');
    }
  });

  test('engine capabilities detection', () => {
    const caps = getCapabilities(true);
    assert.ok(['shell', 'act'].includes(caps.engine));
    assert.ok(typeof caps.reason === 'string');
    assert.ok(caps.act);
    assert.ok(caps.docker);
  });

  test('matrix legs expand from strategy', () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'examples/matrix.yml'), 'utf8');
    const wf = parseWorkflow(yaml);
    const info = getMatrixInfo(wf);
    assert.equal(info.hasMatrix, true);
    assert.equal(info.legs.length, 4);
    const job = wf.jobs.find((j) => j.id === 'build');
    assert.equal(expandJobMatrix(job).length, 4);
  });

  test('expression evaluator resolves github context', () => {
    const session = {
      cwd: ROOT,
      env: { GITHUB_REF: 'refs/heads/main' },
      workflow: { name: 'test' },
      flatSteps: [],
      pointer: 0,
      history: [],
      containerState: null,
      matrixLegs: { build: { values: { node: '20', flavor: 'stable' } } },
    };
    const value = evaluateExpression('matrix.node', session);
    assert.equal(value, '20');
    const ref = evaluateExpression('github.ref', session);
    assert.equal(ref, 'refs/heads/main');
  });

  test('act-transform slices workflow steps', () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'fixtures/demo-repo/.github/workflows/ci.yml'), 'utf8');
    const wf = parseWorkflow(yaml);
    const doc = sliceWorkflow(wf, 'test', 1);
    assert.equal(doc.jobs.test.steps.length, 2);
    assert.equal(doc.jobs.test.steps[0].name, 'Checkout (simulated)');
  });

  await testAsync('demo-repo workflow runs locally', async () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'fixtures/demo-repo/.github/workflows/ci.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const session = createSession(workflow, {
      cwd: path.join(ROOT, 'fixtures/demo-repo'),
      allowedRoots: getAllowedRoots(ROOT),
    });

    const results = [];
    while (session.pointer < session.flatSteps.length) {
      const out = await runNext(session);
      if (out.result) results.push(out.result);
      if (out.done || out.failed) break;
    }

    assert.equal(session.status, 'completed');
    const ran = results.filter((r) => !r.simulated);
    assert.ok(ran.length >= 3, 'expected multiple real run steps');
    assert.ok(ran.every((r) => r.success), 'all real steps should pass');
  });

  await testAsync('failing workflow stops on error', async () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'examples/failing-step.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const session = createSession(workflow, {
      cwd: ROOT,
      allowedRoots: getAllowedRoots(ROOT),
    });

    await runNext(session);
    const fail = await runNext(session);

    assert.equal(session.status, 'failed');
    assert.equal(fail.failed, true);
    assert.equal(fail.result.exitCode, 1);

    const halted = await runNext(session);
    assert.equal(halted.halted, true);
    assert.equal(session.pointer, 2);
  });

  await testAsync('breakpoint pauses execution', async () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'examples/ci.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const session = createSession(workflow, { cwd: ROOT, allowedRoots: getAllowedRoots(ROOT) });
    session.breakpoints.add(session.flatSteps[2].id);

    await runNext(session);
    await runNext(session);
    const paused = await runNext(session);

    assert.equal(paused.paused, true);
    assert.equal(session.status, 'paused');
  });

  await testAsync('reset clears history', async () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'examples/ci.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const session = createSession(workflow, { cwd: ROOT, allowedRoots: getAllowedRoots(ROOT) });
    await runNext(session);
    resetSession(session);
    assert.equal(session.pointer, 0);
    assert.equal(session.history.length, 0);
  });

  await testAsync('run until pause completes multi-job workflow', async () => {
    const yaml = fs.readFileSync(path.join(ROOT, 'examples/multi-job.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const session = createSession(workflow, { cwd: ROOT, allowedRoots: getAllowedRoots(ROOT) });
    const out = await runUntilPause(session);
    assert.equal(session.status, 'completed');
    assert.ok(out.results.length >= 3);
  });

  await testAsync('HTTP API integration', async () => {
    const { app } = require('../server');
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;

    try {
      const health = await request(port, 'GET', '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.body.mode, 'local-only');
      assert.ok(health.body.engine);
      assert.equal(health.body.version, '0.4.0');

      const bootstrap = await request(port, 'GET', '/api/bootstrap');
      assert.equal(bootstrap.status, 200);
      assert.ok(bootstrap.body.csrfToken);
      const csrf = { 'X-ActDebug-CSRF': bootstrap.body.csrfToken };

      const fixtures = await request(port, 'GET', '/api/fixtures');
      assert.equal(fixtures.status, 200);
      assert.equal(fixtures.body.fixture.id, 'demo-repo');

      const sessionRes = await request(port, 'POST', '/api/sessions', {
        workflow: fixtures.body.fixture.workflow,
        fixtureId: 'demo-repo',
      }, csrf);
      assert.equal(sessionRes.status, 201);
      const sid = sessionRes.body.session.id;

      const stepRes = await request(port, 'POST', `/api/sessions/${sid}/step`, {}, csrf);
      assert.equal(stepRes.status, 200);
      assert.ok(stepRes.body.outcome.result);

      const runRes = await request(port, 'POST', `/api/sessions/${sid}/run`, {}, csrf);
      assert.equal(runRes.status, 200);

      const badPath = await request(port, 'POST', '/api/sessions', {
        workflow: fixtures.body.fixture.workflow,
        cwd: '/etc',
      }, csrf);
      assert.equal(badPath.status, 400);
    } finally {
      server.close();
    }
  });

  await testAsync('act engine session (skipped without Docker)', async () => {
    const caps = getCapabilities(true);
    if (!caps.canRunAct) {
      console.log('    (skipped — Docker not available)');
      return;
    }

    const yaml = fs.readFileSync(path.join(ROOT, 'examples/ci.yml'), 'utf8');
    const workflow = parseWorkflow(yaml);
    const session = createSession(workflow, {
      cwd: ROOT,
      allowedRoots: getAllowedRoots(ROOT),
      engine: 'act',
    });
    assert.equal(session.engine, 'act');
    const out = await runNext(session);
    assert.ok(out.result);
    assert.equal(out.result.engine, 'act');
  });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});