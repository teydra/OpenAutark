#!/usr/bin/env bash
# Builds three probe apps from one source: person, agent, extra.
set -euo pipefail
cd "$(dirname "$0")"
bt=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1); jar="$ANDROID_HOME/platforms/android-36/android.jar"
rm -rf out; mkdir -p out/res/values; keytool -genkeypair -keystore out/k.jks -storepass probeprobe -keypass probeprobe -alias p -dname CN=probe -keyalg RSA -validity 100 2>/dev/null
echo '<resources><string name="name">Probe</string><item type="id" name="field"/><item type="id" name="count"/><item type="id" name="link"/></resources>' > out/res/values/v.xml
"$bt/aapt2" compile --dir out/res -o out/res.zip
for app in person agent extra; do
  mkdir -p out/$app/classes out/$app/gen
  sed -e "s/@APP@/$app/" AndroidManifest.xml > out/$app/AndroidManifest.xml
  "$bt/aapt2" link -I "$jar" --manifest out/$app/AndroidManifest.xml --rename-manifest-package com.autark.probe.$app --java out/$app/gen -o out/$app/u.apk out/res.zip
  javac -nowarn --release 11 -cp "$jar" -d out/$app/classes Main.java $(find out/$app/gen -name R.java)
  "$bt/d8" --min-api 31 --lib "$jar" --output out/$app $(find out/$app/classes -name '*.class')
  if [ $app = extra ]; then mkdir -p out/$app/assets; head -c 3000000 /dev/urandom > out/$app/assets/big.bin; fi
  (cd out/$app && zip -q -r u.apk classes.dex $(ls -d assets 2>/dev/null))
  "$bt/zipalign" -f 4 out/$app/u.apk out/$app/a.apk
  "$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/$app.apk out/$app/a.apk
done
# the screen's reader, a program of the shell's own
mkdir -p out/read; javac -nowarn --release 11 -cp "$jar" -d out/read Read.java; "$bt/d8" --min-api 31 --lib "$jar" --output out/read.jar out/read/Read.class
# the person's hand where the proof has none (step 13d): an accessibility service of its own
mkdir -p out/hand/classes; "$bt/aapt2" compile --dir hand/res -o out/hand/res.zip
"$bt/aapt2" link -I "$jar" --manifest hand/AndroidManifest.xml -o out/hand/u.apk out/hand/res.zip
javac -encoding UTF-8 -nowarn --release 11 -cp "$jar" -d out/hand/classes hand/Hand.java
"$bt/d8" --min-api 31 --lib "$jar" --output out/hand $(find out/hand/classes -name '*.class')
(cd out/hand && zip -q -r u.apk classes.dex); "$bt/zipalign" -f 4 out/hand/u.apk out/hand/a.apk
"$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/hand.apk out/hand/a.apk
ls -l out/*.apk out/read.jar
