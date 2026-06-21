# Changelog

## 0.4.0 — 2026-06-21

First public release (MIT).

### Features
- Local step-debugger for GitHub Actions: breakpoints, step-through execution, container inspect at a pause, matrix-leg selection, and `${{ }}` expression re-evaluation.
- Companion to [nektos/act](https://github.com/nektos/act) — wraps the official act release binary (attribution in `tools/act-LICENSE`), does not fork it.
- Dual engine: act + Docker when available, shell fallback otherwise.
- VS Code extension client (`extensions/vscode`).

### Security
- Loopback-only bind by default (refuses non-loopback without an explicit token).
- CSRF token + origin/referer checks on mutating API requests; optional `ACTDEBUG_TOKEN`.
- Path sandbox (realpath, symlink-escape blocked), workflow/YAML limits, env redaction, rate limiting, CSP + hardening headers.
- `npm test` runs unit + security-audit regression suites.
- Deployment: Cloudflare Full (strict) + 15-year origin certificate; `scripts/harden-origin-cloudflare.sh` restricts the origin to Cloudflare IP ranges only.

### Site / SEO
- `actdebug.com` static landing with meta description, Open Graph + Twitter cards, JSON-LD (`SoftwareApplication`), `sitemap.xml`, `robots.txt`, and an OG image.
