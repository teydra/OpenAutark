#!/bin/bash
# Runs E2E/QuickOpenUITests.swift on one simulator with an app that is already built, and prints what each entry brought up. Then, without XCTest,
# checks that "<agent> is using this phone" leaves the Lock Screen before iOS suspends Autark behind another app (Core/BehindWatch).
# Usage: quick-open-sim.sh <simulator udid> <derived data folder> [folder for the pictures]   (.github/workflows/ios-quick-open.yml)
set -euo pipefail
UDID="$1"
DD="$2"
KEEP="${3:-}"
cd "$(dirname "$0")/.."
OUT="$(mktemp -d)"
BUNDLE=com.teydralab.autark

# Starts Autark with one entry, as the UI test does; a third argument keeps what an earlier start left on the Lock Screen. Waits for its answer,
# and takes a picture when none comes.
start() {
  local round
  for round in 1 2; do # a start can time out on these Macs
    if xcrun simctl launch --terminate-running-process "$UDID" "$BUNDLE" -AutarkQuickOpen "$1" -AutarkQuickOpenReply "$2" \
      -AppleLanguages "(en)" -AppleLocale en_US ${3:+-AutarkQuickOpenKeep 1} > /dev/null; then break; fi
    if [ "$round" = 2 ]; then return 1; fi
    sleep 5
  done
  for _ in $(seq 60); do
    if [ -s "$2.live" ]; then return 0; fi
    sleep 1
  done
  xcrun simctl io "$UDID" screenshot "$2.png" > /dev/null 2>&1 || true
  return 1
}

# The PC is gone after the open (no `done`). QuickOpener.follow writes five numbers twice a second until no activity runs or iOS suspends Autark:
# activities at the answer, activities now, seconds since, background seconds left while one ran, activities an earlier start had left (then
# their states). Whether the activity really went is what the next start of the app finds: the last line of the first one can be from just
# before. A third start is the control: the second one's activity runs on, so this one has to find it.
behind() {
  xcrun simctl privacy "$UDID" grant location com.apple.Maps || true # its question would lie over the next start
  xcrun simctl terminate "$UDID" com.apple.Maps 2>/dev/null || true
  xcrun simctl install "$UDID" "$DD/Build/Products/Debug-iphonesimulator/Autark.app" || return 1
  start app:com.apple.Maps "$OUT/behind.json" || { echo "error: no answer to the open of Maps"; return 1; }
  cat "$OUT/behind.json"; echo
  grep -q '"away":true' "$OUT/behind.json" || { echo "error: Maps did not open"; return 1; }
  sleep 45 # iOS gives about 30
  local before now seconds left rest found states control
  read -r before now seconds left rest < "$OUT/behind.json.live" || true
  echo "BEHIND the last line of the start behind Maps: before=$before now=$now seconds=$seconds left=$left"
  xcrun simctl io "$UDID" screenshot "$OUT/behind-maps.png" > /dev/null 2>&1 || true
  xcrun simctl terminate "$UDID" com.apple.Maps 2>/dev/null || true
  start app:net.whatsapp.WhatsApp "$OUT/next.json" keep || { echo "error: no answer from the next start"; return 1; }
  read -r _ _ _ _ found states < "$OUT/next.json.live" || true
  echo "BEHIND the next start found $found on the Lock Screen ${states:-}"
  start app:net.whatsapp.WhatsApp "$OUT/control.json" keep || { echo "error: no answer from the control start"; return 1; }
  read -r _ _ _ _ control states < "$OUT/control.json.live" || true
  echo "BEHIND the control start found $control on the Lock Screen ${states:-}"
  if [ "${control:-0}" -lt 1 ]; then echo "error: the control found none though one ran, so this check says nothing"; return 1; fi
  local bad=0
  if [ "$before" != 1 ]; then echo "error: $before activities ran when Maps opened, not 1"; bad=1; fi
  if awk "BEGIN { exit !($left > 9000) }"; then echo "error: iOS set no limit for Autark behind Maps, so this check says nothing"; return 1; fi
  if [ "$found" != 0 ]; then echo "error: the activity was still on the Lock Screen after iOS had suspended Autark"; bad=1; fi
  if ! awk "BEGIN { exit !($seconds >= 15) }"; then echo "error: it was over after $seconds s; the PC's done comes 15 s after the last step"; bad=1; fi
  if ! awk "BEGIN { exit !($left > 5) }"; then echo "::warning::only $left s were left when the activity went"; fi
  return "$bad"
}

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
rc=0
# A case that failed runs once more: these simulators sometimes take half a minute to start an app. Both rounds are in the log.
TEST_RUNNER_AUTARK_QUICK_OPEN_DIR="$OUT" xcodebuild test-without-building \
  -project Autark.xcodeproj -scheme AutarkE2E -configuration Debug \
  -destination "id=$UDID" -derivedDataPath "$DD" \
  -only-testing:AutarkE2EUITests/QuickOpenUITests \
  -retry-tests-on-failure -test-iterations 2 \
  CODE_SIGNING_ALLOWED=NO > "$OUT/test.log" 2>&1 || rc=$?
grep -aE "^QUICK-OPEN |Test Case .*(passed|failed|skipped)|Test skipped - |error: |Executed [0-9]+ test|TEST EXECUTE" "$OUT/test.log" || tail -60 "$OUT/test.log"
grep -aE "Test Case .*failed" "$OUT/test.log" | sed 's/^/::warning::/' || true # also when the second round was green
behind || rc=1
if [ -n "$KEEP" ]; then mkdir -p "$KEEP"; cp "$OUT"/*.png "$OUT"/test.log "$KEEP"/ || true; fi
xcrun simctl shutdown "$UDID" || true
exit "$rc"
