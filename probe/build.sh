#!/usr/bin/env bash
# Two plain apps for under the bubble (one, two); each carries Hand, the reader of the screen.
set -euo pipefail
cd "$(dirname "$0")"
bt=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1); jar="$ANDROID_HOME/platforms/android-36/android.jar"
rm -rf out; mkdir -p out; keytool -genkeypair -keystore out/k.jks -storepass probeprobe -keypass probeprobe -alias p -dname CN=probe -keyalg RSA -validity 100 2>/dev/null
for app in one two; do
  mkdir -p out/$app/classes
  sed "s/@APP@/$app/g" AndroidManifest.xml > out/$app/AndroidManifest.xml
  "$bt/aapt2" link -I "$jar" --manifest out/$app/AndroidManifest.xml --rename-manifest-package com.autark.probe.$app -o out/$app/u.apk
  javac -nowarn --release 11 -cp "$jar" -d out/$app/classes Main.java Hand.java
  "$bt/d8" --min-api 26 --lib "$jar" --output out/$app $(find out/$app/classes -name '*.class')
  (cd out/$app && zip -q u.apk classes.dex)
  "$bt/zipalign" -f 4 out/$app/u.apk out/$app/a.apk
  "$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/$app.apk out/$app/a.apk
done
ls out/*.apk
