#!/usr/bin/env node
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const https = require('https');
const path = require('path');
const { actReleaseAsset, canExecuteBinary, validateActVersion } = require('../lib/platform');

const ROOT = path.resolve(__dirname, '..');
const ACT_DIR = path.join(ROOT, 'tools', 'bin');
const ACT_VERSION = validateActVersion(process.env.ACTDEBUG_ACT_VERSION || '0.2.89');

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
]);

function assertTrustedDownloadUrl(url) {
  const host = new URL(url).hostname;
  if (!TRUSTED_DOWNLOAD_HOSTS.has(host)) {
    throw new Error(`Blocked act download from untrusted host: ${host}`);
  }
}

function download(url, dest, redirectCount = 0) {
  if (redirectCount > 5) {
    return Promise.reject(new Error('Too many redirects while downloading act'));
  }
  assertTrustedDownloadUrl(url);

  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close();
        fs.unlinkSync(dest);
        return resolve(download(res.headers.location, dest, redirectCount + 1));
      }
      if (res.statusCode !== 200) {
        file.close();
        fs.unlinkSync(dest);
        return reject(new Error(`Download failed (${res.statusCode}): ${url}`));
      }
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
    }).on('error', (err) => {
      file.close();
      try { fs.unlinkSync(dest); } catch { /* ignore */ }
      reject(err);
    });
  });
}

function extractArchive(archivePath, asset) {
  const destDir = ACT_DIR;
  if (asset.archive === 'tar.gz') {
    const out = spawnSync('tar', ['-xzf', archivePath, '-C', destDir, asset.binaryName], {
      stdio: 'inherit',
      windowsHide: true,
    });
    if (out.status !== 0) throw new Error('tar extraction failed');
    return;
  }

  if (asset.archive === 'zip') {
    if (process.platform === 'win32') {
      const ps = `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
      const out = spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'inherit', windowsHide: true });
      if (out.status !== 0) throw new Error('Expand-Archive failed');
      return;
    }
    const out = spawnSync('unzip', ['-o', archivePath, '-d', destDir], { stdio: 'inherit' });
    if (out.status !== 0) {
      const tarOut = spawnSync('tar', ['-xf', archivePath, '-C', destDir], { stdio: 'inherit', windowsHide: true });
      if (tarOut.status !== 0) throw new Error('zip extraction failed');
    }
  }
}

async function installAct() {
  const asset = actReleaseAsset();
  const actBin = path.join(ACT_DIR, asset.binaryName);

  if (canExecuteBinary(actBin)) {
    log(`✓ act already installed at ${actBin}`);
    spawnSync(actBin, ['--version'], { stdio: 'inherit', windowsHide: true });
    return;
  }

  fs.mkdirSync(ACT_DIR, { recursive: true });
  const url = `https://github.com/nektos/act/releases/download/v${ACT_VERSION}/${asset.filename}`;
  const archivePath = path.join(ACT_DIR, asset.filename);

  log(`Downloading act v${ACT_VERSION} (${asset.filename})...`);
  await download(url, archivePath);
  extractArchive(archivePath, asset);
  fs.unlinkSync(archivePath);

  if (process.platform !== 'win32') {
    fs.chmodSync(actBin, 0o755);
  }

  if (!canExecuteBinary(actBin)) {
    throw new Error(`act installed but failed to execute: ${actBin}`);
  }

  log('✓ act installed');
  spawnSync(actBin, ['--version'], { stdio: 'inherit', windowsHide: true });
}

function checkDocker() {
  const docker = spawnSync('docker', ['version'], { stdio: 'ignore', windowsHide: true });
  if (docker.status === 0) {
    log('✓ Docker is available');
    spawnSync('docker', ['version', '--format', '  Server: {{.Server.Version}}'], {
      stdio: 'inherit',
      windowsHide: true,
    });
    return true;
  }

  log('⚠ Docker not available');
  if (process.platform === 'darwin') {
    log('  Install Docker Desktop: https://docs.docker.com/desktop/setup/install/mac-install/');
  } else if (process.platform === 'win32') {
    log('  Install Docker Desktop (WSL2 backend recommended): https://docs.docker.com/desktop/setup/install/windows-install/');
  } else {
    log('  Try: sudo systemctl enable --now docker');
    log('  Or: sudo usermod -aG docker "$USER" (then re-login)');
  }
  return false;
}

async function main() {
  log('ActDebug dependency installer');
  log('=================================\n');
  await installAct();
  log('');
  checkDocker();
  log('');
  log('ActDebug runs in shell mode without Docker.');
  log('With Docker + act you get container-accurate debugging.');
  log('');
  log(`Start: cd ${ROOT} && npm start`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});