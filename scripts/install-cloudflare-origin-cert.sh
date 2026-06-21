#!/usr/bin/env bash
# Install a 15-year Cloudflare Origin Certificate for actdebug.com.
# Requires a Cloudflare API token with: zone actdebug.com + Account "Cloudflare Origin CA: Edit".
# Paths are overridable via env so no host-specific values live in the repo:
#   TLS_DIR    where the origin key/cert/csr are stored   (default: /etc/ssl/cloudflare/actdebug)
#   VHOST_CONF web server vhost config to patch with TLS  (required for the vhost step)
#   CF_CREDS   path to the cloudflare.ini holding dns_cloudflare_api_token  (required)
set -euo pipefail

DIR="${TLS_DIR:-/etc/ssl/cloudflare/actdebug}"
VHOST="${VHOST_CONF:-}"
CREDS="${CF_CREDS:?Set CF_CREDS to the path of the cloudflare.ini holding dns_cloudflare_api_token}"

mkdir -p "$DIR"
chmod 700 "$DIR"

if [[ ! -f "$DIR/origin.key" ]]; then
  openssl ecparam -genkey -name prime256v1 -out "$DIR/origin.key"
  chmod 600 "$DIR/origin.key"
fi

openssl req -new -key "$DIR/origin.key" -out "$DIR/origin.csr" \
  -subj "/CN=actdebug.com" \
  -addext "subjectAltName=DNS:actdebug.com,DNS:*.actdebug.com"

CF_TOKEN=$(grep -E '^dns_cloudflare_api_token' "$CREDS" | cut -d= -f2- | tr -d ' "')

# Token + paths passed via env (not interpolated into the heredoc) to avoid leaking them into process args.
DIR="$DIR" CF_TOKEN="$CF_TOKEN" python3 << 'PY'
import json, pathlib, urllib.request, urllib.error, sys, os
d = os.environ["DIR"]
csr = pathlib.Path(f"{d}/origin.csr").read_text()
token = os.environ["CF_TOKEN"].strip()
payload = {
    "csr": csr,
    "hostnames": ["actdebug.com", "*.actdebug.com"],
    "request_type": "origin-ecc",
    "requested_validity": 5475,
}
req = urllib.request.Request(
    "https://api.cloudflare.com/client/v4/certificates",
    data=json.dumps(payload).encode(),
    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    method="POST",
)
try:
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.load(resp)
except urllib.error.HTTPError as e:
    print(e.read().decode(), file=sys.stderr)
    sys.exit(1)
if not data.get("success"):
    print(json.dumps(data, indent=2), file=sys.stderr)
    sys.exit(1)
cert = data["result"]["certificate"]
pathlib.Path(f"{d}/origin.pem").write_text(cert if cert.endswith("\n") else cert + "\n")
print("issued:", data["result"].get("expires_on"))
PY

if [[ -n "$VHOST" && -f "$VHOST" ]]; then
  cp -a "$VHOST" "${VHOST}.bak-cert-$(date +%Y%m%d)"
  VHOST="$VHOST" TLS_DIR="$DIR" python3 << 'PY'
import re, os
from pathlib import Path
p = Path(os.environ["VHOST"])
d = os.environ["TLS_DIR"]
cf_ssl = f"""vhssl  {{
  keyFile                 {d}/origin.key
  certFile                {d}/origin.pem
  certChain               1
  sslProtocol             24
  enableECDHE             1
  renegProtection         1
  sslSessionCache         1
  enableSpdy              15
  enableStapling           1
  ocspRespMaxAge           86400
}}"""
text = p.read_text()
text = re.sub(r"vhssl\s*\{[^}]*\}", cf_ssl, text, count=1, flags=re.S)
p.write_text(text)
PY
  echo "Patched vhost TLS block in $VHOST — restart the web server to apply."
else
  echo "VHOST_CONF not set or not found — skipping vhost patch. Update the web server TLS config manually."
fi

openssl x509 -in "$DIR/origin.pem" -noout -subject -dates
echo "OK — actdebug.com origin certificate installed under $DIR (15y)."
