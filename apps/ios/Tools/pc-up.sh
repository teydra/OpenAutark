#!/bin/bash
# Installs and builds the parts of apps/desktop and services/remote-relay the Simulator run needs, starts the PC (e2e-pc.mjs) in the
# background and waits until it wrote <out-dir>/pc.json. usage: pc-up.sh <checkout-root> <out-dir>
set -euo pipefail
ROOT=$(cd "$1" && pwd)
mkdir -p "$2"
OUT=$(cd "$2" && pwd)
HERE=$(cd "$(dirname "$0")" && pwd)
stamp() { echo "[$(date +%H:%M:%S)] $*"; }
stamp "node $(node --version)"
stamp "meeting server: npm ci"
( cd "$ROOT/services/remote-relay" && npm ci --no-audit --no-fund --loglevel=error )
stamp "desktop: npm ci (no install scripts: no Electron binary is needed)"
( cd "$ROOT/apps/desktop" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error )
stamp "desktop: build the headless runtime and the phone UI"
( cd "$ROOT/apps/desktop" && node scripts/build.mjs --only cli,ui && ls app | head -20 )
stamp "starting the PC"
nohup node "$HERE/e2e-pc.mjs" "$ROOT" "$OUT" > "$OUT/pc.stdout" 2> "$OUT/pc.stderr" &
echo $! > "$OUT/pc.pid"
for i in $(seq 1 180); do
  [ -f "$OUT/pc.json" ] && break
  # The run log is public (Konrad #403): status markers only, none of the PC's output (it may hold its IDs before they are masked).
  kill -0 "$(cat "$OUT/pc.pid")" 2>/dev/null || { echo "AUTARK-E2E-STATUS pc stopped early (its output stays in $OUT on the runner)"; exit 1; }
  sleep 1
done
[ -f "$OUT/pc.json" ] || { echo "AUTARK-E2E-STATUS pc not up after 3 minutes"; exit 1; }
stamp "the PC is up"
# The run log is public: GitHub hides this PC's My ID and Company ID from here on (e2e-mask.mjs)
if [ -n "${GITHUB_ACTIONS:-}" ]; then node "$HERE/e2e-mask.mjs" "$OUT/pc.json" --github-mask; fi
# The Simulator run proves the app carries its own interface: with AUTARK_POISON_UI=1 every file of the interface the PC could serve is
# replaced by a marker, so a single interface request that reached the PC would break the page the run looks at (the PC reads its
# files on every request).
if [ "${AUTARK_POISON_UI:-0}" = 1 ]; then
  find "$ROOT/apps/desktop/app/ui" -type f | while read -r f; do printf 'POISONED-PC-UI: the PC must not serve the phone interface' > "$f"; done
  stamp "the PC's own interface files are poisoned: $(find "$ROOT/apps/desktop/app/ui" -type f | wc -l | tr -d ' ') files"
fi
echo "AUTARK-E2E-STATUS pc up"
