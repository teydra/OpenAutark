#!/bin/bash
# THROWAWAY: boots the emulator with the room as its microphone and lets nap.py work. run.sh <job> <voice folder> <out>
# With -no-window the emulator has only a dummy of the pulse library ("Could not init `pa'"), so it gets a window on a virtual screen.
# Should the phone stay deaf all the same (nap.py says so with exit 3), the room goes in by gRPC in real time instead.
JOB=$1 VOICE=$2 OUT=$3 pkg=com.teydralab.autark.android.preview
export ANDROID_USER_HOME="$HOME/.android" ANDROID_AVD_HOME="$HOME/.android/avd"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
FLAGS="-avd probe -gpu swiftshader_indirect -no-snapshot -no-boot-anim -wipe-data -memory 4096 -cores 4"

boot() {
  echo "RIG $1 $(date -u +%T)"
  if [ "$1" = pa ]; then
    LD_LIBRARY_PATH="$ANDROID_HOME/emulator/lib64:$ANDROID_HOME/emulator/lib64/qt/lib" ldd "$ANDROID_HOME/emulator/qemu/linux-x86_64/qemu-system-x86_64" | grep 'not found'
    pgrep Xvfb >/dev/null || { nohup Xvfb :9 -screen 0 1600x2600x24 >/tmp/xvfb.log 2>&1 & sleep 2; }
    DISPLAY=:9 QEMU_AUDIO_DRV=pa QEMU_PA_SOURCE=room.monitor QEMU_PA_SINK=away nohup emulator $FLAGS -allow-host-audio > emulator.log 2>&1 &
  else
    nohup emulator $FLAGS -no-window -grpc 8554 > emulator.log 2>&1 &
  fi
  for i in $(seq 1 150); do
    sleep 2
    if [ "$i" -gt 5 ] && ! pgrep -f qemu-system >/dev/null; then echo "the emulator is gone"; tail -30 emulator.log; return 1; fi
    if grep -q "Could not init .pa" emulator.log; then echo "no pulse in this emulator"; return 1; fi
    [ "$(timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  done
  [ "$(timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || { echo "it did not boot"; tail -30 emulator.log; return 1; }
  sleep 20
  adb logcat -G 8M
  for i in $(seq 1 60); do adb shell pm path android >/dev/null 2>&1 && break; sleep 2; done
  adb install -g app.apk || { sleep 15; adb install -g app.apk; } || return 1
  adb shell dumpsys deviceidle whitelist +$pkg
  adb shell svc power stayon false; adb shell settings put system screen_off_timeout 1800000
  adb shell locksettings set-pin 1234; adb shell settings put secure lock_screen_lock_after_timeout 0
  if [ "$1" = grpc ]; then nohup ~/v/bin/python probe/bridge.py > "$OUT/bridge.txt" 2>&1 & sleep 3; fi
  return 0
}

down() {
  pkill -f probe/bridge.py; timeout 10 adb emu kill; sleep 5; pkill -9 -f qemu-system; sleep 2
}

mkdir -p "$OUT"
for rig in pa grpc; do
  if boot $rig; then
    RIG=$rig ~/v/bin/python probe/nap.py "$JOB" "$VOICE" "$OUT"; code=$?
    if [ $code != 3 ]; then echo "END $rig exit $code"; exit $code; fi
  fi
  timeout 60 adb logcat -d -v epoch > "$OUT/logcat-$rig.txt"; cp emulator.log "$OUT/emulator-$rig.log"
  down
done
echo "END both rigs deaf"; exit 3
