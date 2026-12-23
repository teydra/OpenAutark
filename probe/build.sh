#!/usr/bin/env bash
# Builds the probe without gradle: aapt2, javac, d8, apksigner. Out: probe.apk beside the caller.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; tools="$ANDROID_HOME/build-tools/36.0.0"; sdk="$ANDROID_HOME/platforms/android-36/android.jar"; work="$(mktemp -d)"
"$tools/aapt2" link -o "$work/bare.apk" -I "$sdk" --manifest "$here/AndroidManifest.xml"
"$JAVA_HOME_17_X64/bin/javac" --release 17 -cp "$sdk" -d "$work/classes" $(find "$here/src" -name '*.java')
"$tools/d8" --min-api 33 --lib "$sdk" --output "$work" $(find "$work/classes" -name '*.class')
(cd "$work" && zip -q -j bare.apk classes.dex)
"$tools/zipalign" -f 4 "$work/bare.apk" "$work/flat.apk"
"$JAVA_HOME_17_X64/bin/keytool" -genkeypair -keystore "$work/key" -storepass throwaway -keypass throwaway -alias k -keyalg RSA -dname CN=probe >/dev/null 2>&1
"$tools/apksigner" sign --ks "$work/key" --ks-pass pass:throwaway --out probe.apk "$work/flat.apk"
ls -l probe.apk
