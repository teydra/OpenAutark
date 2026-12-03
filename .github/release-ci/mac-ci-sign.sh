#!/bin/bash
# Manual-only helper. Caller must first verify and unpack the intended app into
# $RUNNER_TEMP/mac-ci-sign/Autark.app in a fresh private (0700) directory.
# Trusted main checkout required. One invocation only; never resume old outputs.
# Environment for this invocation only: RUNNER_TEMP, GITHUB_WORKSPACE,
# DEVELOPER_ID_P12_BASE64, DEVELOPER_ID_P12_PASSWORD, APPLE_TEAM_ID,
# ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8_BASE64; optional NOTARY_TIMEOUT.
# Output: $RUNNER_TEMP/mac-ci-sign/out/Autark.dmg. No publication.
set -euo pipefail
set +x
umask 077
: "${RUNNER_TEMP:?}" "${GITHUB_WORKSPACE:?}" "${DEVELOPER_ID_P12_BASE64:?}" "${DEVELOPER_ID_P12_PASSWORD:?}" "${APPLE_TEAM_ID:?}" "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_KEY_P8_BASE64:?}"
WORK="$RUNNER_TEMP/mac-ci-sign"
APP="$WORK/Autark.app"
ENT="$GITHUB_WORKSPACE/apps/desktop/assets/entitlements.mac.plist"
OUT="$WORK/out"
[ -d "$APP" ] && [ ! -L "$WORK" ] && [ ! -L "$APP" ] && [ -f "$ENT" ]
[ "$(stat -f %Lp "$WORK")" = 700 ]
[ ! -e "$OUT" ]
mkdir "$OUT"
PRIVATE="$(mktemp -d "$RUNNER_TEMP/mac-sign-private.XXXXXXXX")"
KEYCHAIN="$PRIVATE/sign.keychain-db"
cleanup() {
  security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || true
  rm -rf "$PRIVATE"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
plutil -lint "$ENT"
if grep -Eq 'disable-library-validation|get-task-allow' "$ENT"; then echo 'Forbidden entitlements' >&2; exit 1; fi
pw="$(openssl rand -hex 24)"
printf '%s' "$DEVELOPER_ID_P12_BASE64" | base64 -D > "$PRIVATE/cert.p12"
printf '%s' "$ASC_KEY_P8_BASE64" | base64 -D > "$PRIVATE/key.p8"
unset DEVELOPER_ID_P12_BASE64 ASC_KEY_P8_BASE64
security create-keychain -p "$pw" "$KEYCHAIN"
security set-keychain-settings -lut 7200 "$KEYCHAIN"
security unlock-keychain -p "$pw" "$KEYCHAIN"
security import "$PRIVATE/cert.p12" -k "$KEYCHAIN" -P "$DEVELOPER_ID_P12_PASSWORD" -T /usr/bin/codesign >/dev/null
unset DEVELOPER_ID_P12_PASSWORD
rm -f "$PRIVATE/cert.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pw" "$KEYCHAIN" >/dev/null
unset pw
security find-identity -v -p codesigning "$KEYCHAIN" > "$PRIVATE/identities"
identity="$(grep -F "($APPLE_TEAM_ID)" "$PRIVATE/identities" | grep 'Developer ID Application:' | awk '{print $2}')"
[ "$(printf '%s\n' "$identity" | grep -Ec '^[A-F0-9]{40}$')" = 1 ]
sign() { codesign --force --options runtime --timestamp --keychain "$KEYCHAIN" --sign "$identity" "$@"; }
# The historical helper signs loose Mach-O first, frameworks, helper apps, then root.
find "$APP" -type f -print > "$PRIVATE/files"
while IFS= read -r f; do
  case "$(file -b "$f")" in *Mach-O*) ;; *) continue ;; esac
  case "$f" in */Contents/MacOS/*) continue ;; *.framework/Versions/A/*) fw="${f%%.framework/Versions/A/*}"; [ "$f" != "$fw.framework/Versions/A/$(basename "$fw")" ] || continue ;; esac
  case "$(file -b "$f")" in *executable*) sign --preserve-metadata=identifier --entitlements "$ENT" "$f" ;; *) sign --preserve-metadata=identifier "$f" ;; esac
done < "$PRIVATE/files"
for fw in "$APP"/Contents/Frameworks/*.framework; do [ ! -d "$fw" ] || sign "$fw"; done
for helper in "$APP"/Contents/Frameworks/*.app; do [ ! -d "$helper" ] || sign --entitlements "$ENT" "$helper"; done
sign --entitlements "$ENT" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
while IFS= read -r f; do
  case "$(file -b "$f")" in *Mach-O*) ;; *) continue ;; esac
  d="$(codesign -dvv "$f" 2>&1)"
  printf '%s\n' "$d" | grep -Fx "TeamIdentifier=$APPLE_TEAM_ID" >/dev/null
  printf '%s\n' "$d" | grep -Eq 'flags=0x[0-9a-f]+\([^)]*runtime'
  printf '%s\n' "$d" | grep -q '^Timestamp='
  codesign --verify --strict "$f"
done < "$PRIVATE/files"
notarize() {
  xcrun notarytool submit "$1" --key "$PRIVATE/key.p8" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID" --wait --timeout "${NOTARY_TIMEOUT:-30m}" --output-format json > "$PRIVATE/result.json"
  python3 -c 'import json,sys; assert json.load(open(sys.argv[1])).get("status") == "Accepted", "Notarization not accepted"' "$PRIVATE/result.json"
}
gatekeeper() {
  spctl "$@" 2>&1 | tee "$PRIVATE/spctl.txt"
  grep -q 'accepted' "$PRIVATE/spctl.txt"
  grep -q 'source=Notarized Developer ID' "$PRIVATE/spctl.txt"
}
ditto -c -k --keepParent "$APP" "$PRIVATE/app.zip"
notarize "$PRIVATE/app.zip"
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
codesign --verify --deep --strict "$APP"
gatekeeper -a -vv "$APP"
mkdir "$PRIVATE/dmg-content"
ditto "$APP" "$PRIVATE/dmg-content/Autark.app"
ln -s /Applications "$PRIVATE/dmg-content/Applications"
hdiutil create -volname Autark -srcfolder "$PRIVATE/dmg-content" -format UDZO "$OUT/Autark.dmg"
codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$identity" "$OUT/Autark.dmg"
codesign --verify --verbose=2 "$OUT/Autark.dmg"
notarize "$OUT/Autark.dmg"
xcrun stapler staple "$OUT/Autark.dmg"
xcrun stapler validate "$OUT/Autark.dmg"
hdiutil verify "$OUT/Autark.dmg"
gatekeeper -a -vv -t open --context context:primary-signature "$OUT/Autark.dmg"
echo 'App and DMG checks passed; no release was made.'
