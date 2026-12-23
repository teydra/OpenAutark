#!/usr/bin/env bash
# Throwaway: the app of probe.py. Run: ANDROID_HOME=<sdk> bash build.sh <apk>
set -euo pipefail
to="$(realpath -m "$1")"; cd "$(dirname "$0")"
tools="$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1)"; jar="$ANDROID_HOME/platforms/android-36/android.jar"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
PROBE_PASS="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"; export PROBE_PASS # the key lives as long as this build
keytool -genkeypair -keystore "$work/key" -storepass:env PROBE_PASS -alias probe -dname CN=probe -keyalg RSA -keysize 2048 -validity 100 2>/dev/null
mkdir "$work/classes"
javac -nowarn --release 11 -cp "$jar" -d "$work/classes" Mic.java Hold.java
"$tools/d8" --min-api 31 --lib "$jar" --output "$work" $(find "$work/classes" -name '*.class')
"$tools/aapt2" link -I "$jar" --manifest AndroidManifest.xml -o "$work/a.zip"
(cd "$work" && zip -q a.zip classes.dex)
"$tools/zipalign" -f 4 "$work/a.zip" "$work/a.apk"
"$tools/apksigner" sign --ks "$work/key" --ks-pass env:PROBE_PASS --out "$to" "$work/a.apk"
ls -l "$to"
