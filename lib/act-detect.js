const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { commandExists, canExecuteBinary } = require('./platform');

const APP_ROOT = path.resolve(__dirname, '..');
const BUNDLED_ACT = path.join(APP_ROOT, 'tools', 'bin', process.platform === 'win32' ? 'act.exe' : 'act');

function resolveActBinary() {
  if (process.env.ACTDEBUG_ACT_BIN) {
    const custom = path.resolve(process.env.ACTDEBUG_ACT_BIN);
    if (canExecuteBinary(custom)) return custom;
  }
  if (canExecuteBinary(BUNDLED_ACT)) return BUNDLED_ACT;
  if (commandExists('act')) return 'act';
  return null;
}

function getActVersion(actBin) {
  try {
    const out = spawnSync(actBin, ['--version'], { encoding: 'utf8', timeout: 5000 });
    const line = (out.stdout || out.stderr || '').trim();
    const match = line.match(/(\d+\.\d+\.\d+)/);
    return match ? match[1] : line || null;
  } catch {
    return null;
  }
}

function checkDocker() {
  const dockerBin = process.env.ACTDEBUG_DOCKER_BIN || 'docker';
  try {
    const out = spawnSync(dockerBin, ['version', '--format', '{{.Server.Version}}'], {
      encoding: 'utf8',
      timeout: 8000,
    });
    if (out.status !== 0) {
      return {
        available: false,
        binary: dockerBin,
        error: (out.stderr || out.stdout || 'docker version failed').trim(),
      };
    }
    return {
      available: true,
      binary: dockerBin,
      version: (out.stdout || '').trim() || 'unknown',
    };
  } catch (err) {
    return {
      available: false,
      binary: dockerBin,
      error: err.message,
    };
  }
}

function detectCapabilities() {
  const actBin = resolveActBinary();
  const docker = checkDocker();
  const actVersion = actBin ? getActVersion(actBin) : null;

  let engine = 'shell';
  let reason = 'Docker is not available — using simple shell mode.';

  if (!actBin) {
    reason = 'act binary not found — using simple shell mode.';
  } else if (!docker.available) {
    reason = `Docker unavailable (${docker.error || 'not installed'}) — using simple shell mode.`;
  } else {
    engine = 'act';
    reason = 'act + Docker ready — workflows run in containers.';
  }

  return {
    engine,
    reason,
    act: {
      available: Boolean(actBin && actVersion),
      binary: actBin,
      version: actVersion,
      bundled: actBin === BUNDLED_ACT,
    },
    docker,
    canRunAct: engine === 'act',
  };
}

module.exports = {
  APP_ROOT,
  BUNDLED_ACT,
  resolveActBinary,
  getActVersion,
  checkDocker,
  detectCapabilities,
};