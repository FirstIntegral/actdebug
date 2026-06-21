#!/usr/bin/env node
/**
 * Go/no-go spike: can act pause between steps via sentinel injection?
 * Run: node test/act-spike.js
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { detectCapabilities } = require('../lib/act-detect');
const { injectSentinelSteps, writeWorkflowFile, writeEventFile } = require('../lib/act-transform');
const { writeResumeSignal } = require('../lib/act-state');

const ROOT = path.join(__dirname, '..');
const SPIKE_DIR = path.join(ROOT, '.actdebug-spike');

const workflow = {
  name: 'Spike',
  on: ['push'],
  env: {},
  jobs: [
    {
      id: 'spike',
      name: 'Spike job',
      runsOn: 'ubuntu-latest',
      needs: [],
      env: {},
      steps: [
        { id: 'spike:0', jobId: 'spike', index: 0, name: 'Step A', type: 'run', run: 'echo step-a', shell: 'bash', env: {}, with: {} },
        { id: 'spike:1', jobId: 'spike', index: 1, name: 'Step B', type: 'run', run: 'echo step-b', shell: 'bash', env: {}, with: {} },
      ],
    },
  ],
};

async function main() {
  console.log('\nActDebug act spike\n');

  const caps = detectCapabilities();
  console.log('Capabilities:', JSON.stringify({
    engine: caps.engine,
    reason: caps.reason,
    act: caps.act.version,
    docker: caps.docker.available,
  }, null, 2));

  if (!caps.act.binary) {
    console.log('\nNO-GO: act binary missing. Run: npm run install-deps');
    process.exit(1);
  }

  const doc = injectSentinelSteps(workflow, {
    breakpoints: new Set(['spike:1']),
    flatSteps: [
      { id: 'spike:0', globalIndex: 0 },
      { id: 'spike:1', globalIndex: 1 },
    ],
    controlDir: '/tmp/actdebug-control',
  });

  fs.rmSync(SPIKE_DIR, { recursive: true, force: true });
  const workflowsDir = path.join(SPIKE_DIR, '.github', 'workflows');
  fs.mkdirSync(workflowsDir, { recursive: true });
  const workflowPath = path.join(workflowsDir, 'spike.yml');
  writeWorkflowFile(doc, workflowPath);
  const { eventPath } = writeEventFile(SPIKE_DIR);

  const controlDir = path.join(SPIKE_DIR, 'control');
  fs.mkdirSync(controlDir, { recursive: true });

  console.log('\nWorkflow written:', workflowPath);
  console.log('Sentinel steps injected:', doc.jobs.spike.steps.length, 'total steps');

  if (!caps.canRunAct) {
    console.log('\nPARTIAL: transform OK, Docker unavailable — cannot run live spike.');
    console.log('Install Docker then re-run this script.');
    process.exit(0);
  }

  console.log('\nStarting act with sentinel workflow...');

  const args = [
    'push', '-j', 'spike',
    '-C', SPIKE_DIR,
    '-W', workflowPath,
    '-e', eventPath,
    '-P', 'ubuntu-latest=catthehacker/ubuntu:act-latest',
    '--container-options', `-v ${controlDir}:/tmp/actdebug-control`,
  ];

  const child = spawn(caps.act.binary, args, { cwd: SPIKE_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString(); });

  const markerPath = path.join(controlDir, 'at_step_1');
  const deadline = Date.now() + 180_000;
  let markerSeen = false;

  while (Date.now() < deadline) {
    if (fs.existsSync(markerPath)) {
      markerSeen = true;
      break;
    }
    await sleep(500);
  }

  if (!markerSeen) {
    child.kill('SIGTERM');
    console.log('\nNO-GO: sentinel marker never appeared');
    if (stderr) console.log(stderr.slice(-2000));
    process.exit(1);
  }

  console.log('✓ Sentinel pause marker detected at step 1');
  fs.writeFileSync(path.join(controlDir, 'resume'), 'go\n');

  const exitCode = await new Promise((resolve) => {
    child.on('close', (code) => resolve(code ?? 1));
  });

  if (exitCode === 0) {
    console.log('✓ act completed after resume');
    console.log('\nGO: sentinel pause/resume works with act');
    process.exit(0);
  }

  console.log('\nNO-GO: act exited with code', exitCode);
  if (stderr) console.log(stderr.slice(-2000));
  process.exit(1);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});