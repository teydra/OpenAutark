#!/usr/bin/env bash
# An emulator with this image. usage: phone-up.sh <name> <image> [nowait|wait] – nowait starts it, wait waits for one started so, neither does both.
set -euo pipefail
name=$1 image=$2 how=${3:-both}
if [ "$how" != wait ]; then
  echo "IMAGE $image"
  yes 2>/dev/null | sdkmanager --install "$image" > /dev/null || true
  test -d "$ANDROID_HOME/${image//;//}"
  echo no | avdmanager create avd -n "$name" -k "$image" -d pixel_6 --force
  printf 'hw.keyboard=yes\ndisk.dataPartition.size=6G\n' >> "$ANDROID_AVD_HOME/$name.avd/config.ini"
  nohup emulator -avd "$name" -no-window -gpu swiftshader_indirect -no-snapshot -no-audio -no-boot-anim -memory 4096 -cores 3 > "emulator-$name.log" 2>&1 &
fi
if [ "$how" != nowait ]; then
  timeout 400 adb wait-for-device || { tail -20 "emulator-$name.log"; exit 1; }
  for _ in $(seq 1 200); do [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] && break; sleep 2; done
  test "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1
  sleep 15; adb logcat -G 8M; adb shell settings put global window_animation_scale 0
  adb shell input keyevent 224; adb shell wm dismiss-keyguard; adb shell svc power stayon true
fi
