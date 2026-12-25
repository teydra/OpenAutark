#!/bin/bash
# Runs E2E/QuickOpenUITests.swift on one simulator with an app that is already built, and prints what each entry brought up. Then, without XCTest,
# checks that "<agent> is using this phone" leaves the Lock Screen before iOS suspends Autark behind another app (Core/BehindWatch), and what
# becomes of it when Autark was closed (LiveState.seen).
# Usage: quick-open-sim.sh <simulator udid> <derived data folder> [folder for the pictures]   (.github/workflows/ios-quick-open.yml)

# Starts Autark with one entry, as the UI test does; a third argument keeps what an earlier start left on the Lock Screen. Waits for its answer,
# and takes a picture when none comes. Returns the new file name in the caller's local variable reply.
start() {
  local round
  for round in 1 2; do # a start can time out on these Macs
    # An earlier process can still write while simctl replaces it. Give every launch its own reply, even after a timeout.
    reply="$(mktemp "$2.XXXXXX")" || return 1
    if xcrun simctl launch --terminate-running-process "$UDID" "$BUNDLE" -AutarkQuickOpen "$1" -AutarkQuickOpenReply "$reply" \
      -AppleLanguages "(en)" -AppleLocale en_US ${3:+-AutarkQuickOpenKeep 1} > "$reply.pid"; then break; fi
    if [ "$round" = 2 ]; then return 1; fi
    sleep 5
  done
  for _ in $(seq 60); do
    if [ -s "$reply" ] && [ -s "$reply.live" ]; then return 0; fi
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

# Observe the Simulator process in the first round. On a busy Mac we saw pauses of up to 40 s at the lowest priority.
# Only after an inconclusive round, try ordinary priority on the GitHub runner. This does not change the app or its time limit.
ordinary() {
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || return 1
  local mode=look run=python3
  if [ "$LIFT" = lift ] && [ "${GITHUB_ACTIONS:-}" = true ]; then mode=lift; run="sudo -n python3"; fi
  $run -I - "$1" "$mode" <<'PY'
import ctypes, os, sys, time
libc = ctypes.CDLL(None, use_errno=True)
WHICH, LOWEST, ORDINARY = 6, 6, 3  # sys/resource_private.h: PRIO_DARWIN_ROLE, ..._DARWIN_BG, ..._NON_UI
pid, begin, last, said = int(sys.argv[1]), time.time(), None, []
while time.time() - begin < 44:
    role = libc.getpriority(WHICH, pid)
    if role < 0:
        said.append("%.1f s: %s" % (time.time() - begin, os.strerror(ctypes.get_errno())))
        break
    if role != last:
        said.append("%.1f s: %d" % (time.time() - begin, role))
        last = role
    if role == LOWEST and sys.argv[2] == "lift":
        if libc.setpriority(WHICH, pid, ORDINARY) != 0:
            said.append("not lifted: %s" % os.strerror(ctypes.get_errno()))
            break
        said.append("lifted")
        last = ORDINARY
    time.sleep(0.2)
print("BEHIND the Mac's role for Autark (" + sys.argv[2] + "): " + ", ".join(said))
PY
}

# The PC is gone after the open (no `done`). QuickOpener.follow writes five numbers twice a second until no activity runs or iOS suspends Autark:
# activities at the answer, activities now, seconds since, background seconds left while one ran, activities an earlier start had left (then
# their states). Whether the activity really went is what the next start of the app finds: the last line of the first one can be from just
# before. A third start is the control: the second one's activity runs on, so this one has to find it.
# Shortcuts, not Maps: Maps asks for the location, and that question would lie over the next start.
# If the activity stayed and we saw no turn in the closing window (<8 s, BehindWatch.closeSeconds), retry (2). A pause earlier in the
# run does not excuse a note that stayed despite a turn in that window (1). Suspension and a busy host can look alike here.
behind() {
  local reply over=com.apple.shortcuts
  xcrun simctl terminate "$UDID" "$over" 2>/dev/null || true
  start "app:$over" "$OUT/behind.json" || { echo "error: no answer to the open of Shortcuts"; return 1; }
  cat "$reply"; echo
  grep -q '"away":true' "$reply" || { echo "error: Shortcuts did not open"; return 1; }
  local before now seconds left rest found states control gap pid lifts looks="" said="" at=$SECONDS quiet=0
  pid="$(awk '{ print $NF }' "$reply.pid")"
  ordinary "$pid" & lifts=$!
  : > "$OUT/behind.turns"
  for _ in $(seq 45); do # iOS gives about 30
    read -r _ now seconds left rest < "$reply.live" || true
    echo "$seconds $left" >> "$OUT/behind.turns"
    if [ "$seconds" != "$said" ]; then said="$seconds"; at=$SECONDS; fi
    if [ -z "$looks" ] && [ "$now" != 0 ] && [ $((SECONDS - at)) -ge 10 ]; then stuck "$pid" & looks=$!; fi
    sleep 1
  done
  if [ "$now" != 0 ]; then quiet=$((SECONDS - at)); fi
  wait "$lifts" || true
  if [ -n "$looks" ]; then
    wait "$looks" || true
    { cat "$OUT/stuck-turns.log"; grep -a -m1 -A14 'Call graph' "$OUT/stuck-stack.log"; } 2>/dev/null | cut -c1-200 | sed 's/^/STUCK /' || true
  fi
  read -r before now seconds left rest < "$reply.live" || true
  echo "$seconds $left" >> "$OUT/behind.turns"
  gap="$(awk '$1 - last > gap { gap = $1 - last } { last = $1 } END { printf "%.1f", gap }' "$OUT/behind.turns")"
  echo "BEHIND the last line of the start behind Shortcuts: before=$before now=$now seconds=$seconds left=$left, longest time without a turn $gap s, silent for the last $quiet s"
  xcrun simctl io "$UDID" screenshot "$OUT/behind-shortcuts.png" > /dev/null 2>&1 || true
  xcrun simctl terminate "$UDID" "$over" 2>/dev/null || true
  start app:net.whatsapp.WhatsApp "$OUT/next.json" keep || { echo "error: no answer from the next start"; return 1; }
  read -r _ _ _ _ found states < "$reply.live" || true
  echo "BEHIND the next start found $found on the Lock Screen ${states:-}"
  start app:net.whatsapp.WhatsApp "$OUT/control.json" keep || { echo "error: no answer from the control start"; return 1; }
  read -r _ _ _ _ control states < "$reply.live" || true
  echo "BEHIND the control start found $control on the Lock Screen ${states:-}"
  if ! [[ "$control" =~ ^[1-9][0-9]*$ && "$found" =~ ^[0-9]+$ ]]; then echo "error: missing or invalid count, or the control found none"; return 1; fi
  if ! [[ "$now" =~ ^[0-9]+$ && "$seconds" =~ ^[0-9]+[.][0-9]+$ && "$left" =~ ^[0-9]+[.][0-9]+$ ]]; then echo "error: invalid activity sample"; return 1; fi
  if [ "$before" != 1 ]; then echo "error: $before activities ran when Shortcuts opened, not 1"; return 1; fi
  if [ "$found" != 0 ] && { [ "$now" = 0 ] || awk 'NF == 2 && $2 < 8 { turn = 1 } END { exit !turn }' "$OUT/behind.turns"; }; then
    echo "error: the activity stayed despite a turn in the closing window or a report that it ended"
    return 1
  fi
  if awk -v left="$left" 'BEGIN { exit !(left > 9000) }'; then
    if [ "$quiet" -gt 6 ]; then echo "Autark went silent before reporting a time limit"; return 2; fi
    echo "error: iOS set no limit for Autark behind Shortcuts, so this check says nothing"; return 1
  fi
  if [ "$found" != 0 ]; then
    echo "the activity stayed, but no turn in the closing window was observed"; return 2
  fi
  if ! awk -v seconds="$seconds" 'BEGIN { exit !(seconds >= 15) }'; then echo "error: it was over after $seconds s; the PC's done comes 15 s after the last step"; return 1; fi
  if ! awk -v left="$left" 'BEGIN { exit !(left > 5) }'; then echo "::warning::only $left s were left when the activity went"; fi
}

# The person closes Autark while the AI works: nobody in the app can take the activity off. iOS marks it as old two minutes after the last step
# (the picture shows what it says then), and it goes when Autark is opened again: a plain start, then one that counts what is left.
silent() {
  local reply over=com.apple.shortcuts begin found states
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
  read -r _ _ _ _ found states < "$reply.live" || true
  echo "SILENT after Autark was opened again $found were left on the Lock Screen ${states:-}"
  if [ "$found" != 0 ]; then echo "error: the activity stayed although Autark was opened again"; return 1; fi
}

# The stand-in test sources the functions above without starting a Simulator.
[[ "${BASH_SOURCE[0]}" == "$0" ]] || return 0
set -euo pipefail
UDID="$1"
DD="$2"
KEEP="${3:-}"
cd "$(dirname "$0")/.."
OUT="$(mktemp -d)"
BUNDLE=com.teydralab.autark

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
LIFT=look
for round in 1 2 3; do
  if [ "$round" -gt 1 ]; then LIFT=lift; fi
  echo "BEHIND round $round ($LIFT)"
  said=0
  behind || said=$?
  if [ "$said" != 2 ]; then break; fi
  echo "::warning::round $round of the check behind another app says nothing: no turn observed in the closing window"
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
