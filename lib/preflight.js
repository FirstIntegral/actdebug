'use strict';

const os = require('os');
const { collectRemoteActions } = require('./action-trust');

function isLinuxRunner(runsOn) {
  const value = String(runsOn || '').toLowerCase();
  return value.includes('ubuntu')
    || value.includes('linux')
    || value.includes('debian')
    || value.includes('fedora')
    || value.includes('centos')
    || value.includes('container:');
}

function isWindowsRunner(runsOn) {
  const value = String(runsOn || '').toLowerCase();
  return value.includes('windows');
}

function isMacRunner(runsOn) {
  const value = String(runsOn || '').toLowerCase();
  return value.includes('macos') || value.includes('macos-');
}

function analyzeShellCompatibility(workflow, engine) {
  const warnings = [];
  if (engine !== 'shell') return warnings;

  const platform = os.platform();
  for (const job of workflow.jobs || []) {
    const runners = Array.isArray(job.runsOn) ? job.runsOn : [job.runsOn || 'ubuntu-latest'];
    for (const runsOn of runners) {
      if (platform === 'darwin' && isLinuxRunner(runsOn)) {
        warnings.push({
          level: 'warn',
          code: 'SHELL_OS_MISMATCH',
          jobId: job.id,
          runsOn: String(runsOn),
          message: `Shell mode runs on your Mac host, but job "${job.name}" targets ${runsOn}. Linux-only commands (apt-get, etc.) will fail.`,
        });
      }
      if (platform === 'linux' && isMacRunner(runsOn)) {
        warnings.push({
          level: 'warn',
          code: 'SHELL_OS_MISMATCH',
          jobId: job.id,
          runsOn: String(runsOn),
          message: `Shell mode runs on Linux, but job "${job.name}" targets ${runsOn}. macOS-specific tooling may fail.`,
        });
      }
      if (platform === 'win32' && (isLinuxRunner(runsOn) || isMacRunner(runsOn))) {
        warnings.push({
          level: 'warn',
          code: 'SHELL_OS_MISMATCH',
          jobId: job.id,
          runsOn: String(runsOn),
          message: `Shell mode on Windows cannot faithfully run job "${job.name}" (${runsOn}). Use act + Docker instead.`,
        });
      }
    }

    const usesSteps = (job.steps || []).filter((s) => s.type === 'uses' || s.uses);
    if (usesSteps.length) {
      warnings.push({
        level: 'warn',
        code: 'SHELL_USES_LIMITED',
        jobId: job.id,
        message: `Job "${job.name}" has ${usesSteps.length} uses: step(s). Shell mode simulates actions — install Docker for real action execution.`,
      });
    }
  }

  return warnings;
}

function analyzeWorkflowPreflight(workflow, capabilities = {}) {
  const engine = capabilities.engine || 'shell';
  const warnings = [
    ...analyzeShellCompatibility(workflow, engine),
  ];

  const remoteActions = collectRemoteActions(workflow);
  if (remoteActions.length) {
    warnings.push({
      level: 'info',
      code: 'REMOTE_ACTIONS',
      actions: remoteActions,
      message: `${remoteActions.length} third-party action(s) require approval or ACTDEBUG_TRUST_REMOTE_ACTIONS=1.`,
    });
  }

  if (engine === 'shell') {
    warnings.unshift({
      level: 'warn',
      code: 'SHELL_EXPERT_MODE',
      message: 'Shell mode is expert-only: steps run directly on your host without container isolation. Prefer act + Docker when available.',
    });
  }

  return {
    engine,
    engineReason: capabilities.reason || null,
    warnings,
    remoteActions,
  };
}

module.exports = {
  analyzeWorkflowPreflight,
  analyzeShellCompatibility,
};