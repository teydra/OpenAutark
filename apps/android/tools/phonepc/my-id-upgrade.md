# Paired Android upgrade to My ID

This check runs separately from the fresh-install proofs. It needs a disposable Android 16 (API 36) emulator with a current WebView, two APKs, and both desktop runtimes. Do not use a personal device, a release APK, a live account, or a production relay.

1. In CI, build the baseline from **1062f73bd50** (Android My ID off, before the new first start) and the candidate from this branch plus the changes under test. Use the local-relay, UI, runtime, native pack and `assembleSitePhonepc` steps from `.github/workflows/phone-pc.yml` for **each** tree. Keep the two APKs separately. Both trees have versionCode 95 at the point this test was added: bump the candidate to 96 **only in the disposable build tree** unless it is already higher than the baseline. Use the same Android debug keystore for both (e.g. build in one runner under one user with no release signing vars). No signing key leaves the runner.
2. Keep both checkouts with the local-relay patch applied to Android and desktop. Install each tree’s desktop and remote-relay test dependencies, extract both runtime tarballs, provide a non-loopback LAN address for ICE in the isolated test network, and start one clean API 36 emulator. No virtual camera is needed. The test starts its own loopback relay on port 23417 and won't install onto a device that already has Autark.
3. Run from the candidate checkout:

   ~~~sh
   node apps/android/tools/phonepc/my-id-upgrade.mjs --disposable-emulator \
     --baseline ../baseline --before-runtime "$RUNNER_TEMP/pc-before/autark-runtime" \
     --runtime "$RUNNER_TEMP/pc/autark-runtime" --out "$RUNNER_TEMP/upgrade-logs" \
     --before-apk "$RUNNER_TEMP/phonepc-before.apk" --apk "$RUNNER_TEMP/phonepc.apk"
   ~~~

The result is the exit code and `upgrade-logs/summary.txt`. The test establishes the pairing on the baseline phone, PC and server, then upgrades all three in place using the same PC data, port and number store. It checks direct traffic without server data forwarding. It watches both candidate launches from WebView attachment through twelve seconds of the original company page and checks the original phone is online, the original chat is still there, and neither the phone nor the local relay has created a My ID. It then links the phone to the PC's My ID using the phone's number pad and the confirmation on the PC, relaunches, and checks for duplicates on both the company and My ID sides. It does not claim to observe flashes before WebView attachment. Discard the emulator after the run.
