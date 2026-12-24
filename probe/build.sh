#!/usr/bin/env bash
# Builds the screen's reader and the hand without a gate.
set -euo pipefail
cd "$(dirname "$0")"
bt=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1); jar="$ANDROID_HOME/platforms/android-36/android.jar"
rm -rf out; mkdir -p out/read out/hand/classes; keytool -genkeypair -keystore out/k.jks -storepass probeprobe -keypass probeprobe -alias p -dname CN=probe -keyalg RSA -validity 100 2>/dev/null
javac -nowarn --release 11 -cp "$jar" -d out/read Read.java; "$bt/d8" --min-api 31 --lib "$jar" --output out/read.jar out/read/Read.class
"$bt/aapt2" compile --dir hand/res -o out/hand/res.zip
"$bt/aapt2" link -I "$jar" --manifest hand/AndroidManifest.xml -o out/hand/u.apk out/hand/res.zip
javac -encoding UTF-8 -nowarn --release 11 -cp "$jar" -d out/hand/classes hand/Hand.java
"$bt/d8" --min-api 31 --lib "$jar" --output out/hand $(find out/hand/classes -name '*.class')
(cd out/hand && zip -q -r u.apk classes.dex); "$bt/zipalign" -f 4 out/hand/u.apk out/hand/a.apk
"$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/hand.apk out/hand/a.apk
ls -l out/*.apk out/read.jar
