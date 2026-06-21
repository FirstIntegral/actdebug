# ActDebug architecture

ActDebug is a **companion debugger** for [nektos/act](https://github.com/nektos/act). It is a separate project — we do **not** fork or embed act's source.

## Layered design

```
┌─────────────────────────────────────────────────────────┐
│  Clients                                                │
│  • Web UI (public/)                                     │
│  • VS Code / Cursor extension (extensions/vscode/)      │
│  • CLI (bin/actdebug.js)                                │
└───────────────────────────┬─────────────────────────────┘
                            │ HTTP localhost:3847
┌───────────────────────────▼─────────────────────────────┐
│  ActDebug server (server.js)                            │
│  • Session + breakpoint state                           │
│  • YAML parse, matrix legs, expression eval             │
│  • Privacy sandbox, rate limits                         │
└───────────────────────────┬─────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────┐
│  Engine facade (lib/engine.js)                          │
│  • act engine (lib/act-runner.js) — primary             │
│  • shell engine (lib/shell-runner.js) — fallback        │
└───────────────────────────┬─────────────────────────────┘
                            │
         ┌──────────────────┴──────────────────┐
         ▼                                     ▼
┌─────────────────────┐              ┌─────────────────────┐
│  Workflow transform │              │  Shell execution    │
│  (lib/act-transform)│              │  (no Docker)        │
│  • slice to N steps │              └─────────────────────┘
│  • sentinel inject  │
└──────────┬──────────┘
           │ spawn subprocess
┌──────────▼──────────┐
│  nektos/act binary  │  bundled at tools/bin/act (v0.2.89)
│  (Go, upstream)     │  or system `act` / ACTDEBUG_ACT_BIN
└──────────┬──────────┘
           │ Docker API
┌──────────▼──────────┐
│  Containers         │  inspect via docker exec (lib/act-state)
└─────────────────────┘
```

## What act does vs what ActDebug adds

| Concern | act | ActDebug |
|---------|-----|----------|
| Parse `.github/workflows/*.yml` | ✅ | uses act after transform |
| Run jobs in Docker | ✅ | delegates to act |
| `uses:` actions | ✅ | delegates to act |
| Run full workflow in one shot | ✅ default | optional ("Run all") |
| Breakpoints | ❌ | ✅ |
| Step one step at a time | ❌ | ✅ workflow slicing |
| Pause + keep container alive | ❌ | ✅ sentinel + control dir |
| Inspect env/workspace at pause | ❌ | ✅ `docker exec` |
| Re-eval `${{ }}` at breakpoint | ❌ | ✅ lib/expr-eval |
| Matrix leg picker | ❌ | ✅ |
| Web UI | ❌ | ✅ |

## Step-through without forking act

act runs workflows to completion. ActDebug implements debugging **around** that:

1. **Slice** — `lib/act-transform.js` builds a temporary workflow containing only steps `0..N`.
2. **Sentinel** — optional injected steps write a pause marker and block until a resume signal file appears.
3. **Spawn** — `lib/act-runner.js` runs `act` as a child process with `-W` pointed at the temp workspace.
4. **Inspect** — `lib/act-state.js` finds the running container and runs `docker exec` for env/files.
5. **Resume** — writes the resume signal; sentinel step unblocks; user steps again or runs until next breakpoint.

This avoids maintaining a Go fork and tracks upstream act releases by swapping the bundled binary.

## Dependencies

| Dependency | Role | Required |
|------------|------|----------|
| Node.js 18+ | server + UI | yes |
| nektos/act | GHA execution | yes for full fidelity |
| Docker | act containers | recommended |
| bash | shell fallback | yes without Docker |

## Version pinning

- Bundled act: `tools/bin/act` — see `scripts/install-deps.sh` (`ACTDEBUG_ACT_VERSION`, default `0.2.89`).
- Override: `ACTDEBUG_ACT_BIN=/path/to/act`.

## Privacy boundary

- Server binds `127.0.0.1` only (`ACTDEBUG_HOST`).
- File reads sandboxed to project roots (`lib/security.js`).
- Sessions in-memory; no telemetry.

## Related tools

- **[act](https://github.com/nektos/act)** — run GHA locally (engine).
- **[GitHub Local Actions](https://sanjulaganepola.github.io/github-local-actions-docs/)** — VS Code UI for running act (batch, not step-debug).
- **ActDebug** — step debugger on top of act.