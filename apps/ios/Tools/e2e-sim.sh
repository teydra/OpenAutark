#!/bin/bash
# The Simulator half of the run: the E2E UI test (E2E/AutarkE2EUITests.swift) launches the app against the real PC (pc-up.sh started it),
# watches it pair, waits for the page's chat, types "Hallo" into it, taps Send, waits for the Echo answer and writes the screenshots.
# This script only runs that test (built before by `xcodebuild build-for-testing`, see ios-e2e.yml) and keeps what it left behind.
# It exits with the test's status: no chat or no answer on screen means red.
# usage: e2e-sim.sh <simulator-udid> <derived-data-dir> <pc-out-dir> <screenshots-dir>   (run in apps/ios)
UDID=$1; DD=$2; OUT=$3; SHOTS=$4
mkdir -p "$SHOTS"
stamp() { echo "[$(date +%H:%M:%S)] $*"; }
stamp "AUTARK-E2E-STATUS simulator run starts" # the run log is public: nothing of pc.json (Konrad #403)

# the UI test finds the PC's folder and the screenshot folder through these (a fallback file for the case the variables do not arrive)
printf '{"out":"%s","shots":"%s"}' "$OUT" "$SHOTS" > /tmp/autark-e2e-config.json
export TEST_RUNNER_AUTARK_E2E_OUT="$OUT" TEST_RUNNER_AUTARK_E2E_SHOTS="$SHOTS"

xcrun simctl ui "$UDID" appearance light > /dev/null 2>&1 || true

# Store-only: XCTest verifies the page before asking simctl for the native-pixel screenshot.
WATCHER=
if [[ "${AUTARK_E2E_STORE:-0}" == 1 ]]; then
  xcrun simctl status_bar "$UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularMode active --cellularBars 4 --wifiMode active --wifiBars 3 > /dev/null 2>&1 || true
  rm -f "$SHOTS/hires-5-geraete.req" "$SHOTS/hires-5-geraete.done" "$SHOTS/store-5-geraete.png"
  (
    until [[ -f "$SHOTS/hires-5-geraete.req" ]]; do sleep 0.5; done
    image="$SHOTS/store-5-geraete.png"
    xcrun simctl io "$UDID" screenshot --type=png "$image" > /dev/null 2>&1 &&
      python3 -c 'import struct,sys; f=open(sys.argv[1],"rb"); h=f.read(24); assert h[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II",h[16:24]) == (1320,2868), "expected native 1320x2868 PNG"' "$image" > /dev/null 2>&1 &&
      touch "$SHOTS/hires-5-geraete.done"
  ) &
  WATCHER=$!
fi

# diagnostics: what the app and the page's web process do after the PC accepted the phone (the run of 24.11.2026 21:50 hung there:
# every UI query timed out). `sample` shows where each thread of those processes is; the files go into the artifact.
sampler() {
  for _ in $(seq 1 400); do grep -q '"event":"accepted"' "$OUT/pc.log" 2>/dev/null && break; sleep 1; done
  prev=0
  for at in 5 25 55 90; do
    sleep $((at - prev)); prev=$at
    for pid in $(pgrep -f 'Autark.app/Autark$|com.apple.WebKit.WebContent' | head -4); do
      name=$(basename "$(ps -p "$pid" -o comm= 2>/dev/null)")
      sample "$pid" 3 -file "$SHOTS/sample-$at-$name-$pid.txt" > /dev/null 2>&1
    done
    ps -axo pid,pcpu,rss,comm 2>/dev/null | sort -k2 -nr | head -8 > "$SHOTS/ps-$at.txt"
  done
}
# Opt in for a suspected hang; sampling and its diagnostics compete with WebKit on the runner.
SAMPLER=
if [[ "${AUTARK_E2E_SAMPLE:-0}" == 1 ]]; then
  sampler &
  SAMPLER=$!
fi

set -o pipefail
xcodebuild test-without-building \
  -project Autark.xcodeproj -scheme AutarkE2E \
  -destination "id=$UDID" \
  -derivedDataPath "$DD" \
  -only-testing:AutarkE2EUITests/AutarkE2EUITests/testPairOpenChatSendAndEcho \
  CODE_SIGNING_ALLOWED=NO \
  2>&1 | tee "$SHOTS/xcodebuild-test.log" | sed -nE \
    -e "s/^Test Case '-\[([A-Za-z0-9_]+)\.([A-Za-z0-9_]+) ([A-Za-z0-9_]+)\]' (started|passed|failed).*$/AUTARK-E2E-STATUS test \2 \3 \4/p" \
    -e 's/^\*\* (TEST|TEST EXECUTE) (SUCCEEDED|FAILED) \*\*$/AUTARK-E2E-STATUS xcodebuild \1 \2/p'
# Only the test's name and outcome reach the public log (Konrad #403, Felix #217): sed prints its own fixed line from the recognised
# fields, never an input line; the test's own lines and error texts stay in the file on the runner.
STATUS=${PIPESTATUS[0]}
if [[ -n "$SAMPLER" ]]; then kill "$SAMPLER" 2>/dev/null || true; fi
if [[ -n "$WATCHER" ]]; then
  kill "$WATCHER" 2>/dev/null || true
  wait "$WATCHER" 2>/dev/null || true
  rm -f "$SHOTS/hires-5-geraete.req" "$SHOTS/hires-5-geraete.done"
fi

# Do not risk a public screenshot showing the pairing code if the test stopped on that screen.
if [[ "$STATUS" == 0 ]]; then
  xcrun simctl io "$UDID" screenshot "$SHOTS/99-simulator-ende.png" > /dev/null 2>&1 || true
fi
echo "AUTARK-E2E-STATUS simulator test exit $STATUS"
exit "$STATUS"
