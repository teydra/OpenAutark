#!/usr/bin/env bash
# Builds the probe app twice (version 1 and 2) without Gradle.
set -euo pipefail
cd "$(dirname "$0")"
bt=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1); jar="$ANDROID_HOME/platforms/android-36/android.jar"
rm -rf out; mkdir -p out/classes
keytool -genkeypair -keystore out/k.jks -storepass probeprobe -keypass probeprobe -alias p -dname CN=probe -keyalg RSA -validity 100 2>/dev/null
javac -nowarn --release 11 -cp "$jar" -d out/classes $(find src -name '*.java')
"$bt/d8" --min-api 30 --lib "$jar" --output out $(find out/classes -name '*.class')
for v in 1 2; do
  "$bt/aapt2" link -I "$jar" --manifest AndroidManifest.xml --version-code $v --replace-version -o out/u$v.apk
  (cd out && zip -q u$v.apk classes.dex)
  "$bt/zipalign" -f 4 out/u$v.apk out/a$v.apk
  "$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/probe$v.apk out/a$v.apk
done
ls -l out/*.apk
