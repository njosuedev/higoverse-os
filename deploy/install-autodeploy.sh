#!/bin/bash
# One-time setup: the VPS then deploys every push to main by itself.
# Run on the server as root (it works before this file is checked out):
#
#   cd /root/projects/higoverse && git fetch -q origin main && git show origin/main:deploy/install-autodeploy.sh | bash
#
# Undo: systemctl disable --now higoverse-autodeploy.timer
set -euo pipefail
REPO=/root/projects/higoverse
cd "$REPO"
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }

# What runs now was built from the checked-out commit: remember it, so the
# first automatic deploy rebuilds whatever changed since.
[ -s .deployed-commit ] || git rev-parse HEAD > .deployed-commit
rm -f .autodeploy-tried

git checkout -- apps/web/package-lock.json 2>/dev/null || true
git fetch --quiet origin main
git merge --ff-only --quiet origin/main
chmod +x deploy/autodeploy.sh deploy/update.sh

cat > /etc/systemd/system/higoverse-autodeploy.service <<'UNIT'
[Unit]
Description=Higoverse - deploy new commits on main
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash /root/projects/higoverse/deploy/autodeploy.sh
TimeoutStartSec=30min
Nice=5
UNIT

cat > /etc/systemd/system/higoverse-autodeploy.timer <<'UNIT'
[Unit]
Description=Higoverse - check main for new commits every 2 minutes

[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min
Persistent=true

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now higoverse-autodeploy.timer
systemctl start --no-block higoverse-autodeploy.service
echo
echo "Automatic deploys are on: every push to main goes live within a few minutes."
echo "First deploy started now. Follow it:  tail -f /var/log/higoverse-deploy.log"
