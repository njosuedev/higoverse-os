#!/bin/bash
# Builds the website without touching the version people are using.
# deploy/update.sh runs it, then restarts higoverse-web.
#
# `next build` empties its folder first. Building into the folder the live
# site runs from made every page fail until the build was over (2026-12-19).
# So there are two folders, .next and .next-b: the site runs from the one
# named in .dist-dir (next.config.ts reads it), the build goes into the
# other, and .dist-dir changes only once that build is complete.
{
set -euo pipefail
cd "$(dirname "$0")/../apps/web"

live=$(cat .dist-dir 2>/dev/null || echo .next)
case "$live" in .next) next=.next-b;; .next-b) next=.next;; *) echo "Bad .dist-dir: $live"; exit 1;; esac
mkdir -p .next          # the service's ExecStartPre expects it
# Types of the other build: only the type check reads them, and they may
# name pages that no longer exist.
rm -rf .next/types .next-b/types

echo "== web: building into $next (the site stays up on $live)"
HGV_DIST_DIR=$next NODE_OPTIONS="--max-old-space-size=1536" npm run build
[ -s "$next/BUILD_ID" ] && [ -d "$next/static" ] || { echo "The build is incomplete."; exit 1; }
rm -rf "$next/types"

# Tabs opened before this deploy still ask for their own version's files
# (named by content, so they never clash). Keep them for 7 days after the
# version was replaced: its own files get today's date, older ones keep theirs.
(cd "$next/static" && find . -type f) > "$next/own-static.list"
if [ -d "$live/static" ]; then
  if [ -f "$live/own-static.list" ]; then cp "$live/own-static.list" "$next/prev-static.list"
  else (cd "$live/static" && find . -type f) > "$next/prev-static.list"; fi
  to="$PWD/$next/static"
  cd "$live/static"
  while IFS= read -r f; do
    [ -e "$to/$f" ] || [ ! -f "$f" ] || { mkdir -p "$to/$(dirname "$f")" && cp "$f" "$to/$f"; }
  done < "$to/../prev-static.list"
  find . -type f -mtime -7 | while IFS= read -r f; do
    [ -e "$to/$f" ] || { mkdir -p "$to/$(dirname "$f")" && cp -p "$f" "$to/$f"; }
  done
  cd ../..
  rm -f "$next/prev-static.list"
fi
# The site runs as its own user (set on the server only).
if id higoverse >/dev/null 2>&1; then chown -R higoverse:higoverse "$next"; fi

echo "$next" > .dist-dir.new
chmod 644 .dist-dir.new
mv .dist-dir.new .dist-dir
echo "== web: $next is ready"
exit 0
}
