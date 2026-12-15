#!/bin/bash
# Bring the VPS up to date with origin/main, as DEPLOYMENT.md §6 describes,
# in one command. Run on the server as root:
#
#   /root/projects/higoverse/deploy/update.sh          # only what changed
#   /root/projects/higoverse/deploy/update.sh --all    # every service + web
#
# It pulls, installs Python/npm dependencies only where their files changed,
# restarts only the services whose code changed, rebuilds the web app if
# apps/web changed, then checks every /health and the home page.
# Backend schema changes need nothing: each service adds its new columns on
# start (the _MIGRATIONS lists in app/main.py).
set -euo pipefail

REPO=/root/projects/higoverse
ALL=0
[ "${1:-}" = "--all" ] && ALL=1

cd "$REPO"
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }

# npm rewrites this file during install; it would block the pull (§6).
git checkout -- apps/web/package-lock.json 2>/dev/null || true

# What is running is the last commit this script deployed, not what's checked
# out: a `git pull` by hand before running it must not hide the changes.
STAMP="$REPO/.deployed-commit"
OLD=$(cat "$STAMP" 2>/dev/null || git rev-parse HEAD)
git cat-file -e "$OLD^{commit}" 2>/dev/null || { OLD=$(git rev-parse HEAD); ALL=1; }
git fetch --quiet origin main
git merge --ff-only origin/main
NEW=$(git rev-parse HEAD)

if [ "$OLD" = "$NEW" ] && [ $ALL = 0 ]; then
  echo "Already at $(git log -1 --format='%h %s'). Nothing to deploy (use --all to force)."
else
  echo "Deploying $(git log -1 --format='%h %s')"
  [ "$OLD" != "$NEW" ] && git log --oneline "$OLD..$NEW"
fi

changed() {   # changed <path>: true if <path> changed in this pull, or --all
  [ $ALL = 1 ] && return 0
  [ "$OLD" != "$NEW" ] && ! git diff --quiet "$OLD" "$NEW" -- "$1"
}

# ---- backend --------------------------------------------------------------
for dir in backend/*-service; do
  svc=$(basename "$dir")
  changed "$dir" || continue
  if changed "$dir/requirements.txt"; then
    echo "== $svc: installing requirements"
    "$dir/.venv/bin/pip" install --quiet -r "$dir/requirements.txt"
  fi
  echo "== $svc: restarting"
  systemctl restart "higoverse-$svc"
done

# ---- web ------------------------------------------------------------------
if changed apps/web; then
  cd "$REPO/apps/web"
  if changed apps/web/package.json || changed apps/web/package-lock.json || [ ! -d node_modules ]; then
    echo "== web: npm install"
    npm install --no-audit --no-fund
    git -C "$REPO" checkout -- apps/web/package-lock.json 2>/dev/null || true
  fi
  echo "== web: building (a few minutes on this box)"
  NODE_OPTIONS="--max-old-space-size=1536" npm run build
  echo "== web: restarting"
  systemctl restart higoverse-web
  cd "$REPO"
fi

# ---- health ---------------------------------------------------------------
echo "== health (waiting for services to start)"
sleep 5
fail=0
for s in auth products suppliers sales purchases expenses settings shops reports; do
  ok=0
  for _ in 1 2 3 4 5 6; do
    if curl -fsS -m 5 "http://127.0.0.1/svc/$s/health" 2>/dev/null | grep -q '"ok"'; then ok=1; break; fi
    sleep 5
  done
  if [ $ok = 1 ]; then echo "  $s: ok"; else echo "  $s: FAILED"; fail=1; fi
done
code=000
for _ in 1 2 3 4 5 6; do
  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:3000/ || true)
  case "$code" in 2??|3??) break;; esac
  sleep 5
done
if [ "${code#[23]}" != "$code" ]; then echo "  web: ok"; else echo "  web: FAILED ($code)"; fail=1; fi

if [ $fail = 1 ]; then
  echo
  echo "Something is down. Look at: journalctl -u higoverse-<service> -n 50"
  exit 1
fi
echo "$NEW" > "$STAMP"
echo
echo "VPS is ready: $(git log -1 --format='%h %s')"
