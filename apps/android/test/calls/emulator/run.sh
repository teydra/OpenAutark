#!/usr/bin/env bash
# Only the hosted job builds the instrumentation. The app comes from the verified artifact.
set -euo pipefail
test "$GITHUB_ACTIONS" = true
test "$ANDROID_SERIAL" = emulator-5554
test "$(adb shell getprop ro.boot.qemu)" = 1 || test "$(adb shell getprop ro.kernel.qemu)" = 1
src=$(dirname "$(realpath "$0")")
tools="$ANDROID_HOME/build-tools/37.0.0"
platform="$ANDROID_HOME/platforms/android-33/android.jar"
umask 077
work=$(mktemp -d "$RUNNER_TEMP/ring.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"

# Block guest egress before either installation. ADB uses the emulator transport.
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
for filter in iptables ip6tables; do
    adb shell su 0 "$filter" -I OUTPUT 1 ! -o lo -j DROP
    adb shell su 0 "$filter" -C OUTPUT ! -o lo -j DROP
done

mkdir classes
javac -source 8 -target 8 -bootclasspath "$platform" -d classes "$src/RingProof.java"
"$tools/d8" --min-api 33 --lib "$platform" --output . classes/com/teydralab/autark/ringproof/*.class
"$tools/aapt2" link -I "$platform" --manifest "$src/AndroidManifest.xml" -o probe.apk
zip -q probe.apk classes.dex
"$tools/zipalign" 4 probe.apk aligned.apk

keytool -genkeypair -keystore proof.p12 -storetype PKCS12 -storepass disposable \
    -alias proof -keyalg RSA -keysize 2048 -validity 1 -dname CN=Disposable
sign() {
    "$tools/apksigner" sign --ks proof.p12 --ks-pass pass:disposable --out "$2" "$1"
    "$tools/apksigner" verify "$2"
}
sign "$RUNNER_TEMP/full.apk" app-signed.apk
sign aligned.apk probe-signed.apk
adb install app-signed.apk
adb install -t probe-signed.apk
adb shell pm grant com.teydralab.autark.android android.permission.POST_NOTIFICATIONS

# am can return shell success on an instrumentation crash. Require both end markers.
timeout 75s adb shell am instrument -w -r com.teydralab.autark.ringproof/.RingProof | tee result
grep -Fxq 'INSTRUMENTATION_RESULT: ring=PASS' result
grep -Fxq 'INSTRUMENTATION_CODE: -1' result
