#!/usr/bin/env node
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const cmd = process.argv[2];

function runNode(script, args = []) {
  const child = spawn(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      ACTDEBUG_HOST: process.env.ACTDEBUG_HOST || process.env.STEPACT_HOST || process.env.PIPELINEPAD_HOST || '127.0.0.1',
    },
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}

if (!cmd || cmd === 'help' || cmd === '--help') {
  console.log(`
ActDebug — local debugger for GitHub Actions via act (privacy-first)

Commands:
  actdebug serve     Start local web UI (127.0.0.1 only)
  actdebug test      Run automated test suite
  actdebug demo      Run demo-repo workflow in terminal
  actdebug spike     Act sentinel go/no-go spike

Everything stays on your machine. No accounts. No cloud.
`);
  process.exit(0);
}

if (cmd === 'serve' || cmd === 'start') {
  runNode('server.js');
} else if (cmd === 'test') {
  runNode('test/run.js');
} else if (cmd === 'demo') {
  runNode('test/demo-cli.js');
} else if (cmd === 'spike') {
  runNode('test/act-spike.js');
} else {
  console.error(`Unknown command: ${cmd}`);
  process.exit(1);
}