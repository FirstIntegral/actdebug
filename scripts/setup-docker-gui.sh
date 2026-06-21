#!/usr/bin/env bash
# Docker setup with GUI password prompt (zenity or pkexec).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

export DISPLAY="${DISPLAY:-:0}"
export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-}"

echo "ActDebug — Docker setup"
echo "A password window should appear. Enter your sudo password there."
echo ""

run_privileged() {
  if command -v pkexec >/dev/null 2>&1; then
    pkexec env SUDO_USER="$USER" DEBIAN_FRONTEND=noninteractive "$@"
  else
    local pass
    pass="$(zenity --password --title="ActDebug — sudo password required")" || exit 1
    echo "$pass" | sudo -S -p '' env DEBIAN_FRONTEND=noninteractive "$@"
  fi
}

run_privileged apt-get update -qq
run_privileged apt-get install -y docker.io uidmap slirp4netns fuse-overlayfs curl

run_privileged systemctl enable --now docker
run_privileged usermod -aG docker "$USER" 2>/dev/null || true

echo ""
echo "✓ Docker installed"

if docker version >/dev/null 2>&1; then
  docker version --format '  Server: {{.Server.Version}}'
else
  echo "  (docker client needs group membership — run: newgrp docker)"
  sg docker -c 'docker version --format "  Server: {{.Server.Version}}"' 2>/dev/null || true
fi

echo ""
echo "Pulling act runner image..."
if docker pull catthehacker/ubuntu:act-latest 2>/dev/null; then
  echo "✓ Image ready"
else
  sg docker -c 'docker pull catthehacker/ubuntu:act-latest' 2>/dev/null && echo "✓ Image ready" || echo "⚠ Pull after: newgrp docker"
fi

echo ""
zenity --info --title="ActDebug" --text="Docker installed.\n\nLog out/in OR run: newgrp docker\n\nThen: cd $ROOT && npm run spike && npm start" 2>/dev/null || true

echo "Done. Verify with: docker run --rm hello-world"