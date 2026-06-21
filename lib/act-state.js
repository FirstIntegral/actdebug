const { spawn } = require('child_process');
const path = require('path');

function execDocker(dockerBin, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(dockerBin, args, {
      encoding: 'utf8',
      timeout: options.timeout || 15_000,
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });

    child.on('close', (code) => {
      resolve({
        ok: code === 0,
        code: code ?? 1,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });

    child.on('error', (err) => {
      resolve({ ok: false, code: 1, stdout: '', stderr: err.message });
    });
  });
}

async function listActContainers(dockerBin = 'docker') {
  const result = await execDocker(dockerBin, [
    'ps',
    '--filter', 'label=org.opencontainers.image.source=https://github.com/nektos/act',
    '--format', '{{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Image}}',
  ]);

  if (!result.ok && !result.stdout) {
    const fallback = await execDocker(dockerBin, ['ps', '--format', '{{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Image}}']);
    if (!fallback.ok) return { containers: [], error: fallback.stderr || result.stderr };
    return {
      containers: parsePsTable(fallback.stdout).filter((c) => /act/i.test(c.names) || /catthehacker/i.test(c.image)),
      error: null,
    };
  }

  return { containers: parsePsTable(result.stdout), error: null };
}

function parsePsTable(text) {
  if (!text) return [];
  return text.split('\n').filter(Boolean).map((line) => {
    const [id, names, status, image] = line.split('\t');
    return { id, names, status, image };
  });
}

async function inspectContainer(dockerBin, containerId) {
  if (!containerId) {
    return { ok: false, error: 'No container id' };
  }

  const state = {};

  const envFile = await dockerExec(dockerBin, containerId, ['bash', '-lc', 'cat "$GITHUB_ENV" 2>/dev/null || true']);
  state.githubEnv = parseEnvFile(envFile.stdout);

  const outputFile = await dockerExec(dockerBin, containerId, ['bash', '-lc', 'cat "$GITHUB_OUTPUT" 2>/dev/null || true']);
  state.githubOutput = parseEnvFile(outputFile.stdout);

  const pathFile = await dockerExec(dockerBin, containerId, ['bash', '-lc', 'cat "$GITHUB_PATH" 2>/dev/null || true']);
  state.githubPath = pathFile.stdout.split('\n').filter(Boolean);

  const workspace = await dockerExec(dockerBin, containerId, ['bash', '-lc', 'echo "$GITHUB_WORKSPACE"']);
  state.workspace = workspace.stdout || null;

  const listing = await dockerExec(
    dockerBin,
    containerId,
    ['bash', '-lc', 'if [ -n "$GITHUB_WORKSPACE" ] && [ -d "$GITHUB_WORKSPACE" ]; then ls -la "$GITHUB_WORKSPACE" | head -40; else echo "(workspace unavailable)"; fi']
  );
  state.workspaceListing = listing.stdout;

  const envKeys = await dockerExec(
    dockerBin,
    containerId,
    ['bash', '-lc', 'env | grep -E "^(GITHUB_|RUNNER_|CI=|PATH=)" | sort']
  );
  state.runnerEnv = parseEnvLines(envKeys.stdout);

  return {
    ok: true,
    containerId,
    state,
    inspectedAt: new Date().toISOString(),
  };
}

async function dockerExec(dockerBin, containerId, cmd) {
  return execDocker(dockerBin, ['exec', containerId, ...cmd], { timeout: 12_000 });
}

function parseEnvFile(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) {
      out[line] = '';
      continue;
    }
    const key = line.slice(0, idx);
    let value = line.slice(idx + 1);
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function parseEnvLines(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    out[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return out;
}

async function findLatestActContainer(dockerBin) {
  const { containers, error } = await listActContainers(dockerBin);
  if (error) return { container: null, error };
  if (!containers.length) return { container: null, error: null };
  return { container: containers[0], error: null };
}

function controlDirForSession(session) {
  return path.join(session.actWorkspace, 'control');
}

function writeResumeSignal(session) {
  const fs = require('fs');
  const controlDir = controlDirForSession(session);
  fs.mkdirSync(controlDir, { recursive: true });
  fs.writeFileSync(path.join(controlDir, 'resume'), `${Date.now()}\n`, 'utf8');
  return controlDir;
}

function readPauseMarker(sessionOrControlDir, globalIndex) {
  const fs = require('fs');
  const controlDir = typeof sessionOrControlDir === 'string'
    ? sessionOrControlDir
    : controlDirForSession(sessionOrControlDir);
  const marker = path.join(controlDir, `at_step_${globalIndex}`);
  return fs.existsSync(marker) ? marker : null;
}

module.exports = {
  execDocker,
  listActContainers,
  inspectContainer,
  findLatestActContainer,
  controlDirForSession,
  writeResumeSignal,
  readPauseMarker,
  parseEnvFile,
};