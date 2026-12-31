#!/usr/bin/env bash
# The runtime and the app for voice.mjs --live: a copy of the built runtime whose ChatGPT is on this machine (../live-runtime.mjs), and a
# copy of the app with that runtime inside, signed with a key made here and forgotten. The built ones stay as they are.
# Run: ANDROID_HOME=<sdk> bash live-apk.sh <autark-runtime-linux-x64.tar.gz> <phonepc.apk> <empty folder> [quick-runtime.mjs, for moon-key.mjs]
#      gives <folder>/autark-runtime (for the office PC) and <folder>/phonepc.apk, and hand.apk (from beside the app) signed with the same key
set -euo pipefail
archive="$(realpath "$1")"; app="$(realpath "$2")"; mkdir -p "$3"; to="$(cd "$3" && pwd)"; cd "$(dirname "$0")"
tools="$(ls -d "$ANDROID_HOME"/build-tools/36* | tail -1)"
tar -xzf "$archive" -C "$to"
node "../${4:-live-runtime.mjs}" "$to/autark-runtime"
mkdir -p "$to/in/assets/phonepc"
# As scripts/runtime-tarball.mjs packs it; the name in the app is .tgz (native/pack.sh).
tar --sort=name --owner=0 --group=0 --numeric-owner --mode=u=rwX,go=rX -C "$to" -czf "$to/in/assets/phonepc/autark-runtime.tgz" autark-runtime
unzip -l "$app" assets/phonepc/autark-runtime.tgz > /dev/null || { echo "the app holds no assets/phonepc/autark-runtime.tgz" >&2; exit 1; }
cp "$app" "$to/changed.apk"
zip -q -d "$to/changed.apk" 'META-INF/*.SF' 'META-INF/*.RSA' 'META-INF/MANIFEST.MF' || true # an app signed by scheme 2 alone has none of them
(cd "$to/in" && zip -q "$to/changed.apk" assets/phonepc/autark-runtime.tgz)
"$tools/zipalign" -P 16 -f 4 "$to/changed.apk" "$to/phonepc.apk"
keytool -genkeypair -keystore "$to/key.p12" -storepass standin -alias proof -keyalg RSA -keysize 2048 -validity 2 -dname CN=proof 2> /dev/null
cp "$(dirname "$app")/hand.apk" "$to/hand.apk" # the app and Autark Control only listen to each other under one key
for one in phonepc hand; do "$tools/apksigner" sign --ks "$to/key.p12" --ks-pass pass:standin "$to/$one.apk"; done
rm -rf "$to/in" "$to/changed.apk" "$to/key.p12" "$to"/*.apk.idsig
ls -l "$to"
