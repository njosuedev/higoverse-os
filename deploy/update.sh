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
#
# The website is built in a spare folder while the current one keeps running
# (deploy/build-web.sh); if the build or the new version fails, the previous
# one stays or comes back. A deploy never takes higoverse.com down.
#
# The whole script is one { } block, so bash reads it all before running:
# the pull below may replace this very file.
{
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
  # Built beside the running site, then switched to (deploy/build-web.sh):
  # people keep working during the build.
  WEB_BEFORE=$(cat .dist-dir 2>/dev/null || echo .next)
  if bash "$REPO/deploy/build-web.sh"; then
    echo "== web: restarting"
    systemctl restart higoverse-web
    WEB_SWITCHED=1
  else
    echo "== web: BUILD FAILED, the site stays on the version it runs"
    WEB_BUILD_FAILED=1
  fi
  cd "$REPO"
fi

# ---- health ---------------------------------------------------------------
echo "== health (waiting for services to start)"
sleep 5
fail=0
# Straight on each service's port: plain HTTP to 127.0.0.1 through nginx
# answers 404 on this box (certbot's default server, DEPLOYMENT.md §10).
for sp in auth-service:8000 product-service:8001 supplier-service:8002 sale-service:8003 purchase-service:8004 \
          expense-service:8005 settings-service:8006 shop-service:8007 report-service:8008; do
  s=${sp%%:*}; port=${sp##*:}
  ok=0
  for _ in 1 2 3 4 5 6; do
    if curl -fsS -m 5 "http://127.0.0.1:$port/health" 2>/dev/null | grep -q '"ok"'; then ok=1; break; fi
    sleep 5
  done
  if [ $ok = 1 ]; then echo "  $s: ok"; else echo "  $s: FAILED"; fail=1; fi
done
web_ok() {
  code=000
  for _ in 1 2 3 4 5 6; do
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:3000/login || true)
    [ "$code" = 200 ] && return 0
    sleep 5
  done
  return 1
}
if web_ok; then echo "  web: ok"; else
  echo "  web: FAILED ($code)"; fail=1
  if [ "${WEB_SWITCHED:-0}" = 1 ] && [ -s "apps/web/$WEB_BEFORE/BUILD_ID" ]; then
    echo "== web: going back to the version before"
    echo "$WEB_BEFORE" > apps/web/.dist-dir
    systemctl restart higoverse-web
    sleep 3
    if web_ok; then echo "  web: ok (previous version)"; else echo "  web: FAILED ($code)"; fi
  fi
fi

if [ $fail = 1 ]; then
  echo
  echo "Something is down. Look at: journalctl -u higoverse-<service> -n 50"
  exit 1
fi
if [ "${WEB_BUILD_FAILED:-0}" = 1 ]; then
  echo
  echo "Website build failed: the previous version is still online. Nothing else changed on the website."
  exit 1
fi
echo "$NEW" > "$STAMP"
echo
echo "VPS is ready: $(git log -1 --format='%h %s')"
exit 0
}
