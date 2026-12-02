#!/usr/bin/env bash
# Builds ONLY a throwaway, read-only instrumentation APK. It neither edits nor signs the release APK.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
lab="$(mktemp -d "$RUNNER_TEMP/window-probe.XXXXXX")"
jar_platform="$ANDROID_HOME/platforms/$(ls "$ANDROID_HOME/platforms" | sort -V | tail -1)/android.jar"
tools="$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)"
mkdir -p "$lab/classes" "$lab/dex"
javac --release 8 -cp "$jar_platform" -d "$lab/classes" "$here/WindowProbe.java"
jar cf "$lab/window.jar" -C "$lab/classes" .
"$tools/d8" --min-api 34 --lib "$jar_platform" --output "$lab/dex" "$lab/window.jar"
"$tools/aapt2" link -I "$jar_platform" --manifest "$here/AndroidManifest.xml" -o "$lab/unsigned.apk"
zip -qj "$lab/unsigned.apk" "$lab/dex/classes.dex"
"$tools/zipalign" -f 4 "$lab/unsigned.apk" "$lab/aligned.apk"
keytool -genkeypair -keystore "$lab/throwaway.jks" -alias observation -storepass android -keypass android \
  -keyalg RSA -keysize 2048 -validity 1 -dname 'CN=Disposable runner observation fixture' >/dev/null 2>&1
"$tools/apksigner" sign --ks "$lab/throwaway.jks" --ks-pass pass:android --out "$RUNNER_TEMP/window-probe.apk" "$lab/aligned.apk"
"$ANDROID_HOME/platform-tools/adb" -s emulator-5554 install "$RUNNER_TEMP/window-probe.apk"
