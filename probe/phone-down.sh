#!/usr/bin/env bash
# Ends the emulator of phone-up.sh and gives its space back. usage: phone-down.sh <name> <image>
set -uo pipefail
adb emu kill || true
for _ in $(seq 1 60); do pgrep -f "[-]avd $1 " > /dev/null || break; sleep 1; done
if pgrep -f "[-]avd $1 " > /dev/null; then echo "the emulator $1 did not end"; exit 1; fi
avdmanager delete avd -n "$1"
rm -rf "${ANDROID_HOME:?}/${2//;//}"
adb kill-server; sleep 2; adb start-server; adb devices
