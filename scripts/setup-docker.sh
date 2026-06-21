#!/usr/bin/env bash
# One-shot Docker setup for ActDebug act engine.
# Requires sudo (will prompt for your password).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
USER_NAME="${SUDO_USER:-$USER}"

echo "ActDebug Docker setup"
echo "======================"
echo ""

if [[ "$EUID" -ne 0 ]]; then
  echo "Re-running with sudo..."
  exec sudo bash "$0" "$@"
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y docker.io uidmap slirp4netns fuse-overlayfs curl

systemctl enable --now docker
usermod -aG docker "$USER_NAME" 2>/dev/null || true

echo ""
echo "✓ Docker installed and started"
docker version

# Pull act image so first debug session is fast
echo ""
echo "Pulling act runner image (may take a minute)..."
docker pull catthehacker/ubuntu:act-latest || true

echo ""
echo "✓ Setup complete"
echo ""
echo "IMPORTANT: log out and back in (or run: newgrp docker)"
echo "so your user can access Docker without sudo."
echo ""
echo "Then verify:"
echo "  cd $ROOT"
echo "  docker run --rm hello-world"
echo "  npm run spike"
echo "  npm start"