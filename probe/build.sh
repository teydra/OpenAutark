#!/usr/bin/env bash
# Builds the probe app.
set -euo pipefail
cd "$(dirname "$0")"
bt=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1); jar="$ANDROID_HOME/platforms/android-36/android.jar"
rm -rf out; mkdir -p out/classes out/gen out/res/values out/res/xml
keytool -genkeypair -keystore out/k.jks -storepass probeprobe -keypass probeprobe -alias p -dname CN=probe -keyalg RSA -validity 100 2>/dev/null
echo '<resources><string name="use_description">Probe</string><string name="use_summary">Probe</string></resources>' > out/res/values/v.xml
cp service.xml out/res/xml/service.xml
"$bt/aapt2" compile --dir out/res -o out/res.zip
"$bt/aapt2" link -I "$jar" --manifest AndroidManifest.xml --java out/gen -o out/u.apk out/res.zip
javac -nowarn --release 11 -cp "$jar" -d out/classes ./*.java
"$bt/d8" --min-api 33 --lib "$jar" --output out $(find out/classes -name '*.class')
(cd out && zip -q u.apk classes.dex)
"$bt/zipalign" -f 4 out/u.apk out/a.apk
"$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/probe.apk out/a.apk
ls -l out/probe.apk