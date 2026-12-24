#!/usr/bin/env bash
# A build server becomes a room with an Android emulator in it whose microphone hears: `sound` first, then `start <where the phone's own sound goes>`.
# sink "mic": whatever plays there is what the microphone hears; sink "out": nobody hears it. The emulator runs WITH its window, hidden on a
# virtual screen: the one without a window (-no-window) has no way to this machine's sound. What the room says reaches the microphone through
# the emulator's own control (bridge.py), for its direct way delivers clicks only. Its sound card, opened anew, is dead most of the time and
# dies under load: Android's driver gets a larger buffer, a small app of ours holds the card open once it lives (Hold.java), and a trial
# shows, in words a speech-to-text model writes out, that speech is heard and that silence is silent.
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
  python3 -m venv "$RUNNER_TEMP/v" && "$RUNNER_TEMP/v/bin/pip" -q install faster-whisper grpcio-tools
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
  # a quarter of the pixels: this machine draws in software, and much drawing is what kills the sound card
  sed -i -E '/^hw\.lcd\.(width|height|density) *=/d' "$ANDROID_AVD_HOME/phone.avd/config.ini"
  printf 'hw.lcd.width=540\nhw.lcd.height=1200\nhw.lcd.density=220\n' >> "$ANDROID_AVD_HOME/phone.avd/config.ini"
  (Xvfb :7 -screen 0 1280x1024x24 >/dev/null 2>&1 &); sleep 2
  DISPLAY=:7 QEMU_AUDIO_DRV=pa PULSE_SINK="$2" nohup "$ANDROID_HOME/emulator/emulator" -avd phone -qt-hide-window -allow-host-audio -no-boot-anim -no-snapshot -grpc 8554 -gpu swangle >"$RUNNER_TEMP/emulator.log" 2>&1 &
  echo "$ANDROID_HOME/platform-tools" >> "$GITHUB_PATH"
  timeout 420 "$ANDROID_HOME/platform-tools/adb" wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done' || { tail -40 "$RUNNER_TEMP/emulator.log"; exit 1; }
  # the screen on and unlocked, as a person hands a phone over
  "$ANDROID_HOME/platform-tools/adb" shell 'svc power stayon true; wm dismiss-keyguard; input keyevent 82'
  "$ANDROID_HOME/platform-tools/adb" shell 'logcat -G 16M; wm size; wm density; for one in window_animation_scale transition_animation_scale animator_duration_scale; do settings put global $one 0; done; cmd package bg-dexopt-job --disable' || true
  grep -iE 'audio|microphone' "$RUNNER_TEMP/emulator.log" | sort | uniq -c | head -8 || true
  adb="$ANDROID_HOME/platform-tools/adb"; probe=com.autark.probe.mic/.Mic; here="$(dirname "$0")"; files=/sdcard/Android/data/com.autark.probe.mic/files
  sleep 15
  # sound before everything else on this machine: a sound thread that waits for its turn is what kills the card
  for one in $(pgrep -f 'qemu-system|pulseaudio'); do sudo renice -n -10 -p $(ls "/proc/$one/task") >/dev/null 2>&1 || true; done
  # what the old way of writing one byte does to a file, on a copy: size before, size after
  "$adb" shell "su 0 sh -c 'cd /data/local/tmp; cat /dev/__properties__/u:object_r:vendor_default_prop:s0 >t; stat -c %s t; printf 8 | dd of=t bs=1 seek=572 conv=notrunc 2>/dev/null; stat -c %s t; rm t'" || true
  buffer() { # size multiplier, count: 16 ms times the first is the buffer; the driver starts anew with it
    local got=0
    "$RUNNER_TEMP/v/bin/python" -I "$here/bigger-buffer.py" "$adb" emulator-5554 "$1" "$2" || got=$?
    "$adb" shell "am force-stop com.autark.probe.mic; su 0 pkill -f 'hardware.[a]udio'; su 0 pkill audioserver" || true
    sleep 8; return "$got"
  }
  holds() { # the small app opens the card until it lives, and keeps it
    "$adb" logcat -c; "$adb" shell "am start -n $probe --ez hold true" >/dev/null
    timeout "$1" bash -c 'until "$0" logcat -d -s MICPROBE:I | grep HOLDS; do sleep 2; done' "$adb"
  }
  PATH="$JAVA_HOME_17_X64/bin:$PATH" bash "$here/build.sh" "$RUNNER_TEMP/mic.apk"
  "$adb" install -r -g "$RUNNER_TEMP/mic.apk" >/dev/null
  setsid nohup "$RUNNER_TEMP/v/bin/python" "$here/bridge.py" emulator-5554 >"$RUNNER_TEMP/bridge.log" 2>&1 &
  timeout 120 bash -c 'until grep -q ready "$0"; do sleep 1; done' "$RUNNER_TEMP/bridge.log" || { cat "$RUNNER_TEMP/bridge.log"; exit 1; }
  if buffer 8 8 && holds 150; then echo 'THE BUFFER IS 128 ms'; else
    "$adb" logcat -d | grep -E 'MICPROBE|pcm_' | tail -20 || true
    echo 'THE BUFFER STAYS AT 32 ms'; buffer 2 4 || true
    holds 240 || { echo 'THE CARD NEVER CAME ALIVE'; "$adb" logcat -d | grep -E 'MICPROBE|AndroidRuntime|pcm_' | tail -60; exit 1; }
  fi
  "$adb" shell 'su 0 cat /proc/asound/card0/pcm*c/sub0/hw_params' || true # what the card's buffer really is
  sleep 4
  trial() { # name: what a plain recorder and a page hear in 10 s
    "$adb" shell "am start -n $probe --es name $1 --es how 6,web --ei seconds 10" >/dev/null; sleep 16
    "$adb" logcat -d -s MICPROBE:I | grep "RESULT $1 "
  }
  trial warm || true # the page's first start
  hears() { # number: one whole trial: the speech is heard, and silence is silent. The log stays: card.mjs reads in it that the card is held
    local feed spoken quiet
    setsid bash -c 'while :; do paplay --device=mic "$0"; done' "$RUNNER_TEMP/speech.wav" & feed=$!
    sleep 1; spoken="$(trial "spoken$1" || true)"; kill -- "-$feed" 2>/dev/null || true; sleep 2; quiet="$(trial "quiet$1" || true)"
    printf '%s\n' "$spoken" "$quiet"
    rm -rf "$RUNNER_TEMP/trial"; mkdir -p "$RUNNER_TEMP/trial"
    for one in "spoken$1" "quiet$1"; do "$adb" pull "$files/$one-6.pcm" "$RUNNER_TEMP/trial/" >/dev/null || return 1; done
    "$RUNNER_TEMP/v/bin/python" -I "$here/words.py" "$RUNNER_TEMP/trial" || return 1
    [ "$(grep '^spoken' "$RUNNER_TEMP/trial/words.txt" | grep -oiE 'morning|voice|boat|harbou?r|seven|nine|board' | sort -fu | wc -l)" -ge 3 ] || return 1
    ! grep '^quiet' "$RUNNER_TEMP/trial/words.txt" | grep -qiE 'morning|voice|boat|harbou?r|board' || return 1
    [ "$(grep -cE 'sounding [3-9]\.' <<<"$spoken")" = 2 ] && [ "$(grep -cE 'sounding 0\.[0-3]' <<<"$quiet")" = 2 ]
  }
  for go in 1 2 3 4 5 6 none; do # a card that dies in the middle spoils a trial, so a spoiled one is done again
    [ "$go" != none ] || { echo 'THE MICROPHONE DOES NOT HEAR'; "$adb" logcat -d -s MICPROBE:I; cat "$RUNNER_TEMP/bridge.log"; exit 1; }
    if hears "$go"; then echo "THE MICROPHONE HEARS, trial $go"; break; fi
    echo "trial $go was spoiled"; "$adb" logcat -d -s MICPROBE:I | grep -E 'LOST|HOLDS' | tail -5 || true
  done
  "$adb" shell 'input keyevent HOME'
  "$adb" logcat -d | grep -oE 'period_count=.*' | sort | uniq -c | head -4 || true
  ;;
esac
