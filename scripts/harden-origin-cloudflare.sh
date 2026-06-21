#!/usr/bin/env bash
# Restrict the origin so web traffic (80/443) is accepted ONLY from Cloudflare.
# Target: a firewalld host (RHEL / AlmaLinux / Rocky) — the actdebug.com origin stack.
#
# Cloudflare proxies actdebug.com and hides the origin IP. This locks 80/443 to
# Cloudflare's published ranges via firewalld ipsets + rich rules, so a leaked
# origin IP cannot be used to bypass Cloudflare. SSH ($SSH_PORT) stays open.
#
# Idempotent: safe to re-run (e.g. when Cloudflare updates its ranges).
# Run on the origin as root. Does NOT auto-reload — review staged rules first.
set -euo pipefail

SSH_PORT="${SSH_PORT:?Set SSH_PORT to your SSH port so the firewall keeps you connected (e.g. SSH_PORT=22)}"
ZONE="${FW_ZONE:-public}"

command -v firewall-cmd >/dev/null 2>&1 || { echo "firewalld not found. This script targets firewalld (RHEL/Alma/Rocky)."; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl required"; exit 1; }

echo "Fetching Cloudflare IP ranges..."
CF4="$(curl -fsSL https://www.cloudflare.com/ips-v4)"
CF6="$(curl -fsSL https://www.cloudflare.com/ips-v6 || true)"
[ -n "$CF4" ] || { echo "Failed to fetch Cloudflare IPv4 ranges; aborting."; exit 1; }

add_rule() { firewall-cmd --permanent --zone="$ZONE" --add-rich-rule="$1" >/dev/null 2>&1 || true; }

# 1) Keep SSH reachable (before anything else).
firewall-cmd --permanent --zone="$ZONE" --add-port="${SSH_PORT}/tcp" >/dev/null 2>&1 || true

# 2) Cloudflare ipsets — create if missing, then refresh entries.
firewall-cmd --permanent --get-ipsets | grep -qw cf4 || firewall-cmd --permanent --new-ipset=cf4 --type=hash:net --option=family=inet
firewall-cmd --permanent --get-ipsets | grep -qw cf6 || firewall-cmd --permanent --new-ipset=cf6 --type=hash:net --option=family=inet6
for e in $(firewall-cmd --permanent --ipset=cf4 --get-entries); do firewall-cmd --permanent --ipset=cf4 --remove-entry="$e" >/dev/null; done
for e in $(firewall-cmd --permanent --ipset=cf6 --get-entries); do firewall-cmd --permanent --ipset=cf6 --remove-entry="$e" >/dev/null; done
for ip in $CF4; do firewall-cmd --permanent --ipset=cf4 --add-entry="$ip" >/dev/null; done
for ip in $CF6; do firewall-cmd --permanent --ipset=cf6 --add-entry="$ip" >/dev/null; done

# 3) Allow 80/443 (TCP + UDP/QUIC) ONLY from Cloudflare.
for proto in tcp udp; do
  for port in 80 443; do
    add_rule "rule family=ipv4 source ipset=cf4 port port=$port protocol=$proto accept"
    add_rule "rule family=ipv6 source ipset=cf6 port port=$port protocol=$proto accept"
  done
done

# 4) Ensure 80/443 are not also opened to the world via the http/https services.
firewall-cmd --permanent --zone="$ZONE" --remove-service=http  >/dev/null 2>&1 || true
firewall-cmd --permanent --zone="$ZONE" --remove-service=https >/dev/null 2>&1 || true

echo
echo "Permanent rules staged in zone '$ZONE'. Apply with:"
echo "    firewall-cmd --reload"
echo "Then verify (80/443 should be cf4/cf6 only):"
echo "    firewall-cmd --list-rich-rules"
