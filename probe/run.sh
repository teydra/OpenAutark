#!/bin/bash
# THROWAWAY: boots the emulator and lets bubble.py work the bubble. run.sh <api> <out>
OUT=$2
export ANDROID_USER_HOME="$HOME/.android" ANDROID_AVD_HOME="$HOME/.android/avd"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

up() { timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r'; }

boot() {
  nohup emulator -avd probe -no-window -gpu swiftshader_indirect -no-snapshot -wipe-data -no-audio -no-boot-anim -memory 4096 -cores 4 > emulator.log 2>&1 &
  for i in $(seq 1 150); do
    sleep 2
    if [ "$i" -gt 5 ] && ! pgrep -f qemu-system >/dev/null; then echo "the emulator is gone"; tail -30 emulator.log; return 1; fi
    [ "$(up)" = 1 ] && break
  done
  [ "$(up)" = 1 ] || { echo "it did not boot"; tail -30 emulator.log; return 1; }
  sleep 20
  adb root; sleep 3; timeout 60 adb wait-for-device; adb shell id | cut -c1-40
  adb logcat -G 8M
  for i in $(seq 1 60); do adb shell pm path android >/dev/null 2>&1 && break; sleep 2; done
  adb install -g app.apk || { sleep 15; adb install -g app.apk; } || return 1
  adb shell svc power stayon true; adb shell settings put system screen_off_timeout 1800000
  adb shell settings put secure show_ime_with_hard_keyboard 1
}

mkdir -p "$OUT"
code=4
for try in 1 2; do
  echo "BOOT $try $(date -u +%T)"
  if boot; then python3 probe/bubble.py "$1" "$OUT"; code=$?; break; fi
  cp emulator.log "$OUT/emulator-$try.log"; timeout 10 adb emu kill; sleep 5; pkill -9 -f qemu-system; sleep 2
done
echo "END exit $code"; exit $code
