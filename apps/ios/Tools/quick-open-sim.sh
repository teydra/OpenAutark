#!/bin/bash
# Runs E2E/QuickOpenUITests.swift on one simulator with an app that is already built, and prints what each entry brought up. Then, without XCTest,
# checks that "<agent> is using this phone" leaves the Lock Screen before iOS suspends Autark behind another app (Core/BehindWatch), and what
# becomes of it when Autark was closed (LiveState.seen).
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
      -AppleLanguages "(en)" -AppleLocale en_US ${3:+-AutarkQuickOpenKeep 1} > "$2.pid"; then break; fi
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

# Autark (process $1) is silent: does it wait for a turn (its processor time stands still, the stack is anywhere) or hang in a call (the stack
# says where), and who has the processor meanwhile.
stuck() {
  { ps -o pid,state,pri,time -p "$1"; top -l 2 -n 8 -o cpu -stats pid,command,cpu,state | tail -9; ps -o pid,state,pri,time -p "$1"; } > "$OUT/stuck-turns.log" 2>&1 || true
  sample "$1" 2 -mayDie -file "$OUT/stuck-stack.log" > /dev/null 2>&1 || sudo -n sample "$1" 2 -mayDie -file "$OUT/stuck-stack.log" > /dev/null 2>&1 || true
}

# The PC is gone after the open (no `done`). QuickOpener.follow writes five numbers twice a second until no activity runs or iOS suspends Autark:
# activities at the answer, activities now, seconds since, background seconds left while one ran, activities an earlier start had left (then
# their states). Whether the activity really went is what the next start of the app finds: the last line of the first one can be from just
# before. A third start is the control: the second one's activity runs on, so this one has to find it.
# Shortcuts, not Maps: Maps asks for the location, and that question would lie over the next start.
# Behind another app iOS gives Autark its lowest priority, and on a busy Mac it then got no processor time for up to 27 s (24 Dec 2026). An
# activity that stayed after such a gap says nothing about the watch: 2, and the round runs again. The same when Autark was silent from the moment
# it went behind (its last line still knows no limit). One that stayed although Autark had its turns: 1.
behind() {
  local over=com.apple.shortcuts
  xcrun simctl terminate "$UDID" "$over" 2>/dev/null || true
  start "app:$over" "$OUT/behind.json" || { echo "error: no answer to the open of Shortcuts"; return 1; }
  cat "$OUT/behind.json"; echo
  grep -q '"away":true' "$OUT/behind.json" || { echo "error: Shortcuts did not open"; return 1; }
  local before now seconds left rest found states control gap pid looks="" said="" at=$SECONDS quiet=0
  pid="$(awk '{ print $NF }' "$OUT/behind.json.pid")"
  : > "$OUT/behind.turns"
  for _ in $(seq 45); do # iOS gives about 30
    read -r _ now seconds rest < "$OUT/behind.json.live" || true
    echo "$seconds" >> "$OUT/behind.turns"
    if [ "$seconds" != "$said" ]; then said="$seconds"; at=$SECONDS; fi
    if [ -z "$looks" ] && [ "$now" != 0 ] && [ $((SECONDS - at)) -ge 10 ]; then stuck "$pid" & looks=$!; fi
    sleep 1
  done
  if [ "$now" != 0 ]; then quiet=$((SECONDS - at)); fi
  if [ -n "$looks" ]; then
    wait "$looks" || true
    { cat "$OUT/stuck-turns.log"; grep -a -m1 -A14 'Call graph' "$OUT/stuck-stack.log"; } 2>/dev/null | cut -c1-200 | sed 's/^/STUCK /' || true
  fi
  read -r before now seconds left rest < "$OUT/behind.json.live" || true
  gap="$(awk '$1 - last > gap { gap = $1 - last } { last = $1 } END { printf "%.1f", gap }' "$OUT/behind.turns")"
  echo "BEHIND the last line of the start behind Shortcuts: before=$before now=$now seconds=$seconds left=$left, longest time without a turn $gap s, silent for the last $quiet s"
  xcrun simctl io "$UDID" screenshot "$OUT/behind-shortcuts.png" > /dev/null 2>&1 || true
  xcrun simctl terminate "$UDID" "$over" 2>/dev/null || true
  start app:net.whatsapp.WhatsApp "$OUT/next.json" keep || { echo "error: no answer from the next start"; return 1; }
  read -r _ _ _ _ found states < "$OUT/next.json.live" || true
  echo "BEHIND the next start found $found on the Lock Screen ${states:-}"
  start app:net.whatsapp.WhatsApp "$OUT/control.json" keep || { echo "error: no answer from the control start"; return 1; }
  read -r _ _ _ _ control states < "$OUT/control.json.live" || true
  echo "BEHIND the control start found $control on the Lock Screen ${states:-}"
  if [ "${control:-0}" -lt 1 ]; then echo "error: the control found none though one ran, so this check says nothing"; return 1; fi
  if [ "$before" != 1 ]; then echo "error: $before activities ran when Shortcuts opened, not 1"; return 1; fi
  if [ "$quiet" -gt 6 ] && awk "BEGIN { exit !($left > 9000) }"; then echo "Autark had no turn since it went behind Shortcuts"; return 2; fi
  if awk "BEGIN { exit !($left > 9000) }"; then echo "error: iOS set no limit for Autark behind Shortcuts, so this check says nothing"; return 1; fi
  if [ "$found" != 0 ]; then
    # More than 8 s left in the last line: Autark had no turn any more in the time iOS still gave it.
    if awk "BEGIN { exit !($gap > 6 || ($now > 0 && $left > 8)) }"; then echo "the activity stayed, but Autark had no turn to end it"; return 2; fi
    echo "error: the activity was still on the Lock Screen after iOS had suspended Autark"
    return 1
  fi
  if ! awk "BEGIN { exit !($seconds >= 15) }"; then echo "error: it was over after $seconds s; the PC's done comes 15 s after the last step"; return 1; fi
  if ! awk "BEGIN { exit !($left > 5) }"; then echo "::warning::only $left s were left when the activity went"; fi
}

# The person closes Autark while the AI works: nobody in the app can take the activity off. iOS marks it as old two minutes after the last step
# (the picture shows what it says then), and it goes when Autark is opened again: a plain start, then one that counts what is left.
silent() {
  local over=com.apple.shortcuts begin found states
  xcrun simctl terminate "$UDID" "$over" 2>/dev/null || true
  start "app:$over" "$OUT/silent.json" || { echo "error: no answer to the open of Shortcuts"; return 1; }
  begin="$(date '+%Y-%m-%d %H:%M:%S')"
  xcrun simctl terminate "$UDID" "$BUNDLE"
  sleep 140
  xcrun simctl io "$UDID" screenshot "$OUT/silent-shortcuts.png" > /dev/null 2>&1 || true
  xcrun simctl spawn "$UDID" log show --start "$begin" --style compact --info \
    --predicate 'process == "liveactivitiesd" AND eventMessage CONTAINS "as stale"' > "$OUT/silent.log" 2>&1 || true
  grep -a 'activity as stale' "$OUT/silent.log" | cut -c1-200 | sed 's/^/SILENT /' || { echo "error: iOS did not mark the activity of the closed Autark as old"; return 1; }
  xcrun simctl terminate "$UDID" "$over" 2>/dev/null || true
  xcrun simctl launch "$UDID" "$BUNDLE" -AppleLanguages "(en)" -AppleLocale en_US > /dev/null || { sleep 5; xcrun simctl launch "$UDID" "$BUNDLE" -AppleLanguages "(en)" -AppleLocale en_US > /dev/null; } || { echo "error: Autark did not start again"; return 1; }
  sleep 45 # a start takes up to half a minute on a busy Mac
  xcrun simctl io "$UDID" screenshot "$OUT/silent-back.png" > /dev/null 2>&1 || true
  start app:net.whatsapp.WhatsApp "$OUT/after.json" keep || { echo "error: no answer from the start after that"; return 1; }
  read -r _ _ _ _ found states < "$OUT/after.json.live" || true
  echo "SILENT after Autark was opened again $found were left on the Lock Screen ${states:-}"
  if [ "$found" != 0 ]; then echo "error: the activity stayed although Autark was opened again"; return 1; fi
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
since="$(date '+%Y-%m-%d %H:%M:%S')"
xcrun simctl install "$UDID" "$DD/Build/Products/Debug-iphonesimulator/Autark.app" || rc=1
said=2
for round in 1 2 3; do
  said=0
  behind || said=$?
  if [ "$said" != 2 ]; then break; fi
  echo "::warning::round $round of the check behind another app says nothing: this Mac gave Autark no turn"
done
if [ "$said" = 2 ]; then echo "error: no round of the check behind another app said anything"; fi
if [ "$said" != 0 ]; then
  rc=1
  # What iOS did with Autark meanwhile: background time given and taken back, suspended, ended.
  xcrun simctl spawn "$UDID" log show --start "$since" --style compact --info \
    --predicate 'process == "runningboardd" AND eventMessage CONTAINS "com.teydralab.autark"' > "$OUT/ios.log" 2>&1 || true
  grep -a '\[app<com.teydralab.autark' "$OUT/ios.log" | grep -avE 'xpcservice<|_checkForSuspendable' | grep -aiE 'autark-live|suspend|terminat|expir|exited|darwin role' | cut -c1-300 | tail -40 | sed 's/^/IOS /' || true
fi
silent || rc=1
if [ -n "$KEEP" ]; then mkdir -p "$KEEP"; cp "$OUT"/*.png "$OUT"/*.log "$KEEP"/ || true; fi
xcrun simctl shutdown "$UDID" || true
exit "$rc"
