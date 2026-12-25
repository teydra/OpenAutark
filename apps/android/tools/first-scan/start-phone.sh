#!/usr/bin/env bash
# Owns: one new emulated Android 16 phone with the Google Play Store on a GitHub runner, ready when this script ends.
# A phone from an earlier call goes first, with all that is on it.
# Never: signs in to Google. The Play Store's system image is the point: Play Protect is missing on the others.
# Run: start-phone.sh   (its log is $RUNNER_TEMP/emulator.log; later steps find adb on their PATH)
set -uo pipefail
image='system-images;android-36;google_apis_playstore;x86_64'
sdk="$ANDROID_HOME/cmdline-tools/latest/bin"; adb="$ANDROID_HOME/platform-tools/adb"
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null
sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=kvm
(yes || true) | "$sdk/sdkmanager" --licenses >/dev/null 2>&1 || true
"$sdk/sdkmanager" --install emulator platform-tools "$image" >/dev/null || exit 1
echo "$ANDROID_HOME/platform-tools" >> "$GITHUB_PATH"
if pgrep -f -- '-avd phone' >/dev/null; then
  timeout 30 "$adb" emu kill; for _ in $(seq 30); do pgrep -f -- '-avd phone' >/dev/null || break; sleep 1; done; pkill -9 -f -- '-avd phone'
fi
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"; rm -rf "$ANDROID_AVD_HOME"; mkdir -p "$ANDROID_AVD_HOME" "$HOME/.android"
[ -s "$HOME/.android/adbkey" ] || "$adb" keygen "$HOME/.android/adbkey" # a phone with the Play Store lets in only the key it is started with
echo no | "$sdk/avdmanager" create avd -n phone -k "$image" -d pixel_6 >/dev/null || exit 1
printf 'hw.ramSize=6144\ndisk.dataPartition.size=8G\nhw.cpu.ncore=4\nhw.keyboard=yes\n' >> "$ANDROID_AVD_HOME/phone.avd/config.ini"
"$adb" start-server
nohup "$ANDROID_HOME/emulator/emulator" -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swangle >>"$RUNNER_TEMP/emulator.log" 2>&1 &
SECONDS=0
while [ "$SECONDS" -lt 540 ]; do
  if [ "$(timeout 10 "$adb" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; then echo "The phone is up after ${SECONDS} s."; exit 0; fi
  sleep 3
done
echo "The phone did not start within ${SECONDS} s."; grep -viE 'pubkey|androidboot' "$RUNNER_TEMP/emulator.log" | tail -40; exit 1
