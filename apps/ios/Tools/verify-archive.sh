#!/bin/bash
# Proves what is inside an Autark release archive: the app, the widgets extension and the share extension with their bundle IDs,
# version and build number, the app's own phone interface, the privacy manifest, the embedded core framework, and (if the archive
# is signed) the entitlements. The runner target must NOT be inside.
# usage: verify-archive.sh <path.xcarchive> <build number> <marketing version> [--require-entitlements]
set -uo pipefail
ARCHIVE=${1:?archive}; BUILD=${2:?build}; VERSION=${3:?version}; REQUIRE=${4:-}
APP="$ARCHIVE/Products/Applications/Autark.app"
GROUP=group.com.teydralab.autark
fail=0
out() { echo "$*" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }
bad() { echo "::error::$*"; fail=1; }
pl() { /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null || echo "?"; }
[ -d "$APP" ] || { echo "::error::no Autark.app in the archive"; find "$ARCHIVE/Products" -maxdepth 3 | head -20; exit 1; }

out "### Release archive (Release, generic iOS device)"
out ""
out "| bundle | bundle ID | version (build) | min iOS | App Group | Push | non-exempt encryption |"
out "|---|---|---|---|---|---|---|"
check() { # dir, expected id, expected aps-environment
  local dir=$1 want=$2 push=$3 id ver build minos ents grp aps
  id=$(pl "$dir/Info.plist" CFBundleIdentifier); ver=$(pl "$dir/Info.plist" CFBundleShortVersionString)
  build=$(pl "$dir/Info.plist" CFBundleVersion); minos=$(pl "$dir/Info.plist" MinimumOSVersion)
  [ "$id" = "$want" ] || bad "$(basename "$dir"): bundle ID is '$id', expected '$want'"
  [ "$ver" = "$VERSION" ] || bad "$(basename "$dir"): version is '$ver', expected '$VERSION'"
  [ "$build" = "$BUILD" ] || bad "$(basename "$dir"): build is '$build', expected '$BUILD'"
  ents=$(codesign -d --entitlements :- "$dir" 2>/dev/null || true)
  grp=no
  printf '%s' "$ents" | grep -q "$GROUP" && grp=yes
  aps=$(printf '%s' "$ents" | plutil -extract aps-environment raw -o - - 2>/dev/null) || aps=none
  enc=$(pl "$dir/Info.plist" ITSAppUsesNonExemptEncryption)
  [ "$enc" = false ] || bad "$(basename "$dir"): ITSAppUsesNonExemptEncryption is '$enc', expected false (else App Store Connect holds every build for the export question)"
  out "| $(basename "$dir") | $id | $ver ($build) | $minos | $grp | $aps | $enc |"
  # Push for one thing, Apple's call screen for an agent's call: the app claims it, for production, and no extension does.
  # An unsigned archive has no entitlements to read.
  [ "$aps" = "$push" ] || { [ "$aps" = none ] && [ "$REQUIRE" != "--require-entitlements" ]; } \
    || bad "$(basename "$dir"): aps-environment is '$aps', expected '$push' (the profile must allow Push: SIGNING.md)"
  if [ "$REQUIRE" = "--require-entitlements" ]; then
    [ "$grp" = yes ] || bad "$(basename "$dir"): the App Group entitlement is missing in the archive"
  fi
}
check "$APP" com.teydralab.autark production
[ -d "$APP/PlugIns/AutarkWidgets.appex" ] && check "$APP/PlugIns/AutarkWidgets.appex" com.teydralab.autark.widgets none || bad "the widgets extension (PlugIns/AutarkWidgets.appex) is not in the app"
[ -d "$APP/PlugIns/AutarkShare.appex" ] && check "$APP/PlugIns/AutarkShare.appex" com.teydralab.autark.share none || bad "the share extension (PlugIns/AutarkShare.appex) is not in the app"
# iOS starts the app for one reason only, and ordinary notices by push stay off
[ "$(pl "$APP/Info.plist" UIBackgroundModes:0)" = voip ] && [ "$(pl "$APP/Info.plist" UIBackgroundModes:1)" = "?" ] \
  && out "- background mode: voip, no other" || bad "UIBackgroundModes must be exactly [voip]"
[ "$(pl "$APP/Info.plist" AutarkPushEnabled)" = false ] && out "- ordinary notices by push: off" || bad "AutarkPushEnabled must be false"
out ""
n=$(find "$APP/PlugIns" -maxdepth 1 -name '*.appex' | wc -l | tr -d ' ')
[ "$n" = 2 ] || bad "expected exactly 2 extensions in PlugIns, found $n"
[ -f "$APP/ui/index.html" ] && [ -f "$APP/ui/ui.json" ] && out "- phone interface inside the app: ui/index.html, ui/ui.json ($(find "$APP/ui" -type f | wc -l | tr -d ' ') files)" || bad "the app's phone interface (ui/index.html, ui/ui.json) is not in the app"
if bash "$(dirname "$0")/verify-store-ui.sh" "$APP/ui"; then
  out "- Store UI profile: no bundled Firebase feedback transport or receiver"
else bad "the packaged interface did not pass the Store UI profile check"; fi
if [ -f "$APP/PrivacyInfo.xcprivacy" ]; then
  plutil -lint "$APP/PrivacyInfo.xcprivacy" >/dev/null || bad "PrivacyInfo.xcprivacy is not a valid plist"
  out "- privacy manifest: valid plist; disclosure values require a separate release review"
else bad "PrivacyInfo.xcprivacy is not in the app"; fi
# Privacy report: every manifest the archive ships (app, extensions, frameworks) with its values, for the release review.
out ""
out "Privacy manifests in the archive ($(find "$ARCHIVE" -name '*.xcprivacy' | wc -l | tr -d ' ')):"
while IFS= read -r -d '' manifest; do
  out ""
  out "${manifest#"$ARCHIVE/"}"
  out '```'
  plutil -p "$manifest" 2>&1 | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" || bad "could not read $manifest"
  out '```'
done < <(find "$ARCHIVE" -name '*.xcprivacy' -print0 | sort -z)
# Variant B (apps/ios/app-store/privacy-labels.md): the app's manifest declares exactly one collected data type - Device ID, not linked,
# no tracking, purpose App Functionality - and no tracking. Beside it only WebRTC's own manifest may ship (the direct connection, the
# app's one package), and only while it declares no collected data and no tracking. Anything else needs a new privacy review.
RTC="$APP/Frameworks/WebRTC.framework/PrivacyInfo.xcprivacy"
nman=$(find "$ARCHIVE" -name '*.xcprivacy' | wc -l | tr -d ' ')
while IFS= read -r -d '' manifest; do
  [ "$manifest" = "$APP/PrivacyInfo.xcprivacy" ] || [ "$manifest" = "$RTC" ] || bad "a privacy manifest nobody reviewed is in the archive: ${manifest#"$ARCHIVE/"}"
done < <(find "$ARCHIVE" -name '*.xcprivacy' -print0)
if [ -d "$APP/Frameworks/WebRTC.framework" ]; then
  rtc() { /usr/libexec/PlistBuddy -c "Print :$1" "$RTC" 2>/dev/null || echo "<absent>"; }
  if [ ! -f "$RTC" ]; then bad "WebRTC.framework ships without its privacy manifest"
  elif [ "$(rtc NSPrivacyTracking)" != false ] || [ "$(rtc NSPrivacyCollectedDataTypes:0)" != "<absent>" ] || [ "$(rtc NSPrivacyTrackingDomains:0)" != "<absent>" ]; then
    bad "WebRTC's privacy manifest now declares collected data or tracking: the label needs a new privacy review"
  else out "- WebRTC's own privacy manifest: no collected data, no tracking"; fi
fi
M="$APP/PrivacyInfo.xcprivacy"
if [ -f "$M" ]; then
  pv() { /usr/libexec/PlistBuddy -c "Print :$1" "$M" 2>/dev/null || echo "<absent>"; }
  [ "$(pv NSPrivacyTracking)" = false ] || bad "privacy manifest: NSPrivacyTracking is not false"
  [ "$(pv NSPrivacyCollectedDataTypes:0:NSPrivacyCollectedDataType)" = NSPrivacyCollectedDataTypeDeviceID ] || bad "privacy manifest: the collected data type is not Device ID"
  [ "$(pv NSPrivacyCollectedDataTypes:1)" = "<absent>" ] || bad "privacy manifest: more than one collected data type"
  [ "$(pv NSPrivacyCollectedDataTypes:0:NSPrivacyCollectedDataTypeLinked)" = false ] || bad "privacy manifest: Device ID is not marked as not linked"
  [ "$(pv NSPrivacyCollectedDataTypes:0:NSPrivacyCollectedDataTypeTracking)" = false ] || bad "privacy manifest: Device ID is not marked as no tracking"
  [ "$(pv NSPrivacyCollectedDataTypes:0:NSPrivacyCollectedDataTypePurposes:0)" = NSPrivacyCollectedDataTypePurposeAppFunctionality ] || bad "privacy manifest: the purpose is not App Functionality"
  [ "$(pv NSPrivacyCollectedDataTypes:0:NSPrivacyCollectedDataTypePurposes:1)" = "<absent>" ] || bad "privacy manifest: more than one purpose"
  out "- privacy manifest matches variant B: Device ID, not linked, no tracking, App Functionality ($nman manifest in the archive)"
fi
out ""
# App Store build: the interface is never fetched (APP_STORE, Guideline 2.5.2) - neither the update address nor a key of the interface is in any binary
hits=$(for b in "$APP/Autark" "$APP/Frameworks/AutarkCore.framework/AutarkCore"; do [ -f "$b" ] && strings -a "$b" | grep -E 'releases/latest/download|LdtLJGLSC54dj8bV|Haes-56_0BQE7NuB' ; done)
[ -z "$hits" ] && out "- interface updates: none in this build (no update address, no interface key in the binaries)" || bad "the binaries still carry the interface update (APP_STORE not set for Release?): $(echo "$hits" | head -3 | tr '\n' ' ')"
[ -d "$APP/Frameworks/AutarkCore.framework" ] && out "- embedded framework: AutarkCore.framework" || bad "AutarkCore.framework is not embedded"
[ "$(pl "$APP/Info.plist" UIDeviceFamily:0)" = 1 ] && out "- device family: iPhone only" || out "- device family: $(pl "$APP/Info.plist" UIDeviceFamily:0) (expected iPhone = 1)"
[ "$(pl "$APP/Info.plist" DTPlatformName)" = iphoneos ] && out "- platform: iphoneos (device build, not Simulator)" || bad "the archive is not an iphoneos build (DTPlatformName=$(pl "$APP/Info.plist" DTPlatformName))"
if find "$ARCHIVE" -iname '*Runner*' -o -iname '*E2E*' | grep -q .; then bad "a test/runner bundle is inside the archive"; else out "- no runner or E2E bundle inside"; fi
# Inspect every shipped Mach-O, including nested frameworks and extensions, not just bundle names.
# Runner's Swift type metadata and wire preamble plus the rejected Darwin notifications/getters
# are forbidden: never obfuscate or rename them to pass this check.
while IFS= read -r -d '' binary; do
  if file -b "$binary" | grep -q 'Mach-O'; then
    if ! strings -a "$binary" > "$TMPDIR/autark-archive-strings-$$"; then
      bad "could not inspect $binary"
    elif grep -E 'Runner(Lock|Wire|Session|Request|FrameReader)|ATKRUN1|com[.]apple[.]springboard[.](lockstate|lockcomplete|hasBlankedScreen)|isScreenLocked|screenLocked|SBGetScreenLockStatus' "$TMPDIR/autark-archive-strings-$$" >/dev/null; then
      bad "runner or private lock-status API present in $binary"
    fi
    if grep -Eq 'DictationView|Dictate(Control)?Intent|AutarkDictateControl|com[.]teydralab[.]autark[.]control[.]dictate' "$TMPDIR/autark-archive-strings-$$"; then
      bad "the Store archive still includes native dictation in $binary"
    fi
    if grep -F -e 'firestore.googleapis.com' -e 'autark-feedback-7' -e 'firebaseio.com' -e 'identitytoolkit.googleapis.com' \
         -e 'securetoken.googleapis.com' -e 'firebaseinstallations.googleapis.com' "$TMPDIR/autark-archive-strings-$$" >/dev/null; then
      bad "the Store archive still embeds a Firebase feedback endpoint or receiver in $binary"
    fi
  fi
done < <(find "$APP" -type f -print0)
rm -f "$TMPDIR/autark-archive-strings-$$"
out "- shipping Mach-O scan completed (runner, lock-status and native dictation markers)"
# "Talk to Autark" (Vocal Shortcuts) is the one voice feature of the Store build: its action and the reason it gives for the microphone
if [ -f "$APP/Autark" ] && strings -a "$APP/Autark" | grep -F 'TalkIntent' >/dev/null && pl "$APP/Info.plist" NSMicrophoneUsageDescription | grep -F 'Hey Autark' >/dev/null; then
  out "- \"Talk to Autark\" is in the app, and the microphone text names it"
else
  bad "\"Talk to Autark\" or its microphone text is missing in the app"
fi
# without this mark iOS gives the action no microphone while the app is closed
if python3 -I - "$APP/Metadata.appintents/extract.actionsdata" <<'PY'
import json, sys
action = json.load(open(sys.argv[1]))["actions"]["TalkIntent"]
sys.exit("audiorecording" not in json.dumps([action.get("systemProtocols"), action.get("systemProtocolMetadata")]).lower())
PY
then
  out "- iOS knows \"Talk to Autark\" as a recording action"
else
  bad "\"Talk to Autark\" is not marked as a recording action in the app's metadata"
fi
# Apple refuses a build whose actions name its own products in a title or description (90626, seen for "siri" and "iphone"), and says
# so only some minutes after the upload has succeeded. "ipad" is of the same kind.
if python3 -I - "$APP" <<'PY'
import json, pathlib, re, sys
app = pathlib.Path(sys.argv[1])
texts, bad = 0, []
def strings(value):
    if isinstance(value, str): yield value
    elif isinstance(value, dict):
        for part in value.values(): yield from strings(part)
    elif isinstance(value, list):
        for part in value: yield from strings(part)
def walk(value, where):
    global texts
    if isinstance(value, dict):
        for key, part in value.items():
            if re.search("title|description", key, re.I):
                for text in strings(part):
                    texts += 1
                    bad.extend(f'{where}: "{text}" contains "{word}"' for word in ("siri", "iphone", "ipad") if word in text.lower())
            else: walk(part, f"{where}.{key}")
    elif isinstance(value, list):
        for part in value: walk(part, where)
files = sorted(app.rglob("extract.actionsdata"))
for file in files:
    walk(json.loads(file.read_text())["actions"], str(file.relative_to(app).parent))
talk = json.dumps(json.loads((app / "Metadata.appintents/extract.actionsdata").read_text())["actions"]["TalkIntent"])
if "sends it to Autark" not in talk: bad.append("the description of TalkIntent was not found, so this check reads nothing")
print("\n".join(bad) or f"{texts} titles and descriptions in {len(files)} files")
sys.exit(bool(bad))
PY
then
  out "- no title or description of an action names Siri, iPhone or iPad"
else
  bad "a title or description of an action would make Apple refuse the build (90626), see the lines above"
fi
if [ -f "$APP/Autark" ] && strings -a "$APP/Autark" | grep -F '__AUTARK_IOS_STORE_TEXT_ONLY__' >/dev/null \
   && grep -a -r -F -q '__AUTARK_IOS_STORE_TEXT_ONLY__' "$APP/ui"; then
  out "- Store voice restriction (calls only: no dictation, no recording) flag present in native shell and bundled interface"
else
  bad "Store voice restriction flag missing in native shell or bundled interface"
fi
out "- archive size: $(du -sh "$ARCHIVE" | cut -f1); signature: $(codesign -dv "$APP" 2>&1 | grep -E '^(Signature|Authority|TeamIdentifier)=' | tr '\n' ' ' || true)"
out ""
out "Entitlements of the app as archived:"
out '```'
codesign -d --entitlements :- "$APP" 2>/dev/null | plutil -convert xml1 -o - - 2>/dev/null | grep -E '<key>|<string>|<true/>' | sed -E 's/^[[:space:]]+//' | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" || out "(none: the archive is unsigned)"
out '```'
exit $fail