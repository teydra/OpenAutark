#!/usr/bin/env bash
# The two small apps of screen.mjs from one source, the person's and the agent's, a third of it whose field wants a keyboard
# (control-holds.mjs), the shop of moon.mjs, and the reader of the screen, a program of adb's shell.
# Run: ANDROID_HOME=<sdk> bash build.sh <folder for person.apk, agent.apk, stubborn.apk, shop.apk and read.jar>
set -euo pipefail
mkdir -p "$1"; to="$(cd "$1" && pwd)"; cd "$(dirname "$0")"
tools="$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1)"; jar="$ANDROID_HOME/platforms/android-36/android.jar"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
PROBE_PASS="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"; export PROBE_PASS # the key lives as long as this build
keytool -genkeypair -keystore "$work/key" -storepass:env PROBE_PASS -alias probe -dname CN=probe -keyalg RSA -keysize 2048 -validity 100 2>/dev/null
mkdir "$work/classes" "$work/read"
javac -nowarn --release 11 -cp "$jar" -d "$work/classes" Main.java Shop.java
"$tools/d8" --min-api 31 --lib "$jar" --output "$work" $(find "$work/classes" -name '*.class')
for app in person agent stubborn shop; do
  screen=Main; [ "$app" != shop ] || screen=Shop
  mkdir "$work/$app"; sed -e "s/@APP@/$app/" -e "s/@SCREEN@/$screen/" AndroidManifest.xml >"$work/$app/AndroidManifest.xml"
  "$tools/aapt2" link -I "$jar" --manifest "$work/$app/AndroidManifest.xml" --rename-manifest-package "com.autark.probe.$app" -o "$work/$app.zip"
  (cd "$work" && zip -q "$app.zip" classes.dex)
  "$tools/zipalign" -f 4 "$work/$app.zip" "$work/$app.apk"
  "$tools/apksigner" sign --ks "$work/key" --ks-pass env:PROBE_PASS --out "$to/$app.apk" "$work/$app.apk"
  rm -f "$to/$app.apk.idsig"
done
javac -nowarn --release 11 -cp "$jar" -d "$work/read" Read.java
"$tools/d8" --min-api 31 --lib "$jar" --output "$to/read.jar" $(find "$work/read" -name '*.class')
ls -l "$to"
