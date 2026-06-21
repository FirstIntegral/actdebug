'use strict';

const vscode = require('vscode');
const { ActDebugClient } = require('./client');

/** @type {vscode.StatusBarItem | null} */
let statusBar = null;

/** @type {string | null} */
let activeSessionId = null;

function getClient() {
  const cfg = vscode.workspace.getConfiguration('actdebug');
  const url = cfg.get('serverUrl', 'http://127.0.0.1:3847');
  const token = cfg.get('apiToken', '');
  return new ActDebugClient(url, token);
}

function updateStatus(text, kind = 'info') {
  if (!statusBar) return;
  statusBar.text = `$(debug-alt) ActDebug: ${text}`;
  statusBar.tooltip = 'ActDebug local CI debugger — click to open web UI';
  statusBar.backgroundColor =
    kind === 'error'
      ? new vscode.ThemeColor('statusBarItem.errorBackground')
      : kind === 'warn'
        ? new vscode.ThemeColor('statusBarItem.warningBackground')
        : undefined;
}

async function ensureServer() {
  const client = getClient();
  const health = await client.health();
  updateStatus(`${health.engine} · v${health.version}`);
  return health;
}

function isWorkflowDocument(doc) {
  if (!doc) return false;
  const p = doc.uri.fsPath.replace(/\\/g, '/');
  return /\.(ya?ml)$/i.test(p) && (p.includes('.github/workflows') || p.includes('/workflows/'));
}

function workspaceFolderFor(doc) {
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  return folder?.uri.fsPath || require('path').dirname(doc.uri.fsPath);
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = 'actdebug.openWebUI';
  statusBar.show();
  updateStatus('checking…');

  ensureServer().catch(() => updateStatus('offline — run npm start', 'warn'));

  context.subscriptions.push(
    statusBar,
    vscode.commands.registerCommand('actdebug.checkServer', async () => {
      try {
        const health = await ensureServer();
        vscode.window.showInformationMessage(
          `ActDebug OK — engine: ${health.engine}, act ${health.act?.version || 'n/a'}`
        );
      } catch (err) {
        updateStatus('offline', 'error');
        vscode.window.showErrorMessage(
          `ActDebug server not reachable. Run: cd actdebug && npm start\n\n${err.message}`
        );
      }
    }),

    vscode.commands.registerCommand('actdebug.openWebUI', async () => {
      const url = vscode.workspace.getConfiguration('actdebug').get('serverUrl', 'http://127.0.0.1:3847');
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }),

    vscode.commands.registerCommand('actdebug.debugWorkflow', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !isWorkflowDocument(editor.document)) {
        const pick = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { Workflows: ['yml', 'yaml'] },
          openLabel: 'Debug workflow',
        });
        if (!pick?.[0]) return;
        const doc = await vscode.workspace.openTextDocument(pick[0]);
        await startSessionFromDocument(doc);
        return;
      }
      await startSessionFromDocument(editor.document);
    }),

    vscode.commands.registerCommand('actdebug.step', () => runSessionOp('step')),
    vscode.commands.registerCommand('actdebug.runUntilPause', () => runSessionOp('run')),
    vscode.commands.registerCommand('actdebug.inspect', () => runSessionOp('inspect')),
    vscode.commands.registerCommand('actdebug.resume', () => runSessionOp('resume'))
  );
}

async function startSessionFromDocument(doc) {
  const client = getClient();
  try {
    await ensureServer();
  } catch (err) {
    vscode.window.showErrorMessage(`ActDebug server offline: ${err.message}`);
    return;
  }

  const source = doc.getText();
  const filename = require('path').basename(doc.uri.fsPath);
  const cwd = workspaceFolderFor(doc);

  try {
    const { workflow } = await client.parseWorkflow(source, filename);
    const { session } = await client.createSession(workflow, cwd, {});
    activeSessionId = session.id;
    updateStatus(`session ${session.id.slice(-6)} · ${session.status}`);

    const autoOpen = vscode.workspace.getConfiguration('actdebug').get('autoOpenWebUI', true);
    if (autoOpen) {
      await vscode.commands.executeCommand('actdebug.openWebUI');
    }

    vscode.window.showInformationMessage(
      `ActDebug session started (${session.engine} engine, ${session.flatSteps?.length || '?'} steps)`
    );
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to start session: ${err.message}`);
  }
}

async function runSessionOp(op) {
  if (!activeSessionId) {
    vscode.window.showWarningMessage('No ActDebug session. Run "ActDebug: Start Debugging Workflow" first.');
    return;
  }

  const client = getClient();
  try {
    let result;
    if (op === 'step') result = await client.step(activeSessionId);
    else if (op === 'run') result = await client.runUntilPause(activeSessionId);
    else if (op === 'inspect') result = await client.inspect(activeSessionId);
    else if (op === 'resume') result = await client.resume(activeSessionId);

    const session = result?.session;
    if (session) {
      updateStatus(`session ${session.id.slice(-6)} · ${session.status}`);
    }

    if (op === 'inspect' && result) {
      const ch = vscode.window.createOutputChannel('ActDebug Inspect');
      ch.clear();
      ch.appendLine(JSON.stringify(result, null, 2));
      ch.show();
    } else if (result?.outcome) {
      const outcome = result.outcome;
      const msg = outcome.paused
        ? `Paused: ${outcome.reason || 'breakpoint'}`
        : outcome.done
          ? `Done — ${outcome.result?.status || 'complete'}`
          : 'Step executed';
      vscode.window.showInformationMessage(msg);
    }
  } catch (err) {
    vscode.window.showErrorMessage(`ActDebug ${op} failed: ${err.message}`);
  }
}

function deactivate() {
  statusBar?.dispose();
}

module.exports = { activate, deactivate };