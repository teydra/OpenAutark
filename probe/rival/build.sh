#!/bin/bash
# Throwaway: rival.apk without gradle.
set -e
bt="$ANDROID_HOME/build-tools/36.0.0"; jar="$ANDROID_HOME/platforms/android-36/android.jar"
here=$(cd "$(dirname "$0")" && pwd); out="$1"; t=$(mktemp -d)
"$bt/aapt2" link -I "$jar" --manifest "$here/AndroidManifest.xml" --min-sdk-version 31 --target-sdk-version 35 -o "$t/a.apk"
mkdir "$t/c"
"$JAVA_HOME/bin/javac" --release 11 -cp "$jar" -d "$t/c" "$here/Rival.java"
"$bt/d8" --lib "$jar" --min-api 31 --output "$t" $(find "$t/c" -name '*.class')
(cd "$t" && zip -q a.apk classes.dex)
"$bt/zipalign" -f 4 "$t/a.apk" "$t/b.apk"
"$JAVA_HOME/bin/keytool" -genkeypair -keystore "$t/k" -storepass rigrig -keypass rigrig -alias k -keyalg RSA -validity 100 -dname CN=rig
"$bt/apksigner" sign --ks "$t/k" --ks-pass pass:rigrig --out "$out" "$t/b.apk"
ls -l "$out"
