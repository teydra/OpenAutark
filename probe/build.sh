#!/usr/bin/env bash
# Builds the five probe apps from one source: person, agent, single (singleTask), secure (FLAG_SECURE), fixed (not resizeable).
set -euo pipefail
cd "$(dirname "$0")"
bt=$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1); jar="$ANDROID_HOME/platforms/android-36/android.jar"
rm -rf out; mkdir -p out/res/values; keytool -genkeypair -keystore out/k.jks -storepass probeprobe -keypass probeprobe -alias p -dname CN=probe -keyalg RSA -validity 100 2>/dev/null
echo '<resources><string name="name">Probe</string><item type="id" name="field"/><item type="id" name="count"/><item type="id" name="link"/></resources>' > out/res/values/v.xml
"$bt/aapt2" compile --dir out/res -o out/res.zip
for app in person agent single secure fixed door stray over remote; do
  mode=standard; resize=''; { [ $app = single ] || [ $app = door ] || [ $app = stray ] || [ $app = over ]; } && mode=singleTask; [ $app = fixed ] && resize='android:resizeableActivity="false"'
  mkdir -p out/$app/classes out/$app/gen
  sed -e "s/@MODE@/$mode/" -e "s/@RESIZE@/$resize/" -e "s/@APP@/$app/" AndroidManifest.xml > out/$app/AndroidManifest.xml
  if [ $app = door ]; then sed -i -e 's#<intent-filter>.*</intent-filter>##' -e 's#</application>#<activity android:name="com.autark.probe.Door" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity></application>#' out/$app/AndroidManifest.xml; fi
  if [ $app = stray ] || [ $app = over ]; then sed -i -e 's#<intent-filter>.*</intent-filter>##' -e 's#</application>#<activity android:name="com.autark.probe.Stray" android:exported="true" android:taskAffinity=""><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity></application>#' out/$app/AndroidManifest.xml; fi
  if [ $app = remote ]; then sed -i 's#<activity #<activity android:canDisplayOnRemoteDevices="false" #' out/$app/AndroidManifest.xml; fi
  "$bt/aapt2" link -I "$jar" --manifest out/$app/AndroidManifest.xml --rename-manifest-package com.autark.probe.$app --java out/$app/gen -o out/$app/u.apk out/res.zip
  javac -nowarn --release 11 -cp "$jar" -d out/$app/classes Main.java Door.java Stray.java $(find out/$app/gen -name R.java)
  "$bt/d8" --min-api 33 --lib "$jar" --output out/$app $(find out/$app/classes -name '*.class')
  (cd out/$app && zip -q u.apk classes.dex)
  "$bt/zipalign" -f 4 out/$app/u.apk out/$app/a.apk
  "$bt/apksigner" sign --ks out/k.jks --ks-pass pass:probeprobe --out out/$app.apk out/$app/a.apk
done
ls -l out/*.apk