'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  assertLoopbackHost,
  isLoopbackOrigin,
  newSessionId,
  assertSessionId,
  resolveInsideRoot,
  assertWorkflowLimits,
  MAX_MATRIX_LEGS,
} = require('../lib/security');
const { pickHostEnv } = require('../lib/host-env');
const { listWorkflowMatrixLegs } = require('../lib/matrix');
const { parseWorkflow } = require('../lib/parser');
const { assertTrustedActions } = require('../lib/action-trust');
const { verifyRequestToken, verifyCsrfToken, getBootCsrfToken } = require('../lib/auth');
const { sanitizeErrorMessage } = require('../lib/security');

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    return false;
  }
}

function main() {
  console.log('\nSecurity audit regression tests\n');
  let failed = 0;

  if (!test('assertLoopbackHost rejects 0.0.0.0 by default', () => {
    const prev = process.env.ACTDEBUG_INSECURE_BIND;
    delete process.env.ACTDEBUG_INSECURE_BIND;
    assert.equal(assertLoopbackHost('0.0.0.0'), '127.0.0.1');
    process.env.ACTDEBUG_INSECURE_BIND = prev;
  })) failed += 1;

  if (!test('assertLoopbackHost allows loopback addresses', () => {
    assert.equal(assertLoopbackHost('127.0.0.1'), '127.0.0.1');
    assert.equal(assertLoopbackHost('::1'), '::1');
  })) failed += 1;

  if (!test('isLoopbackOrigin blocks remote origins', () => {
    assert.equal(isLoopbackOrigin('https://evil.example'), false);
    assert.equal(isLoopbackOrigin('http://127.0.0.1:3847'), true);
  })) failed += 1;

  if (!test('newSessionId matches strict session id format', () => {
    const id = newSessionId();
    assertSessionId(id);
  })) failed += 1;

  if (!test('pickHostEnv does not forward arbitrary secrets', () => {
    const prev = process.env.SUPER_SECRET_TOKEN_XYZ;
    process.env.SUPER_SECRET_TOKEN_XYZ = 'leak-me';
    const env = pickHostEnv();
    assert.equal(env.SUPER_SECRET_TOKEN_XYZ, undefined);
    process.env.SUPER_SECRET_TOKEN_XYZ = prev;
  })) failed += 1;

  if (!test('assertWorkflowLimits rejects huge step counts', () => {
    const jobs = [{
      id: 'j',
      name: 'j',
      runsOn: 'ubuntu-latest',
      steps: Array.from({ length: 501 }, (_, i) => ({
        id: `j:${i}`,
        jobId: 'j',
        index: i,
        name: 's',
        type: 'run',
        run: 'true',
      })),
    }];
    assert.throws(() => assertWorkflowLimits({ jobs }), /too many steps/);
  })) failed += 1;

  if (!test('matrix leg explosion is capped', () => {
    const wf = {
      jobs: [{
        id: 'build',
        name: 'build',
        matrix: {
          a: Array.from({ length: 20 }, (_, i) => String(i)),
          b: Array.from({ length: 20 }, (_, i) => String(i)),
        },
        steps: [{ id: 'build:0', jobId: 'build', index: 0, name: 's', type: 'run', run: 'true' }],
      }],
    };
    assert.throws(() => listWorkflowMatrixLegs(wf), new RegExp(`Max ${MAX_MATRIX_LEGS}`));
  })) failed += 1;

  if (!test('third-party actions blocked by default', () => {
    const wf = {
      jobs: [{
        id: 'x',
        name: 'x',
        runsOn: 'ubuntu-latest',
        steps: [{ id: 'x:0', jobId: 'x', index: 0, name: 'bad', type: 'uses', uses: 'evil-corp/pwn-action@v1' }],
      }],
    };
    assert.throws(() => assertTrustedActions(wf), /blocked by default/i);
    assert.doesNotThrow(() => assertTrustedActions({
      jobs: [{
        id: 'x',
        name: 'x',
        runsOn: 'ubuntu-latest',
        steps: [{ id: 'x:0', jobId: 'x', index: 0, name: 'ok', type: 'uses', uses: 'actions/checkout@v4' }],
      }],
    }));
  })) failed += 1;

  if (!test('sanitizeErrorMessage redacts home paths', () => {
    const msg = sanitizeErrorMessage(`/home/alice/secret failed at ${os.homedir()}/proj`);
    assert.ok(!msg.includes('/home/alice/secret'));
    assert.ok(msg.includes('~') || msg.includes('<project>'));
  })) failed += 1;

  if (!test('verifyCsrfToken requires boot token on mutating requests', () => {
    const token = getBootCsrfToken();
    assert.equal(verifyCsrfToken({ get: () => null }), false);
    assert.equal(verifyCsrfToken({ get: (h) => (h === 'x-actdebug-csrf' ? token : null) }), true);
  })) failed += 1;

  if (!test('verifyRequestToken enforces ACTDEBUG_TOKEN when set', () => {
    const prev = process.env.ACTDEBUG_TOKEN;
    process.env.ACTDEBUG_TOKEN = 'test-token-123';
    assert.equal(verifyRequestToken({ get: () => null }), false);
    assert.equal(verifyRequestToken({ get: (h) => (h === 'x-actdebug-token' ? 'test-token-123' : null) }), true);
    process.env.ACTDEBUG_TOKEN = prev;
  })) failed += 1;

  if (!test('symlink escape is blocked', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'actdebug-sec-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'actdebug-out-'));
    const secret = path.join(outside, 'secret.txt');
    fs.writeFileSync(secret, 'classified');
    const link = path.join(root, 'evil');
    fs.symlinkSync(secret, link);
    assert.throws(
      () => resolveInsideRoot(link, [root]),
      /symlink|outside|escape/i
    );
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  })) failed += 1;

  console.log(`\n${failed ? `${failed} failed` : 'All security regression tests passed'}\n`);
  process.exit(failed ? 1 : 0);
}

main();