#!/usr/bin/env bash
# A build server becomes a room with an Android emulator in it whose microphone hears: `sound` first, then `start <where the phone's own sound goes>`.
# sink "mic": whatever plays there is what the microphone hears; sink "out": nobody hears it. The emulator runs WITH its window, hidden on a
# virtual screen: the one without a window (-no-window) has no way to this machine's sound. And its sound card, opened anew, is dead most
# of the time: a small app of ours holds it open once it lives (Hold.java), and a trial shows that speech is heard and that silence is silent.
set -euo pipefail
case "$1" in
sound)
  sudo apt-get update -qq
  sudo apt-get install -y -qq pulseaudio pulseaudio-utils espeak-ng ffmpeg xvfb libxcb-cursor0 libxkbcommon-x11-0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-render-util0 libxcb-xinerama0 libnss3 >/dev/null
  pulseaudio --daemonize=yes --exit-idle-time=-1 || pulseaudio --start --exit-idle-time=-1
  pactl load-module module-null-sink sink_name=out rate=48000
  pactl load-module module-null-sink sink_name=mic rate=48000
  pactl set-default-sink out; pactl set-default-source mic.monitor; pactl info | tail -n 5
  espeak-ng -s 140 -w "$RUNNER_TEMP/speech.wav" 'Good morning. This is the voice of the call. The blue boat leaves the harbour at seven, and nine people are on board.'
  python3 -m venv "$RUNNER_TEMP/v" && "$RUNNER_TEMP/v/bin/pip" -q install faster-whisper
  ;;
start)
  echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null
  sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=kvm
  sdk="$ANDROID_HOME/cmdline-tools/latest/bin"; image="system-images;android-36;google_apis;x86_64"
  (yes || true) | "$sdk/sdkmanager" --licenses >/dev/null 2>&1 || true
  "$sdk/sdkmanager" --install emulator platform-tools "$image" >/dev/null
  export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"; mkdir -p "$ANDROID_AVD_HOME"
  echo no | "$sdk/avdmanager" create avd -n phone -k "$image" -d pixel_6 >/dev/null
  printf 'hw.audioInput=yes\nhw.audioOutput=yes\nhw.ramSize=6144\ndisk.dataPartition.size=8G\nhw.cpu.ncore=4\n' >> "$ANDROID_AVD_HOME/phone.avd/config.ini"
  (Xvfb :7 -screen 0 1280x1024x24 >/dev/null 2>&1 &); sleep 2
  DISPLAY=:7 QEMU_AUDIO_DRV=pa PULSE_SINK="$2" nohup "$ANDROID_HOME/emulator/emulator" -avd phone -qt-hide-window -allow-host-audio -no-boot-anim -no-snapshot -gpu swangle >"$RUNNER_TEMP/emulator.log" 2>&1 &
  echo "$ANDROID_HOME/platform-tools" >> "$GITHUB_PATH"
  timeout 420 "$ANDROID_HOME/platform-tools/adb" wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done' || { tail -40 "$RUNNER_TEMP/emulator.log"; exit 1; }
  # the screen on and unlocked, as a person hands a phone over
  "$ANDROID_HOME/platform-tools/adb" shell 'svc power stayon true; wm dismiss-keyguard; input keyevent 82'
  grep -iE 'audio|microphone' "$RUNNER_TEMP/emulator.log" | sort | uniq -c | head -8 || true
  adb="$ANDROID_HOME/platform-tools/adb"; probe=com.autark.probe.mic/.Mic
  PATH="$JAVA_HOME_17_X64/bin:$PATH" bash "$(dirname "$0")/build.sh" "$RUNNER_TEMP/mic.apk"
  "$adb" install -r -g "$RUNNER_TEMP/mic.apk" >/dev/null
  "$adb" logcat -c; "$adb" shell "am start -n $probe --ez hold true" >/dev/null
  timeout 240 bash -c 'until "$0" logcat -d -s MICPROBE:I | grep HOLDS; do sleep 2; done' "$adb" || { echo 'THE CARD NEVER CAME ALIVE'; "$adb" logcat -d | grep -E 'MICPROBE|AndroidRuntime|pcm_' | tail -60; exit 1; }
  trial() { # name: what a plain recorder and a page hear in 6 s
    "$adb" shell "am start -n $probe --es name $1 --es how 6,web --ei seconds 6" >/dev/null; sleep 12
    "$adb" logcat -d -s MICPROBE:I | grep "RESULT $1 "
  }
  trial warm || true # the page's first start
  setsid bash -c 'while :; do paplay --device=mic "$0"; done' "$RUNNER_TEMP/speech.wav" & feed=$!
  sleep 1; spoken="$(trial spoken || true)"; kill -- "-$feed" 2>/dev/null || true; sleep 2; quiet="$(trial quiet || true)"
  printf '%s\n' "$spoken" "$quiet"
  [ "$(grep -cE 'sounding [2-6]\.' <<<"$spoken")" = 2 ] && [ "$(grep -cE 'sounding 0\.[0-3]' <<<"$quiet")" = 2 ] || { echo 'THE MICROPHONE DOES NOT HEAR'; "$adb" logcat -d -s MICPROBE:I; exit 1; }
  "$adb" shell 'input keyevent HOME'
  ;;
esac
