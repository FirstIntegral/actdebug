#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { parseWorkflow } = require('../lib/parser');
const { getCapabilities, createSession, runNext } = require('../lib/engine');
const { getAllowedRoots } = require('../lib/security');

async function main() {
  const workflowPath = path.join(ROOT, 'fixtures/demo-repo/.github/workflows/ci.yml');
  const cwd = path.join(ROOT, 'fixtures/demo-repo');
  const yaml = fs.readFileSync(workflowPath, 'utf8');
  const workflow = parseWorkflow(yaml, 'ci.yml');
  const session = createSession(workflow, { cwd, allowedRoots: getAllowedRoots(ROOT) });

  const caps = getCapabilities();
  console.log('\nActDebug demo — running dummy repo workflow locally\n');
  console.log(`Engine: ${session.engine} (${caps.reason})`);
  console.log(`Workflow: ${workflow.name}`);
  console.log(`Steps: ${session.flatSteps.length}`);
  console.log(`CWD: ${cwd}\n`);

  let stepNum = 0;
  while (session.pointer < session.flatSteps.length) {
    const out = await runNext(session);
    const r = out.result;
    if (!r) break;
    stepNum += 1;
    const tag = r.simulated ? 'SIM' : r.success ? ' OK' : 'FAIL';
    console.log(`${String(stepNum).padStart(2)} [${tag}] ${r.stepName}`);
    if (r.note) console.log(`         ${r.note}`);
    if (r.stdout.trim()) {
      for (const line of r.stdout.trim().split('\n').slice(0, 6)) {
        console.log(`         > ${line}`);
      }
    }
    if (!r.success) break;
    if (out.done) break;
  }

  console.log(`\nFinished: ${session.status}\n`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});