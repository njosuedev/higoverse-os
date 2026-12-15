#!/bin/bash
# Deploys main by itself: run every 2 minutes by higoverse-autodeploy.timer
# (installed by deploy/install-autodeploy.sh). When GitHub's main has a
# commit that isn't deployed yet, it pulls it and runs deploy/update.sh.
# A commit is tried once: if it fails, the next push is the next try.
# Log: /var/log/higoverse-deploy.log
#
# One { } block: the pull may replace this file while it runs.
{
set -uo pipefail
REPO=/root/projects/higoverse
LOG=/var/log/higoverse-deploy.log

exec 9>/run/higoverse-deploy.lock
flock -n 9 || exit 0          # a deploy is already running

cd "$REPO" || exit 1
git fetch --quiet origin main || exit 0
target=$(git rev-parse origin/main)
deployed=$(cat .deployed-commit 2>/dev/null || true)
tried=$(cat .autodeploy-tried 2>/dev/null || true)
[ "$target" = "$deployed" ] && exit 0
[ "$target" = "$tried" ] && exit 0
echo "$target" > .autodeploy-tried

{
  echo
  echo "=== $(date -u '+%F %T UTC') deploying $(git log -1 --format='%h %s' "$target")"
  git checkout -- apps/web/package-lock.json 2>/dev/null
  if git merge --ff-only --quiet origin/main && deploy/update.sh; then
    echo "=== done: $(git log -1 --format=%h)"
  else
    echo "=== FAILED (exit $?) — the next push will try again"
  fi
} >> "$LOG" 2>&1
exit 0
}
