#!/bin/bash
# THROWAWAY: boots the emulator, lets bridge.py carry the room to its microphone and nap.py work. run.sh <job> <voice folder> <out>
JOB=$1 VOICE=$2 OUT=$3 pkg=com.teydralab.autark.android.preview
export ANDROID_USER_HOME="$HOME/.android" ANDROID_AVD_HOME="$HOME/.android/avd"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

up() { timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r'; }

boot() {
  # the flags of the run whose phone heard every sentence (51508231306); "Could not init pa" is right here, the sound comes by gRPC
  QEMU_AUDIO_DRV=pa nohup emulator -avd probe -no-window -gpu swiftshader_indirect -no-snapshot -wipe-data -allow-host-audio -no-boot-anim -grpc 8554 -memory 4096 -cores 4 > emulator.log 2>&1 &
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
  adb shell dumpsys deviceidle whitelist +$pkg
  adb shell svc power stayon false; adb shell settings put system screen_off_timeout 1800000
  adb shell locksettings set-pin 1234; adb shell settings put secure lock_screen_lock_after_timeout 0
  adb push probe/mic.sh /data/local/tmp/mic.sh
  echo real > /tmp/bridge-mode
  nohup ~/v/bin/python probe/bridge.py "$OUT/handed.txt" > "$OUT/bridge.txt" 2>&1 &
  sleep 5; head -60 "$OUT/bridge.txt"
}

mkdir -p "$OUT"
code=4
for try in 1 2; do
  echo "BOOT $try $(date -u +%T)"
  if boot; then ~/v/bin/python probe/nap.py "$JOB" "$VOICE" "$OUT"; code=$?; break; fi
  cp emulator.log "$OUT/emulator-$try.log"; timeout 10 adb emu kill; sleep 5; pkill -9 -f qemu-system; sleep 2
done
tail -30 "$OUT/bridge.txt"; echo "END exit $code"; exit $code
