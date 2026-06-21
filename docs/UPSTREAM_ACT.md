# Proposed upstream contributions to nektos/act

ActDebug works today without act changes (workflow slicing + sentinel injection + `docker exec`). These optional hooks would simplify the integration and reduce brittle workarounds.

**Status:** proposals only — not yet filed as act issues/PRs. Copy sections into GitHub issues when ready.

---

## 1. `--stop-after-step <id>`

**Problem:** ActDebug slices YAML to run only steps `0..N`, rewriting the workflow file each step.

**Proposal:** Native flag to execute the workflow but exit after step *N* (by step id or index) without mutating the user's workflow file.

```bash
act -j build --stop-after-step 3 --keep-container
```

**Benefit:** Fewer transform edge cases (`needs:`, matrices, composite actions).

---

## 2. `--keep-container`

**Problem:** After act exits, ActDebug must race to find/reuse containers; sentinel mode keeps processes alive via injected steps.

**Proposal:** Flag to leave the job container running after the stopped step (or on failure) so external tools can `docker exec` in.

```bash
act -j test --stop-after-step lint --keep-container
# container id printed to stdout or ACT_CONTAINER_ID env
```

**Benefit:** Reliable inspect-at-breakpoint without sentinel hacks.

---

## 3. `--control-socket` or `--pause-file <path>`

**Problem:** Sentinel steps are injected into the user's logical pipeline.

**Proposal:** act watches a control file or Unix socket between steps:

- `pause` → block before next step until file contains `resume`
- Optional callback env: `ACTDEBUG_CONTROL_DIR`

**Benefit:** Cleaner pause semantics; closer to gdb-style debugging.

---

## 4. `--print-container-id`

**Problem:** ActDebug parses `docker ps` to guess the latest act container.

**Proposal:** Emit structured metadata on stderr or a sidecar file:

```json
{"containerId":"abc123","job":"build","step":2}
```

**Benefit:** Stable inspect targeting.

---

## 5. `--matrix-json` input

**Problem:** ActDebug passes `--matrix` args built from UI; matrix cartesian UX lives outside act.

**Proposal:** Document matrix CLI format officially + accept JSON blob for multi-dimension legs.

**Benefit:** Extension and web UI share one contract with act CLI.

---

## What we are **not** asking act to become

- A GUI or web server
- Breakpoint UI
- Expression evaluator at pause points
- YAML editor

act should stay a fast local runner. ActDebug remains the debugger layer.

---

## How to contribute

1. Open a [discussion](https://github.com/nektos/act/discussions) with one proposal per thread.
2. Link back to this doc and ActDebug's architecture: `docs/ARCHITECTURE.md`.
3. If accepted, ActDebug can adopt the flag and delete the corresponding workaround in `lib/act-transform.js` / `lib/act-runner.js`.

---

## Filing checklist

- [ ] `--stop-after-step` discussion/issue
- [ ] `--keep-container` discussion/issue
- [ ] `--control-file` pause/resume discussion/issue
- [ ] Structured container id output discussion/issue
- [ ] Matrix JSON CLI docs PR