#!/bin/bash
# The Simulator half of the run: the E2E UI test (E2E/AutarkE2EUITests.swift) launches the app against the real PC (pc-up.sh started it),
# watches it pair, waits for the page's chat, types "Hallo" into it, taps Send, waits for the Echo answer and writes the screenshots.
# This script only runs that test (built before by `xcodebuild build-for-testing`, see ios-e2e.yml) and keeps what it left behind.
# It exits with the test's status: no chat or no answer on screen means red.
# usage: e2e-sim.sh <simulator-udid> <derived-data-dir> <pc-out-dir> <screenshots-dir>   (run in apps/ios)
UDID=$1; DD=$2; OUT=$3; SHOTS=$4
# AUTARK_E2E_JOIN=number | qr: there is no meeting server; the phone joins by the company's number, or by its QR code, over the public relays.
JOIN=${AUTARK_E2E_JOIN:-}
TEST=testPairOpenChatSendAndEcho
if [[ -n "$JOIN" ]]; then TEST=testJoinWithoutOurServer; fi
if [[ "${AUTARK_E2E_HOME:-pc}" == phone && "${AUTARK_E2E_STORE:-0}" == 1 ]]; then
  echo "AUTARK-E2E-STATUS failed at config (run phone-home and Store separately)"
  exit 1
fi
mkdir -p "$SHOTS"
stamp() { echo "[$(date +%H:%M:%S)] $*"; }
stamp "AUTARK-E2E-STATUS simulator run starts" # the run log is public: nothing of pc.json (Konrad #403)

# the UI test finds the PC's folder and the screenshot folder through these (a fallback file for the case the variables do not arrive)
printf '{"out":"%s","shots":"%s","join":"%s"}' "$OUT" "$SHOTS" "$JOIN" > /tmp/autark-e2e-config.json
export TEST_RUNNER_AUTARK_E2E_OUT="$OUT" TEST_RUNNER_AUTARK_E2E_SHOTS="$SHOTS" TEST_RUNNER_AUTARK_E2E_JOIN="$JOIN"

xcrun simctl ui "$UDID" appearance light > /dev/null 2>&1 || true
# Reduce Motion, before the app starts: its loader (AutarkLoader) then stands still. While it moves, the app never comes to rest, and
# XCTest waits for that rest after a tap: the wait level with its 4-digit code was gone before the test looked (run 51816371255).
xcrun simctl spawn "$UDID" defaults write com.apple.Accessibility ReduceMotionEnabled -bool true > /dev/null 2>&1 \
  || echo "AUTARK-E2E-STATUS Reduce Motion not set"

# Store-only: XCTest verifies the page before asking simctl for the native-pixel screenshot.
WATCHER=
if [[ "${AUTARK_E2E_STORE:-0}" == 1 ]]; then
  xcrun simctl status_bar "$UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularMode active --cellularBars 4 --wifiMode active --wifiBars 3 > /dev/null 2>&1 || true
  rm -f "$SHOTS/hires-5-geraete.req" "$SHOTS/hires-5-geraete.done" "$SHOTS/store-5-geraete.png"
  (
    until [[ -f "$SHOTS/hires-5-geraete.req" ]]; do sleep 0.5; done
    image="$SHOTS/store-5-geraete.png"
    # Fixed markers only (run 47257828845 stopped here without telling why): the request seen, simctl's exit code, the PNG's
    # pixel size as two integers computed here – never simctl's own output or a path.
    stamp "AUTARK-E2E-STATUS devices screenshot requested"
    xcrun simctl io "$UDID" screenshot --type=png "$image" > /dev/null 2>&1
    shot=$?
    stamp "AUTARK-E2E-STATUS devices screenshot simctl exit $shot"
    [[ "$shot" == 0 ]] || exit 0
    size=$(python3 -c 'import struct,sys; h=open(sys.argv[1],"rb").read(24); print("%dx%d" % struct.unpack(">II",h[16:24]) if h[:8] == b"\x89PNG\r\n\x1a\n" else "not-png")' "$image" 2>/dev/null)
    [[ "$size" =~ ^([0-9]{1,5}x[0-9]{1,5}|not-png)$ ]] || size=unreadable
    stamp "AUTARK-E2E-STATUS devices screenshot size $size (expected 1320x2868)"
    if [[ "$size" == 1320x2868 ]]; then
      touch "$SHOTS/hires-5-geraete.done" > /dev/null 2>&1 || stamp "AUTARK-E2E-STATUS devices screenshot done-marker not written" # Felix #227
    fi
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
  -only-testing:AutarkE2EUITests/AutarkE2EUITests/$TEST \
  CODE_SIGNING_ALLOWED=NO \
  2>&1 | tee "$SHOTS/xcodebuild-test.log" | sed -nE \
    -e "s/^Test Case '-[[]([A-Za-z0-9_]+)[.]([A-Za-z0-9_]+) ([A-Za-z0-9_]+)[]]' (started|passed|failed).*$/AUTARK-E2E-STATUS test \2 \3 \4/p" \
    -e 's/^[*][*] (TEST|TEST EXECUTE) (SUCCEEDED|FAILED) [*][*]$/AUTARK-E2E-STATUS xcodebuild \1 \2/p'
# Only the test's name and outcome reach the public log (Konrad #403, Felix #217): sed prints its own fixed line from the recognised
# fields, never an input line; the test's own lines and error texts stay in the file on the runner. Brackets, dot and stars stand in
# bracket expressions: macOS's sed and GNU sed read them the same way (run 47255149501 showed no Test Case line at all).
STATUS=${PIPESTATUS[0]} LOG_STATUS=${PIPESTATUS[1]}
if [[ "$STATUS" == 0 && "${AUTARK_E2E_HOME:-pc}" == phone ]]; then
  if [[ "$LOG_STATUS" != 0 ]] || ! grep -qF "AUTARK-E2E verified the second message after the Android phone's runtime started again:" "$SHOTS/xcodebuild-test.log" 2>/dev/null; then
    echo "AUTARK-E2E-STATUS failed at phone-home (step did not run)"
    STATUS=1
  fi
fi

# Which steps of the test were reached, and where it stopped: each line below is a fixed label of this table, printed when the
# test's own fixed text (AutarkE2EUITests.swift, without its status part) is in the log – never a line of the log itself.
steps() {
  while IFS='|' read -r label needle; do
    grep -qF -- "$needle" "$SHOTS/xcodebuild-test.log" 2>/dev/null && echo "AUTARK-E2E-STATUS $label"
  done
}
steps <<'TABLE'
reached test-started|AUTARK-E2E PC ready
reached paired-chat-visible|AUTARK-E2E input by Simulator WebView DOM
reached echo-visible (Store run: synthetic photo received before)|AUTARK-E2E verified both visible messages
reached phone-home (the iPhone came straight to the Android phone)|AUTARK-E2E the iPhone reached the Android phone's company
reached phone-home (the page says it is not reachable while it is away)|AUTARK-E2E the page says the Android phone is not reachable
reached phone-home-again (straight after restart)|AUTARK-E2E verified the direct way after restart
reached phone-home-again (second message and Echo without opening the app anew)|AUTARK-E2E verified the second message after
reached store-devices-hint|AUTARK-E2E verified the native Devices hint
store screenshot captured (not part of the function test)|AUTARK-E2E store screenshot captured
store screenshot not captured (not part of the function test)|AUTARK-E2E store screenshot not captured
store screenshot request not written (not part of the function test)|AUTARK-E2E store screenshot request not written
reached server-off (open app, a message both ways)|AUTARK-E2E verified a message both ways without the meeting server, in the open app
reached server-off (cold start, a message both ways)|AUTARK-E2E verified a message both ways without the meeting server, after a cold start
reached cold-start-own-interface|AUTARK-E2E own interface after the PC was gone
reached no-server: who joins|AUTARK-E2E no-server the phone asked who joins
reached no-server: digits shown|AUTARK-E2E no-server the phone shows four digits
reached no-server: joined without digits (QR code)|AUTARK-E2E no-server joined by QR code
reached no-server: accepted at the PC|AUTARK-E2E no-server the PC accepted
reached no-server: message and Echo|AUTARK-E2E no-server a message both ways in the open app
reached no-server: message and Echo after a cold start|AUTARK-E2E no-server a message both ways after a cold start
reached no-server: the PC counts the way as direct|AUTARK-E2E no-server the PC counts the way as direct
at no-server: Agree needed a second tap|AUTARK-E2E no-server Agree was still there after the first tap
failed at no-server: nobody asked who joins|the phone never asked who joins
instead of who joins: the app had ended|AUTARK-E2E no-server instead of who joins: app ended
instead of who joins: the app was not in front|AUTARK-E2E no-server instead of who joins: app not in front
instead of who joins: the AI data question|AUTARK-E2E no-server instead of who joins: AI data question
instead of who joins: the question without its field|AUTARK-E2E no-server instead of who joins: question without its field
instead of who joins: digits|AUTARK-E2E no-server instead of who joins: digits
instead of who joins: the wait level|AUTARK-E2E no-server instead of who joins: wait level
instead of who joins: the start level without a reason|AUTARK-E2E no-server instead of who joins: start level, no reason
instead of who joins: the start level, nobody answered|AUTARK-E2E no-server instead of who joins: start level, nobody answered
instead of who joins: the start level, number refused|AUTARK-E2E no-server instead of who joins: start level, number refused
instead of who joins: the start level, meeting server|AUTARK-E2E no-server instead of who joins: start level, meeting server
instead of who joins: the start level, another reason|AUTARK-E2E no-server instead of who joins: start level, another reason
instead of who joins: none of the known levels|AUTARK-E2E no-server instead of who joins: none of them
failed at no-server: no digits|the phone never showed four digits
failed at no-server: no request at the PC|no request over the public relays reached the PC
failed at no-server: not accepted|the PC never accepted over the public relays
failed at no-server: chat did not open|the chat did not open after joining over the public relays
failed at no-server: message|no message both ways in the open app over the public relays
failed at no-server: cold start, chat|the chat did not open after a cold start over the public relays
failed at no-server: cold start, message|no message both ways after a cold start over the public relays
failed at no-server: bytes over a meeting server|bytes went over a meeting server
failed at config (APP_STORE flag)|but this is not the Store run
failed at config (APP_STORE flag)|did not compile the test target with APP_STORE
failed at config (Store flag in WebView)|native WebView Store flag differs
failed at pairing (no code on screen)|the wait screen never showed a 4-digit code
failed at pairing (no request at the PC)|no connect request reached the PC
failed at pairing (codes differ)|the phone and PC must show the same confirmation code
failed at pairing (PC never listed the phone)|the PC never listed the phone
failed at chat (not visible on its route)|phone chat not visible on the expected route
failed at chat (Hallo not ready to send)|the visible composer does not have Hallo ready to send
failed at chat (Send not activated)|the app did not activate Send
failed at echo (PC got no Hallo or made no Echo)|the PC did not receive a human Hallo and produce its Echo
failed at photo (synthetic PNG not received intact)|synthetic PNG not received intact on the PC
failed at echo (harness injected a message)|the PC harness injected a message
failed at echo (not visible in the chat)|the written message and its Echo must be visible in the chat
failed at own interface (no request answered by the app)|the app answered no interface request itself
failed at own interface (PC marker page reached the phone)|the PC's marker page reached the phone
failed at phone-home (no direct way)|the iPhone has no direct way to the Android phone
failed at phone-home (its runtime did not end)|the Android phone's runtime did not end
failed at phone-home (its runtime did not start again)|the Android phone's runtime did not start again
failed at phone-home-again (second word not ready to send)|the composer does not have the second word ready
failed at phone-home-again (no second message and Echo)|no second message and Echo after
failed at phone-home-again (not visible in the chat)|the second message and its Echo are not visible
failed at phone-home-again (not straight)|the iPhone did not go straight to the Android phone after restart
failed at phone-home (missing app process)|no app process before restart
failed at phone-home-again (the app was started again)|the app was started again in between
failed at server-off (it did not go away)|the meeting server did not go away
failed at server-off (open app)|no message both ways in the open app without the meeting server
failed at server-off (cold start, chat did not open)|the chat did not open after a cold start without the meeting server
failed at server-off (cold start)|no message both ways after a cold start without the meeting server
failed at store devices hint|Devices settings lack the native notification hint
failed at cold start (PC did not stop)|the PC did not stop
failed at cold start (own interface did not come up)|the app's own interface did not come up without a PC
failed at cold start (page not answered by the app)|the cold-started page was not answered by the app
failed at cold start (page empty)|the page is empty
failed at cold start (native offline screen)|a native offline screen covers the page
failed at cold start (native Try-again button)|a native Try-again button covers the page
failed at cold start (no 'not reachable' on the page)|the page does not say 'not reachable' after a cold start
failed at reading pc.json|pc.json has no
TABLE
# When each step without our server was reached: the test's own fixed words, letters only, and whole seconds since it started the app.
grep -oE 'AUTARK-E2E no-server [A-Za-z ,:()]+ \[[0-9]{1,4} s\]' "$SHOTS/xcodebuild-test.log" 2>/dev/null | sed 's/^AUTARK-E2E no-server/AUTARK-E2E-STATUS time:/'
# How far the PC came with this phone, and how often XCTest gave up waiting for the app to rest: event names and a number, no contents.
for event in request digits-typed accepted phone-listed; do
  grep -q "\"event\":\"$event\"" "$OUT/pc.log" 2>/dev/null && echo "AUTARK-E2E-STATUS pc saw $event"
done
echo "AUTARK-E2E-STATUS app not at rest $(grep -cE '(idle|animations complete) notification not received' "$SHOTS/xcodebuild-test.log" 2>/dev/null) times"
# What the page showed last: yes or no for each of these fixed names, nothing else of the file.
python3 - "$SHOTS/app-status.json" 2>/dev/null <<'STATE' || echo "AUTARK-E2E-STATUS last page state unreadable"
import json, sys
state = json.load(open(sys.argv[1]))
names = ('rendered', 'atChat', 'composer', 'connectCard', 'notReachable', 'waitingFor', 'nothingHere', 'sendReady', 'sent', 'halloVisible', 'echoVisible', 'nativeHint', 'noBrowserHint', 'ownDeviceHint')
print('AUTARK-E2E-STATUS last page state: ' + ' '.join('%s=%s' % (name, 'yes' if state.get(name) is True else 'no') for name in names))
STATE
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
