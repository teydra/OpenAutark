#!/bin/bash
# Manual-only helper. Caller must first verify and unpack the intended app into
# $RUNNER_TEMP/mac-ci-sign/Autark.app in a fresh private (0700) directory.
# Use a dedicated macOS runner and a trusted, pinned checkout; verify the app
# archive digest/provenance before providing secrets. Use a clean shell/PATH.
# One invocation only; don't upload out/ unless this step succeeds.
# Environment for this invocation only: RUNNER_TEMP, GITHUB_WORKSPACE,
# DEVELOPER_ID_P12_BASE64, DEVELOPER_ID_P12_PASSWORD, APPLE_TEAM_ID,
# ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8_BASE64; optional NOTARY_TIMEOUT.
# Output: $RUNNER_TEMP/mac-ci-sign/out/Autark.dmg. No publication.
set +x
set -euo pipefail
umask 077
: "${RUNNER_TEMP:?}" "${GITHUB_WORKSPACE:?}" "${DEVELOPER_ID_P12_BASE64:?}" "${DEVELOPER_ID_P12_PASSWORD:?}" "${APPLE_TEAM_ID:?}" "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_KEY_P8_BASE64:?}"
# Don't pass the encoded credentials to unrelated child processes.
unset p12_b64 p12_password p8_b64
p12_b64="$DEVELOPER_ID_P12_BASE64"
p12_password="$DEVELOPER_ID_P12_PASSWORD"
p8_b64="$ASC_KEY_P8_BASE64"
unset DEVELOPER_ID_P12_BASE64 DEVELOPER_ID_P12_PASSWORD ASC_KEY_P8_BASE64
export LC_ALL=C
case "$RUNNER_TEMP" in /*) ;; *) echo 'RUNNER_TEMP must be absolute' >&2; exit 1 ;; esac
case "$GITHUB_WORKSPACE" in /*) ;; *) echo 'GITHUB_WORKSPACE must be absolute' >&2; exit 1 ;; esac
WORK="$RUNNER_TEMP/mac-ci-sign"
APP="$WORK/Autark.app"
ENT="$GITHUB_WORKSPACE/apps/desktop/assets/entitlements.mac.plist"
OUT="$WORK/out"
if [ ! -d "$WORK" ] || [ -L "$WORK" ] || [ ! -O "$WORK" ] ||
   [ "$(stat -f %Lp "$WORK")" != 700 ] ||
   [ ! -d "$APP" ] || [ -L "$APP" ] || [ ! -O "$APP" ] ||
   [ ! -f "$ENT" ] || [ -L "$ENT" ] || [ -e "$OUT" ] || [ -L "$OUT" ]; then
  echo 'Expected a fresh private work directory, verified app, and trusted entitlements' >&2
  exit 1
fi
# Do not change global Gatekeeper policy on behalf of this helper.
status="$(spctl --status 2>&1)"
printf '%s\n' "$status"
[ "$status" = 'assessments enabled' ] || { echo 'Gatekeeper assessments must be enabled' >&2; exit 1; }

# Emit only fixed stage names and numeric exit statuses. Raw command
# diagnostics could contain paths, identity details or arguments.
keychain_stage() {
  local stage="$1" rc
  shift
  printf 'KEYCHAIN stage=%s status=begin\n' "$stage" >&2
  if "$@" 2>/dev/null; then
    printf 'KEYCHAIN stage=%s status=ok\n' "$stage" >&2
    return 0
  else
    rc=$?
    printf 'KEYCHAIN stage=%s status=failed exit=%d\n' "$stage" "$rc" >&2
    return "$rc"
  fi
}
PRIVATE=
KEYCHAIN=
MOUNT=
PREV_KEYCHAINS=()
SEARCH_LIST_SET=0
cleanup() {
  local rc=$? failed=0 mount_dev private_dev
  trap - EXIT
  trap '' HUP INT TERM
  # Put the user search list back exactly as it was before the temporary keychain was added.
  if [ "$SEARCH_LIST_SET" = 1 ]; then
    keychain_stage restore-search-list security list-keychains -d user -s ${PREV_KEYCHAINS[@]+"${PREV_KEYCHAINS[@]}"} >/dev/null || failed=1
  fi
  if [ -n "$KEYCHAIN" ] && [ -e "$KEYCHAIN" ]; then
    security delete-keychain "$KEYCHAIN" || { echo 'Temporary keychain cleanup failed' >&2; failed=1; }
  fi
  if [ -n "$PRIVATE" ]; then
    rm -f "$PRIVATE/cert.p12" "$PRIVATE/key.p8" || failed=1
    if [ -n "$MOUNT" ]; then
      if ! mount_dev="$(stat -f %d "$MOUNT")" || ! private_dev="$(stat -f %d "$PRIVATE")"; then
        echo 'Cannot determine mount state; not traversing mount during cleanup' >&2
        exit 1
      fi
      if [ "$mount_dev" != "$private_dev" ]; then
        hdiutil detach "$MOUNT" || hdiutil detach -force "$MOUNT" || {
          echo 'DMG detach failed; not traversing mount during cleanup' >&2
          exit 1
        }
      fi
    fi
    rm -rf "$PRIVATE" || failed=1
  fi
  if [ "$failed" -ne 0 ]; then exit 1; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
PRIVATE="$(mktemp -d "$RUNNER_TEMP/mac-sign-private.XXXXXXXX")"
KEYCHAIN="$PRIVATE/sign.keychain-db"
plutil -lint "$ENT"
if grep -Eq 'disable-library-validation|get-task-allow' "$ENT"; then echo 'Forbidden entitlements' >&2; exit 1; fi
pw="$(openssl rand -hex 24)"
printf '%s' "$p12_b64" | base64 --decode > "$PRIVATE/cert.p12"
unset p12_b64
printf '%s' "$p8_b64" | base64 --decode > "$PRIVATE/key.p8"
unset p8_b64
keychain_stage create security create-keychain -p "$pw" "$KEYCHAIN" >/dev/null
keychain_stage settings security set-keychain-settings -lut 7200 "$KEYCHAIN" >/dev/null
keychain_stage unlock security unlock-keychain -p "$pw" "$KEYCHAIN" >/dev/null
# codesign finds the private key only through the user search list, even with --keychain
# (run 47149052456: every keychain stage ok, then "The specified item could not be found in
# the keychain"). Put the temporary keychain first for this run, keep the previous entries
# behind it, and restore the previous list in cleanup - as apps/ios/Tools/testflight_signing.py does.
keychain_stage read-search-list security list-keychains -d user > "$PRIVATE/search-list"
while IFS= read -r entry; do
  entry="${entry#"${entry%%[![:space:]]*}"}"
  entry="${entry%\"}"
  entry="${entry#\"}"
  [ -z "$entry" ] || PREV_KEYCHAINS+=("$entry")
done < "$PRIVATE/search-list"
rm -f "$PRIVATE/search-list"
SEARCH_LIST_SET=1
keychain_stage set-search-list security list-keychains -d user -s "$KEYCHAIN" ${PREV_KEYCHAINS[@]+"${PREV_KEYCHAINS[@]}"} >/dev/null
keychain_stage import-p12 security import "$PRIVATE/cert.p12" -k "$KEYCHAIN" -P "$p12_password" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
unset p12_password
rm -f "$PRIVATE/cert.p12"
# Same Apple intermediate as the proven baseline.
curl -fsSL --retry 3 https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer -o "$PRIVATE/DeveloperIDG2CA.cer"
if ! keychain_stage import-intermediate security import "$PRIVATE/DeveloperIDG2CA.cer" -k "$KEYCHAIN" >/dev/null; then
  echo 'Intermediate import did not succeed (may already be present); requiring a valid signing identity' >&2
fi
keychain_stage set-partition-list security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pw" "$KEYCHAIN" >/dev/null
unset pw
keychain_stage list-identities security find-identity -v -p codesigning "$KEYCHAIN" > "$PRIVATE/identities"
select_identity() {
  local candidate
  candidate="$(grep -F "($APPLE_TEAM_ID)" "$PRIVATE/identities" | grep 'Developer ID Application:' | awk '{print $2}')" || return
  [[ "$candidate" =~ ^[A-F0-9]{40}$ ]] || return
  printf '%s\n' "$candidate"
}
identity="$(keychain_stage select-developer-id select_identity)"
sign() { codesign --force --options runtime --timestamp --keychain "$KEYCHAIN" --sign "$identity" "$@"; }
# The historical helper signs loose Mach-O first, frameworks, helper apps, then root.
find "$APP" -type f -print0 > "$PRIVATE/files"
while IFS= read -r -d '' f; do
  kind="$(file -b "$f")"
  case "$kind" in *Mach-O*) ;; *) continue ;; esac
  case "$f" in */Contents/MacOS/*) continue ;; *.framework/Versions/A/*) fw="${f%%.framework/Versions/A/*}"; [ "$f" != "$fw.framework/Versions/A/$(basename "$fw")" ] || continue ;; esac
  case "$kind" in *executable*) sign --preserve-metadata=identifier --entitlements "$ENT" "$f" ;; *) sign --preserve-metadata=identifier "$f" ;; esac
done < "$PRIVATE/files"
for fw in "$APP"/Contents/Frameworks/*.framework; do [ ! -d "$fw" ] || sign "$fw"; done
for helper in "$APP"/Contents/Frameworks/*.app; do [ ! -d "$helper" ] || sign --entitlements "$ENT" "$helper"; done
sign --entitlements "$ENT" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
while IFS= read -r -d '' f; do
  kind="$(file -b "$f")"
  case "$kind" in *Mach-O*) ;; *) continue ;; esac
  d="$(codesign -dvv "$f" 2>&1)"
  printf '%s\n' "$d" | grep -Fx "TeamIdentifier=$APPLE_TEAM_ID" >/dev/null
  printf '%s\n' "$d" | grep -Eq 'flags=0x[0-9a-f]+\([^)]*runtime'
  printf '%s\n' "$d" | grep -q '^Timestamp='
  codesign --verify --strict --all-architectures "$f"
done < "$PRIVATE/files"
notary_json() {
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2]) or "")' "$1" "$2"
}
notarize() {
  local file="$1" label="$2" id status
  local auth=(--key "$PRIVATE/key.p8" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID")
  xcrun notarytool submit "$file" "${auth[@]}" --output-format json > "$PRIVATE/$label-submit.json"
  id="$(notary_json "$PRIVATE/$label-submit.json" id)"
  [ -n "$id" ]
  printf 'NOTARY %s submission=%s\n' "$label" "$id"
  xcrun notarytool wait "$id" "${auth[@]}" --timeout "${NOTARY_TIMEOUT:-30m}" --output-format json > "$PRIVATE/$label-wait.json" || true
  xcrun notarytool info "$id" "${auth[@]}" --output-format json > "$PRIVATE/$label-info.json"
  status="$(notary_json "$PRIVATE/$label-info.json" status)"
  printf 'NOTARY %s submission=%s status=%s\n' "$label" "$id" "$status"
  [ "$status" = Accepted ]
}
gatekeeper() {
  spctl "$@" 2>&1 | tee "$PRIVATE/spctl.txt"
  grep -q 'accepted' "$PRIVATE/spctl.txt"
  grep -q 'source=Notarized Developer ID' "$PRIVATE/spctl.txt"
}
ditto -c -k --keepParent "$APP" "$PRIVATE/app.zip"
notarize "$PRIVATE/app.zip" app
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
codesign --verify --deep --strict "$APP"
gatekeeper -a -vv "$APP"
mkdir "$PRIVATE/dmg-content"
ditto "$APP" "$PRIVATE/dmg-content/Autark.app"
ln -s /Applications "$PRIVATE/dmg-content/Applications"
DMG="$PRIVATE/Autark.dmg"
hdiutil create -volname Autark -srcfolder "$PRIVATE/dmg-content" -format UDZO "$DMG"
codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$identity" "$DMG"
codesign --verify --verbose=2 "$DMG"
notarize "$DMG" dmg
rm -f "$PRIVATE/key.p8"
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"
hdiutil verify "$DMG"
gatekeeper -a -vv -t open --context context:primary-signature "$DMG"
mkdir "$PRIVATE/final-mnt"
MOUNT="$PRIVATE/final-mnt"
hdiutil attach "$DMG" -readonly -nobrowse -noautoopen -mountpoint "$MOUNT"
[ -d "$MOUNT/Autark.app" ] && [ ! -L "$MOUNT/Autark.app" ] || exit 1
ditto "$MOUNT/Autark.app" "$PRIVATE/final-app/Autark.app"
hdiutil detach "$MOUNT"
MOUNT=
FINAL_APP="$PRIVATE/final-app/Autark.app"
xattr -r -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;" "$FINAL_APP"
codesign --verify --deep --strict --verbose=2 "$FINAL_APP"
xcrun stapler validate "$FINAL_APP"
gatekeeper -a -vv "$FINAL_APP"
# BEGIN tagless outputs (only with MAC_TAGLESS_OUTPUTS=1, set by the tagless staging job; the manual flow never sets it)
ZIPFILE=
if [ "${MAC_TAGLESS_OUTPUTS:-}" = 1 ]; then
  : "${MAC_TAGLESS_VERSION:?}"
  case "$MAC_TAGLESS_VERSION" in ''|*[!0-9.]*) echo 'Invalid MAC_TAGLESS_VERSION' >&2; exit 1 ;; esac
  plist_version() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$1/Contents/Info.plist"; }
  cdhash() { codesign -dvv "$1" 2>&1 | sed -n 's/^CDHash=//p'; }
  # The update ZIP carries the very same stapled app that went into the DMG: never rebuilt, never re-signed.
  ZIPFILE="$PRIVATE/autark-mac-universal.zip"
  ditto -c -k --norsrc --keepParent "$APP" "$ZIPFILE"
  mkdir "$PRIVATE/zip-check"
  ditto -x -k "$ZIPFILE" "$PRIVATE/zip-check"
  ZAPP="$PRIVATE/zip-check/Autark.app"
  [ -d "$ZAPP" ] && [ ! -L "$ZAPP" ] || { echo 'Update ZIP does not hold exactly Autark.app' >&2; exit 1; }
  [ "$(find "$PRIVATE/zip-check" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" = 1 ] || { echo 'Update ZIP holds more than Autark.app' >&2; exit 1; }
  codesign --verify --deep --strict --verbose=2 "$ZAPP"
  xcrun stapler validate "$ZAPP"
  gatekeeper -a -vv "$ZAPP"
  app_hash="$(cdhash "$APP")"
  [ -n "$app_hash" ] && [ "$app_hash" = "$(cdhash "$ZAPP")" ] && [ "$app_hash" = "$(cdhash "$FINAL_APP")" ] || { echo 'ZIP and DMG do not hold the same signed app' >&2; exit 1; }
  for checked in "$APP" "$ZAPP" "$FINAL_APP"; do
    [ "$(plist_version "$checked")" = "$MAC_TAGLESS_VERSION" ] || { echo 'Unexpected app version' >&2; exit 1; }
  done
  archs="$(lipo -archs "$ZAPP/Contents/MacOS/Autark")"
  case " $archs " in *' arm64 '*) ;; *) echo 'Missing arm64 slice' >&2; exit 1 ;; esac
  case " $archs " in *' x86_64 '*) ;; *) echo 'Missing x86_64 slice' >&2; exit 1 ;; esac
  rm -rf "$PRIVATE/zip-check"
  shasum -a 256 "$ZIPFILE"
fi
# END tagless outputs
# Do not expose a failed or unchecked image in out/.
shasum -a 256 "$DMG"
mkdir "$OUT"
mv "$DMG" "$OUT/Autark.dmg"
# BEGIN tagless outputs
if [ -n "$ZIPFILE" ]; then mv "$ZIPFILE" "$OUT/autark-mac-universal.zip"; fi
# END tagless outputs
echo 'App and DMG checks passed; no release was made.'
