# ActDebug — VS Code / Cursor extension

Companion extension for the ActDebug server (engine: [nektos/act](https://github.com/nektos/act)). Uses **nektos/act** under the hood via the local ActDebug API — does not bundle or fork act.

## Prerequisites

1. ActDebug server running locally:

   ```bash
   cd /path/to/actdebug
   npm install
   npm run install-deps
   npm start
   ```

2. Docker + act (recommended) for full workflow fidelity.

## Install (development)

1. Open this folder in VS Code/Cursor: `extensions/vscode`
2. Press **F5** to launch Extension Development Host
3. In the new window, run command palette → **ActDebug: Check Server**

Or install from VSIX after packaging:

```bash
cd extensions/vscode
npx @vscode/vsce package
# Install the generated .vsix via Extensions → Install from VSIX
```

## Commands

| Command | Action |
|---------|--------|
| ActDebug: Check Server | Ping `/api/health` |
| ActDebug: Open Web UI | Browser → `http://127.0.0.1:3847` |
| ActDebug: Start Debugging Workflow | Parse active `.github/workflows/*.yml`, create session |
| ActDebug: Step | Run one step |
| ActDebug: Run Until Pause | Run to next breakpoint/failure |
| ActDebug: Inspect State | Dump container state to output channel |
| ActDebug: Resume | Resume from sentinel pause |

## Settings

| Key | Default | Description |
|-----|---------|-------------|
| `actdebug.serverUrl` | `http://127.0.0.1:3847` | Must be localhost |
| `actdebug.autoOpenWebUI` | `true` | Open browser on new session |

## Privacy

The extension only talks to **localhost**. It refuses non-local server URLs.

## Roadmap

- Breakpoint gutter icons in workflow YAML
- Debug sidebar (jobs/steps tree synced with server)
- Matrix leg picker in extension
- Publish to Open VSX / Marketplace