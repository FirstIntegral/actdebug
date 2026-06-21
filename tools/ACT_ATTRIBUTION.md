# nektos/act attribution

ActDebug **uses** [nektos/act](https://github.com/nektos/act) as its workflow execution engine. ActDebug does not modify act; it redistributes the official act release binary (`tools/bin/act`) **unmodified**, under act's MIT license. act's full license text is included verbatim at [`tools/act-LICENSE`](./act-LICENSE), as the MIT license requires.

| Item | Value |
|------|-------|
| Project | https://github.com/nektos/act |
| Author | Casey Lee (@nektos) |
| License | MIT |
| Bundled version | 0.2.89 (see `scripts/install-deps.sh`) |
| Binary path | `tools/bin/act` |

Install or refresh:

```bash
npm run install-deps
```

Override with a system install:

```bash
export ACTDEBUG_ACT_BIN=$(which act)
```

ActDebug adds step-debugging, breakpoints, and a UI **on top of** act — see [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).