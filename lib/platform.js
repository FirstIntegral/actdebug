'use strict';

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');

function commandExists(bin) {
  if (process.platform === 'win32') {
    const out = spawnSync('where', [bin], { stdio: 'ignore', shell: true, windowsHide: true });
    return out.status === 0;
  }
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function canExecuteBinary(binPath) {
  if (!binPath || !fs.existsSync(binPath)) return false;
  try {
    const out = spawnSync(binPath, ['--version'], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    });
    const text = `${out.stdout || ''}${out.stderr || ''}`;
    return out.status === 0 || /act\s+v?\d/i.test(text) || text.toLowerCase().includes('act version');
  } catch {
    return false;
  }
}

function actReleaseAsset() {
  const archMap = {
    x64: 'x86_64',
    arm64: 'arm64',
    ia32: 'i386',
  };
  const actArch = archMap[process.arch];
  if (!actArch) {
    throw new Error(`Unsupported CPU architecture for act: ${process.arch}`);
  }

  if (process.platform === 'darwin') {
    return {
      filename: `act_Darwin_${actArch}.tar.gz`,
      archive: 'tar.gz',
      binaryName: 'act',
    };
  }
  if (process.platform === 'linux') {
    return {
      filename: `act_Linux_${actArch}.tar.gz`,
      archive: 'tar.gz',
      binaryName: 'act',
    };
  }
  if (process.platform === 'win32') {
    return {
      filename: `act_Windows_${actArch}.zip`,
      archive: 'zip',
      binaryName: 'act.exe',
    };
  }

  throw new Error(`Unsupported platform for act installer: ${process.platform}`);
}

function validateActVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) {
    throw new Error(`Invalid ACTDEBUG_ACT_VERSION: ${version}`);
  }
  return version;
}

module.exports = {
  commandExists,
  canExecuteBinary,
  actReleaseAsset,
  validateActVersion,
};