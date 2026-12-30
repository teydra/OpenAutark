#!/usr/bin/env bash
# The trial's three small apps: host (the app), hand (the add-on, same key) and other (somebody else's app, another key).
# Run: ANDROID_HOME=<sdk> bash build.sh <folder for the APKs>
set -euo pipefail
mkdir -p "$1"; to="$(cd "$1" && pwd)"; cd "$(dirname "$0")"
tools="$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1)"; jar="$ANDROID_HOME/platforms/android-36/android.jar"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
TRIAL_PASS="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"; export TRIAL_PASS # the keys live as long as this build
for key in ours theirs; do keytool -genkeypair -keystore "$work/$key" -storepass:env TRIAL_PASS -alias trial -dname "CN=$key" -keyalg RSA -keysize 2048 -validity 100 2>/dev/null; done
app() { # name, key, its classes
  local name="$1" key="$2"; shift 2; mkdir "$work/$name"
  javac -nowarn --release 11 -cp "$jar" -d "$work/$name" "$@"
  "$tools/d8" --min-api 31 --lib "$jar" --output "$work/$name" $(find "$work/$name" -name '*.class')
  "$tools/aapt2" compile --dir res -o "$work/$name/res.zip"
  "$tools/aapt2" link -I "$jar" --manifest "$name.xml" -o "$work/$name.zip" "$work/$name/res.zip"
  (cd "$work/$name" && zip -q "../$name.zip" classes.dex)
  "$tools/zipalign" -f 4 "$work/$name.zip" "$work/$name.apk"
  "$tools/apksigner" sign --ks "$work/$key" --ks-pass env:TRIAL_PASS --out "$to/$name.apk" "$work/$name.apk"
}
app host ours Host.java Work.java Mike.java Door.java Hand.java
app hand ours Hand.java Door.java Ears.java Mike.java
app other theirs Other.java Mike.java
rm -f "$to"/*.idsig; ls -l "$to"
