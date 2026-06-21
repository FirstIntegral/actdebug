'use strict';

/**
 * Default-deny for third-party GitHub Actions (supply-chain hardening).
 * Official actions/* and local/docker references are allowed without opt-in.
 */

const TRUSTED_USES_PREFIXES = [
  'actions/',
  'docker://',
  './',
  '../',
  '.\\',
  '..\\',
];

function isTrustedUses(uses) {
  const value = String(uses || '').trim();
  if (!value) return true;
  if (TRUSTED_USES_PREFIXES.some((prefix) => value.startsWith(prefix))) return true;
  // Local path (no owner/repo@ref shape)
  if (!value.includes('/') || value.startsWith('/')) return true;
  return false;
}

function collectRemoteActions(workflow) {
  const remote = [];
  for (const job of workflow.jobs || []) {
    for (const step of job.steps || []) {
      if (step.type === 'uses' && step.uses && !isTrustedUses(step.uses)) {
        remote.push(step.uses);
      }
    }
  }
  return remote;
}

function assertTrustedActions(workflow, options = {}) {
  if (process.env.ACTDEBUG_TRUST_REMOTE_ACTIONS === '1') return;
  if (options.trustRemoteActions) return;

  const remote = collectRemoteActions(workflow);
  if (!remote.length) return;

  const sample = remote.slice(0, 3).join(', ');
  const more = remote.length > 3 ? ` (+${remote.length - 3} more)` : '';
  throw new Error(
    `Third-party actions are blocked by default (${sample}${more}). `
    + 'Set ACTDEBUG_TRUST_REMOTE_ACTIONS=1 or pass trustRemoteActions: true when creating a session.'
  );
}

module.exports = {
  isTrustedUses,
  collectRemoteActions,
  assertTrustedActions,
};