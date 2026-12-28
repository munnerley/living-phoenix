#!/bin/sh
# One-time setup of a fresh Ubuntu 24.04 (or Debian 12) VPS. Run as root:  sudo sh setup.sh
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -q && apt-get install -yq ca-certificates curl ufw unattended-upgrades rsync
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh
systemctl enable --now docker
U=${SUDO_USER:-root}; [ "$U" = root ] || usermod -aG docker "$U"
# the tunnel dials out, so only SSH needs to be open
ufw allow OpenSSH >/dev/null && ufw --force enable >/dev/null
[ -f /swapfile ] || { fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; }
dpkg-reconfigure -f noninteractive unattended-upgrades
D=/opt/living-${CITY:-phoenix}; mkdir -p "$D" && chown "$U" "$D"
echo "ready: log out and back in so '$U' can use docker, then run deploy/push.sh from your machine"
