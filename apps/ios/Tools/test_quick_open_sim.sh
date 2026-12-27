#!/bin/bash
# The Lock Screen check with replies from a stand-in, including a late write by a process that simctl is about to replace.
set -euo pipefail
cd "$(dirname "$0")"
bash -n quick-open-sim.sh
source ./quick-open-sim.sh
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
UDID=test BUNDLE=test
ordinary() { :; }
stuck() { :; }
sleep() { SECONDS=$((SECONDS + 1)); }

xcrun() {
  [ "$2" = launch ] || return 0
  local path="$9"
  echo "test: $$"
  if [ -n "$late" ]; then
    echo stale > "$late"
    echo stale > "$late.live"
    # If the script reuses a path, leave the old reply there.
    if [ "$path" = "$late" ]; then return 0; fi
  fi
  late="$path"
  if [ "$retry" = yes ]; then retry=no; return 1; fi
  echo '{"away":true}' > "$path"
  case "$path" in
    */behind.json.*) echo "$sample" > "$path.live" ;;
    */next.json.*) echo "1 1 0.0 9999.0 $next " > "$path.live" ;;
    */control.json.*) echo "1 1 0.0 9999.0 $count " > "$path.live" ;;
    *) return 1 ;;
  esac
}

late="" retry=yes
check() {
  local sample="$2" next="$3" count="$4" status=0
  behind > "$OUT/result" 2>&1 || status=$?
  if [ "$status" != "$5" ]; then
    cat "$OUT/result"
    echo "error: $1 returned $status instead of $5"
    exit 1
  fi
  echo "Lock Screen check: $1 returned $status as expected"
}

check gone       "1 0 25.5 8.1 0"    0 1 0
check early      "1 0 10.0 7.9 0"    0 1 1
check stayed     "1 1 34.9 0.0 0"    1 1 1
check after-gap  "1 1 30.6 4.4 0"    1 1 1
check suspended  "1 1 9.7 19.9 0"    1 1 2
check silent     "1 1 2.9 9999.0 0"  1 1 2
check no-limit   "1 0 24.0 9999.0 0" 0 1 1
check disagrees  "1 0 25.5 8.1 0"    1 1 1
check no-control "1 0 25.5 8.1 0"    0 0 1
check gone-again "1 0 26.0 6.8 0"    0 1 0
