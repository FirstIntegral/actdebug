# awesome-runners submission

Use this when opening a PR to [jonico/awesome-runners](https://github.com/jonico/awesome-runners) to list ActDebug as an act companion tool.

## PR title

```
Add ActDebug — step debugger companion for act
```

## Entry (markdown)

Add under **Tools** or **GitHub Actions local development** (wherever act-adjacent tools live):

```markdown
- [ActDebug](https://github.com/YOUR_ORG/actdebug) — Step-through debugger for GitHub Actions workflows. Built on [nektos/act](https://github.com/nektos/act): breakpoints, pause, container inspect, expression re-eval. Local web UI + VS Code extension. Does not fork act.
```

## PR body template

```markdown
## Tool

**Name:** ActDebug

**URL:** https://github.com/YOUR_ORG/actdebug

**Category:** GitHub Actions / local CI debugging

## Description

ActDebug is a companion to nektos/act — not a fork. It wraps the act binary to provide debugger-style workflows: set breakpoints on CI steps, run one step at a time, inspect container state at pause points, and re-evaluate `${{ }}` expressions locally. Includes a privacy-first web UI (127.0.0.1 only) and a VS Code/Cursor extension.

Requires: Node.js, act (bundled), Docker (recommended).

## Relation to act

- Uses act for all real GHA execution (`uses:`, Docker images, env)
- Proposes optional upstream hooks (see actdebug `docs/UPSTREAM_ACT.md`) but works without act changes today
```

## Also post in act discussions

Short companion announcement for [nektos/act discussions](https://github.com/nektos/act/discussions):

```markdown
**ActDebug** — step debugger companion for act (breakpoints, inspect, resume). Separate project, uses act as the engine. Feedback welcome: [link]
```

Replace `YOUR_ORG` with your GitHub username/org before submitting.