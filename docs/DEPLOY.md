# ActDebug — deployment

Infrastructure **template** — no real hosts, IPs, or secrets in this file.
Concrete production values are kept in private ops notes outside this repo.

**Status:** `https://actdebug.com` is **live** (static landing).

## Domain

| Item | Value |
|------|-------|
| Domain | `actdebug.com` |
| Registrar / DNS | Cloudflare |
| Decision | D009 |

## VPS

| Item | Value |
|------|-------|
| Host | `<VPS_HOST>` |
| IPv4 | `<VPS_IPV4>` |
| IPv6 | `<VPS_IPV6>` |
| SSH user | `<SSH_USER>` |
| SSH port | `<SSH_PORT>` (non-default) |
| Decision | D011 |

```bash
ssh -p <SSH_PORT> <SSH_USER>@<VPS_HOST>
```

## GitHub

| Item | Value |
|------|-------|
| Remote | `git@github.com:FirstIntegral/actdebug.git` |
| Visibility | **public** (open source, MIT) |
| Commits | GPG-signed |
| Decision | D010 |

## Cloudflare SSL — Full (strict) + Origin Certificate

**Mode:** Cloudflare SSL/TLS → **Full (strict)** (validates origin cert).

**15-year origin cert:**

1. ECDSA key + CSR live on the VPS under `<TLS_DIR>` (e.g. `/etc/ssl/cloudflare/actdebug/`).
2. A Cloudflare API token (path supplied via `$CF_CREDS`) must include:
   - Zone **actdebug.com** (at minimum Zone:Read)
   - Account permission **Cloudflare Origin CA — Edit**
3. Run on the VPS:
   ```bash
   CF_CREDS=<path-to-cloudflare.ini> bash scripts/install-cloudflare-origin-cert.sh
   ```

**Manual fallback** (no API token change): Cloudflare → actdebug.com → SSL/TLS → **Origin Server** → Create → paste CSR from VPS → hostnames `actdebug.com`, `*.actdebug.com` → 15 years → save cert under `<TLS_DIR>/origin.pem` → update the `vhssl` block in the vhost config → restart the web server.

## Cloudflare DNS (when serving from VPS)

Add in Cloudflare → **actdebug.com** → DNS:

| Type | Name | Content | Proxy | Notes |
|------|------|---------|-------|-------|
| **A** | `@` | `<VPS_IPV4>` | Proxied (recommended) | Apex → VPS |
| **A** | `www` | `<VPS_IPV4>` | Proxied | Or CNAME `www` → `actdebug.com` |
| **AAAA** | `@` | `<VPS_IPV6>` | Proxied | Optional IPv6 |
| **AAAA** | `www` | `<VPS_IPV6>` | Proxied | Optional |

**Before DNS goes live:** the origin must answer HTTP(S) on 80/443 for Cloudflare to proxy.

## Live site (static landing)

| Item | Value |
|------|-------|
| Docroot | `<DOCROOT>` |
| Vhost | `<VHOST_CONF>` |
| TLS | Cloudflare Origin Certificate — 15y, Full (strict) |
| Origin files | `<TLS_DIR>/origin.{key,pem,csr}` |
| Install script | `scripts/install-cloudflare-origin-cert.sh` (run on VPS as root) |
| Source in repo | `site/landing/` → deploy to docroot |
| Redirects | `www` → apex, HTTP → HTTPS |

```bash
scp -P <SSH_PORT> site/landing/* <SSH_USER>@<VPS_HOST>:<DOCROOT>/
```

## ActDebug app on VPS (later)

The **debugger UI** defaults to loopback (`127.0.0.1:3847`). Public app deploy requires explicit hardening (`ACTDEBUG_TOKEN`, TLS termination, no insecure bind). See `docs/SECURITY.md`. The public site is a landing page only.

## Origin hardening (Cloudflare-only)

actdebug.com is proxied by Cloudflare, which hides the origin IP. The origin firewall (firewalld) accepts inbound 80/443 **only from Cloudflare's published IP ranges**, so a leaked origin IP can't be used to bypass Cloudflare's WAF/rate-limiting/DDoS protection. SSH stays open on its own port.

`scripts/harden-origin-cloudflare.sh` (re)applies this on a firewalld host (RHEL/AlmaLinux/Rocky) — it creates Cloudflare ipsets (`cf4`/`cf6`), restricts 80/443 to them, and keeps your SSH port open:

```bash
SSH_PORT=<your-ssh-port> bash scripts/harden-origin-cloudflare.sh
# review staged rules, then apply + verify:
firewall-cmd --reload
firewall-cmd --list-rich-rules   # 80/443 should be cf4/cf6 only
```

Re-run whenever Cloudflare updates its ranges (<https://www.cloudflare.com/ips>). SSH is key-only (`PasswordAuthentication no`) and `fail2ban` guards the SSH jail.
