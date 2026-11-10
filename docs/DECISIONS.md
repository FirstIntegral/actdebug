# ActDebug — decisions

Architecture and product decisions with **rationale**.

| ID | Date | Decision | Status |
|----|------|----------|--------|
| D002 | 2026-06-21 | Final name: ActDebug | accepted |
| D003 | 2026-06-21 | Companion to nektos/act, not a fork | accepted |
| D004 | 2026-06-21 | Wrap act via subprocess + workflow slicing | accepted |
| D005 | 2026-06-21 | Dual engine: act+Docker primary, shell fallback | accepted |
| D006 | 2026-06-21 | Security defaults: loopback, CSRF, action trust deny | accepted |
| D008 | 2026-06-21 | Third-party review: preflight + CSRF + action approval UI | accepted |
| D009 | 2026-06-21 | Domain actdebug.com on Cloudflare | accepted |
| D010 | 2026-06-21 | Private GitHub repo (FirstIntegral/actdebug) | superseded (D014) |
| D011 | 2026-06-21 | Production VPS (host/IP in private ops notes) | accepted |
| D012 | 2026-06-21 | actdebug.com live — static landing page | accepted |
| D013 | 2026-06-21 | Security gate before push/deploy + cross-platform install-deps | accepted |
| D014 | 2026-06-21 | Open-source the repo (public, MIT); agent tooling kept local | accepted |
| D015 | 2026-09-14 | Cloudflare edge: TLS 1.2 min, Always HTTPS, HSTS 180d, security.txt | accepted |

## D002 — Final name: ActDebug

**Status:** accepted | **Date:** 2026-06-21

**Context:** Project started as PipelinePad, renamed StepAct. User dislikes awkward acronyms (PP, SA).

**Decision:** **ActDebug** — companion debugger for act; "AD" logo acceptable.

**Alternatives considered:** PipelinePad (PP), StepAct (SA), forking act under a new name.

**Consequences:** Separate branding; docs and package name `actdebug`.

## D003 — Companion to nektos/act, not a fork

**Status:** accepted | **Date:** 2026-06-21

**Context:** act already solves GHA local execution; ActDebug adds step-debug UX.

**Decision:** Separate repository; bundle act binary at `tools/bin/act`; propose upstream improvements in `docs/UPSTREAM_ACT.md` instead of maintaining a fork.

**Alternatives considered:** Fork act and embed debugger (high maintenance, splits community).

**Consequences:** Subprocess integration; version pinned act; attribution in `tools/ACT_ATTRIBUTION.md`.

## D004 — Wrap act via subprocess + workflow slicing

**Status:** accepted | **Date:** 2026-06-21

**Context:** Need breakpoints, pause-at-step, re-eval expressions — act runs full workflows by default.

**Decision:** Transform workflow YAML (slice to N steps, inject sentinel pause) then spawn act. Inspect state via `docker exec` at pause.

**Alternatives considered:** Reimplement GHA parser/runner (massive scope); patch act internals (fork burden).

**Consequences:** `lib/act-transform.js`, `lib/act-runner.js`, `lib/act-state.js`; behavior tracks act releases.

## D005 — Dual engine: act+Docker primary, shell fallback

**Status:** accepted | **Date:** 2026-06-21

**Context:** Docker not always available; some users want quick shell runs without containers.

**Decision:** `lib/engine.js` facade — **act** engine default, **shell** via `ACTDEBUG_ENGINE=shell`.

**Alternatives considered:** act-only (blocks no-Docker users); shell-only (loses `uses:` fidelity).

**Consequences:** Two code paths to test; act path is primary for fidelity.

## D006 — Security defaults: loopback, CSRF, action trust deny

**Status:** accepted | **Date:** 2026-06-21

**Context:** Local debugger executes arbitrary workflow steps and third-party actions — high risk if exposed.

**Decision:** Bind `127.0.0.1` by default; CSRF origin guard; host env allowlist for act; symlink-safe paths; third-party `uses:` blocked unless `ACTDEBUG_TRUST_REMOTE_ACTIONS=1`; optional `ACTDEBUG_TOKEN` for non-loopback.

**Alternatives considered:** Open bind for LAN debugging (rejected without auth); trust-all actions (rejected).

**Consequences:** 21 audit findings remediated; `docs/SECURITY.md`; opt-in flags for power users.

## D008 — Third-party review: preflight + CSRF + action approval UI

**Status:** accepted | **Date:** 2026-06-21

**Context:** Independent architecture review validated core design (sentinel injection, act companion model, security posture) and recommended shell-mode OS warnings, CSRF boot tokens, and user approval for third-party actions.

**Decision:** Implement `lib/preflight.js` (shell `runs-on` vs host OS warnings), `GET /api/bootstrap` + `X-ActDebug-CSRF` on mutations, and Web UI confirm dialog before `trustRemoteActions` session override. Decline monetization roadmap items — remain fully open source.

**Alternatives considered:** Block remote actions without UI (too harsh for power users); rely on Origin guard only (insufficient depth).

**Consequences:** Preflight panel in Web UI; extension clients should fetch bootstrap CSRF before POST.

## D009 — Domain actdebug.com on Cloudflare

**Status:** accepted | **Date:** 2026-06-21

**Context:** User registered `actdebug.com` on Cloudflare for future landing/docs and production hosting aligned with ActDebug branding (D002).

**Decision:** Use Cloudflare as DNS registrar/CDN front. Point apex and `www` at the VPS (D011) when ready to serve HTTP(S).

**Alternatives considered:** GitHub Pages only (insufficient for full app deploy); separate docs subdomain only (defer until site exists).

**Consequences:** DNS records documented in `docs/DEPLOY.md`; no secrets in repo.

## D010 — Private GitHub repo (FirstIntegral/actdebug)

**Status:** superseded by D014 | **Date:** 2026-06-21

**Context:** Move local project to GitHub with agent-push workflow; user wants source private while product matures.

**Decision:** `FirstIntegral/actdebug` **private** repo; commits GPG-signed (`95FBA6E0AA245342`, uploaded to GitHub).

**Alternatives considered:** Public OSS from day one (premature before polish); no GitHub (blocks CI/collab).

**Consequences:** Push via SSH (`git@github.com`); verified commits on GitHub when email matches GPG uid.

## D011 — Production VPS

**Status:** accepted | **Date:** 2026-06-21

**Context:** Future deployment target for `actdebug.com`; SSH not on default port 22 (firewalled).

**Decision:** Deploy to a provider VPS over SSH (non-default port, key-based auth). Concrete host/IP/port/user are kept in private ops notes outside the repo, not committed.

**Alternatives considered:** PaaS (Render/Fly) — user already has VPS; default port 22 — blocked by firewall.

**Consequences:** Deploy docs in `docs/DEPLOY.md`; reverse proxy + TLS setup deferred to deploy milestone.

## D012 — actdebug.com live — static landing

**Status:** accepted | **Date:** 2026-06-21

**Context:** DNS pointed at VPS; need public project home while debugger remains local-first.

**Decision:** Serve static landing from `site/landing/` at `https://actdebug.com` via the existing web server. TLS via the provider's certificate. `www` redirects to apex. Debugger app **not** exposed publicly.

**Alternatives considered:** Install Caddy (unnecessary — web server already on 80/443); deploy full ActDebug UI to internet (rejected — security model is local-only).

**Consequences:** Landing source in repo; deploy via `scp` to the web docroot; cert auto-renews.

## D013 — Security gate before push/deploy + cross-platform install-deps

**Status:** accepted | **Date:** 2026-06-21

**Context:** User requires full security audit before any GitHub push or production deploy; install-deps failed on macOS/Windows (wrong act asset names, `which`, Linux-only bundled binary).

**Decision:** Mandatory **security gate**: `npm test` must pass before push/deploy. Replace bash-only installer with `scripts/install-deps.js` (Linux/macOS tar, Windows zip) + `lib/platform.js`. Harden downloads to trusted GitHub hosts only.

**Alternatives considered:** Push without gate (rejected); bash-only fixes for Windows (insufficient).

**Consequences:** `npm run security-gate`; agent blocks push/deploy on test failure; act binary re-downloaded when bundled binary not runnable on host OS.

## D014 — Open-source the repo (public)

**Status:** accepted | **Date:** 2026-06-21

**Context:** Security review complete; AI session transcript and concrete deploy infra scrubbed from files and history; ready for public release and SEO.

**Decision:** Make `FirstIntegral/actdebug` **public** under MIT. Supersedes D010. Local agent/session tooling is kept out of the repo (gitignored); concrete deploy infra (host/IP/SSH/paths) lives only in private ops notes.

**Consequences:** Repo history reset to a clean snapshot; on-page SEO (meta, Open Graph, JSON-LD, `sitemap.xml`, `robots.txt`, OG image) added; GitHub description/homepage/topics set.

## D015 — Cloudflare edge TLS/HSTS/security.txt

**Status:** accepted | **Date:** 2026-09-14

**Context:** Cloudflare Security Insights flagged missing dashboard security.txt, and the hashed Bing verify hostname (`6f805f0fb51b4eca0a000aecdd5bb542`) as unproxied / no TLS / no Always HTTPS.

**Decision:** Zone **Always Use HTTPS**, **min TLS 1.2**, **HSTS** 180 days without includeSubDomains, Cloudflare **security.txt** (`mailto:brwsk@tuta.io`, expires 2027-09-14). Leave the Bing verify CNAME DNS-only.

**Alternatives considered:** Proxy the Bing hostname (breaks `verify.bing.com` DCV). AI Labyrinth. Flexible SSL (worse).

## D016 — Cloudflare mail lockdown and DNSSEC

**Status:** accepted | **Date:** 2026-11-09

**Context:** The vuln-watch site audit found the apex spoofable (no SPF/DMARC; the domain sends no mail) and DNSSEC off.

**Decision:** Zone apex TXT `v=spf1 -all` and `_dmarc` TXT `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s` (the domain sends no mail). **DNSSEC** on (Cloudflare Registrar publishes the DS record). Zone-only; nothing in this repo deploys it.

**Alternatives considered:** A null MX (not needed with SPF -all). DMARC `p=none`.

## D017 — Bump express, js-yaml, and transitive request parsers

**Status:** accepted | **Date:** 2026-11-10

**Context:** vuln-watch matched proxy-addr 2.0.7 (GHSA-jqcg-44mw-7w3h / CVE-2026-90711, critical 9.1), body-parser 1.20.5, qs 6.15.2, and js-yaml 4.2.0 in this lockfile.

**Decision:** Bump direct deps to express ^4.22.3 and js-yaml ^4.3.2, then `npm update` so the lockfile takes proxy-addr 2.0.8, body-parser 1.20.9, and qs 6.16.2. Production and full `npm audit` are clean. osv-scanner found no issues. `npm test` (functional + security-audit) passed.

**Alternatives considered:** npm overrides for the transitives (unnecessary; express 4.22.3 already allows the fixed ranges).
