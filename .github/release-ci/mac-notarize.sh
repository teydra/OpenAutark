#!/usr/bin/env bash
# Owns: signing the already released universal Mac app with Developer ID (inside out, hardened runtime, secure timestamp),
#       notarizing and stapling the app and a DMG built on the released DMG's own layout, and checking both with Gatekeeper.
# Never: rebuilds the app, uses the ad-hoc entitlements, prints a secret, or writes to a release.
# Steps (one argument each, run in this order on a macOS runner): fetch | keychain | sign | smoke | app | dmg | verify | feedzip | cleanup
# Written for the bash 3.2 of macOS.
set -euo pipefail

WORK="${RUNNER_TEMP:?}/mac-notarize"
LOG="$WORK/log"
OUT="$WORK/out"
APP="$WORK/app/Autark.app"
KEYCHAIN="$WORK/sign.keychain-db"
KEYFILE="$WORK/AuthKey.p8"
ENT="$GITHUB_WORKSPACE/apps/desktop/assets/entitlements.mac.plist" # never entitlements.mac.adhoc.plist
mkdir -p "$WORK" "$LOG" "$OUT"

say() { printf '\n### %s\n' "$*"; }
identity() { cat "$WORK/identity"; }
sign() { codesign --force --options runtime --timestamp --keychain "$KEYCHAIN" --sign "$(identity)" "$@"; }
is_macho() { case "$(file -b "$1")" in *Mach-O*) return 0 ;; *) return 1 ;; esac; }
macho_list() { find "$APP" -type f -print | while IFS= read -r f; do if is_macho "$f"; then printf '%s\n' "$f"; fi; done; }
json() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2], ""))' "$1" "$2"; }

api() {
  : "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_KEY_P8_BASE64:?}"
  (umask 077; printf '%s' "$ASC_KEY_P8_BASE64" | base64 --decode > "$KEYFILE")
  AUTH=(--key "$KEYFILE" --key-id "$(printf '%s' "$ASC_KEY_ID" | tr -d '[:space:]')" --issuer "$(printf '%s' "$ASC_ISSUER_ID" | tr -d '[:space:]')")
}

notarize() { # file label
  api
  say "notarytool submit $2 ($(basename "$1"), $(stat -f %z "$1") bytes)"
  xcrun notarytool submit "$1" "${AUTH[@]}" --output-format json > "$LOG/$2-submit.json" || { cat "$LOG/$2-submit.json"; return 1; }
  cat "$LOG/$2-submit.json"; echo
  local id; id="$(json "$LOG/$2-submit.json" id)"
  test -n "$id"
  echo "SUBMISSION $2 $id"
  # The ID stands in the log before the wait, so a slow first review can be followed up with the notary API.
  xcrun notarytool wait "$id" "${AUTH[@]}" --timeout "${NOTARY_TIMEOUT:-30m}" --output-format json > "$LOG/$2-wait.json" || true
  cat "$LOG/$2-wait.json"; echo
  xcrun notarytool info "$id" "${AUTH[@]}" --output-format json > "$LOG/$2-info.json"
  cat "$LOG/$2-info.json"; echo
  local status; status="$(json "$LOG/$2-info.json" status)"
  xcrun notarytool log "$id" "${AUTH[@]}" "$LOG/$2-log.json" || true
  if [ -f "$LOG/$2-log.json" ]; then say "notarytool log $2"; cat "$LOG/$2-log.json"; echo; fi
  echo "NOTARY $2 id=$id status=$status" | tee -a "$LOG/summary.txt"
  [ "$status" = Accepted ]
}

gatekeeper() { # label spctl-args...
  local label="$1"; shift
  say "spctl $* ($label)"
  spctl "$@" 2>&1 | tee "$LOG/spctl-$label.txt"
  grep -q 'accepted' "$LOG/spctl-$label.txt"
  grep -q 'source=Notarized Developer ID' "$LOG/spctl-$label.txt"
  { echo "== spctl $label"; cat "$LOG/spctl-$label.txt"; } >> "$LOG/summary.txt"
}

staple_check() { # label path
  say "stapler validate ($1)"
  xcrun stapler validate "$2" 2>&1 | tee "$LOG/stapler-$1.txt"
  grep -q 'The validate action worked!' "$LOG/stapler-$1.txt"
  { echo "== stapler validate $1"; cat "$LOG/stapler-$1.txt"; } >> "$LOG/summary.txt"
}

attach() { # image mountpoint extra-args...
  local image="$1" mount="$2"; shift 2
  mkdir -p "$mount"
  hdiutil attach "$image" -nobrowse -noautoopen -noverify -mountpoint "$mount" "$@"
}

detach() {
  local n
  for n in 1 2 3 4 5; do
    if hdiutil detach "$1"; then return 0; fi
    sleep 5
  done
  hdiutil detach -force "$1"
}

# A first review at Apple can outlast a run. The file mac-notarize-resume (lines: "app|dmg <run id> <sha256>") then names what
# an earlier run submitted and kept; exactly those bytes, once accepted, are stapled instead of signed and submitted again.
resume_line() { local f="$GITHUB_WORKSPACE/.github/release-ci/mac-notarize-resume"; if [ -f "$f" ]; then awk -v k="$1" '$1 == k { print $2, $3 }' "$f"; fi; }
resume_fetch() { # kind filename target
  local run sha file
  read -r run sha <<< "$(resume_line "$1")"
  gh run download "$run" --repo "$GITHUB_REPOSITORY" --name mac-notarize-unfinished --dir "$WORK/resume-$1"
  file="$(find "$WORK/resume-$1" -type f -name "$2" | head -1)"
  printf '%s  %s\n' "$sha" "$file" | shasum -a 256 -c -
  mv "$file" "$3"
  rm -rf "$WORK/resume-$1"
  echo "RESUME $1: $2 of run $run, sha256 $sha" | tee -a "$LOG/summary.txt"
}

case "${1:?step}" in
  fetch)
    say "Gatekeeper on this runner (assessments must be on, or spctl proves nothing)"
    spctl --status 2>&1 || true
    sudo spctl --global-enable 2>&1 || sudo spctl --master-enable 2>&1 || true
    spctl --status 2>&1 | tee "$LOG/spctl-status.txt" || true
    sw_vers
    cd "$WORK"
    gh release download "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --pattern autark-mac-universal.zip --pattern autark-mac-universal.dmg --dir orig
    printf '%s  %s\n%s  %s\n' "$ZIP_SHA256" orig/autark-mac-universal.zip "$DMG_SHA256" orig/autark-mac-universal.dmg | shasum -a 256 -c -
    mkdir -p app && ditto -x -k orig/autark-mac-universal.zip app
    test -d "$APP"
    # the DMG must carry the same app as the zip, since one signed app goes into both
    attach orig/autark-mac-universal.dmg "$WORK/orig-mnt" -readonly
    diff -r "$WORK/orig-mnt/Autark.app" "$APP" && echo "DMG app = zip app" || { echo "DMG app differs from zip app"; detach "$WORK/orig-mnt"; exit 1; }
    detach "$WORK/orig-mnt"
    say "released app before signing"
    codesign -dvv "$APP" 2>&1 | grep -E 'Identifier|flags|TeamIdentifier|Signature' || true
    if [ -n "$(resume_line app)" ]; then
      resume_fetch app submit-app.zip "$WORK/submit-app.zip"
      rm -rf "$WORK/app" && mkdir -p "$WORK/app" && ditto -x -k "$WORK/submit-app.zip" "$WORK/app"
    fi
    if [ -n "$(resume_line dmg)" ]; then resume_fetch dmg "$NEW_DMG" "$WORK/resumed.dmg"; fi
    ;;

  keychain)
    : "${DEVELOPER_ID_P12_BASE64:?}" "${DEVELOPER_ID_P12_PASSWORD:?}" "${APPLE_TEAM_ID:?}"
    pw="$(openssl rand -hex 24)"
    security create-keychain -p "$pw" "$KEYCHAIN"
    security set-keychain-settings -lut 7200 "$KEYCHAIN"
    security unlock-keychain -p "$pw" "$KEYCHAIN"
    umask 077
    printf '%s' "$DEVELOPER_ID_P12_BASE64" | base64 --decode > "$WORK/cert.p12"
    security import "$WORK/cert.p12" -k "$KEYCHAIN" -P "$DEVELOPER_ID_P12_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security
    rm -f "$WORK/cert.p12"
    curl -fsSL --retry 3 https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer -o "$WORK/DeveloperIDG2CA.cer"
    security import "$WORK/DeveloperIDG2CA.cer" -k "$KEYCHAIN" || true # already known to the image
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pw" "$KEYCHAIN" > /dev/null
    # shellcheck disable=SC2046
    security list-keychains -d user -s "$KEYCHAIN" $(security list-keychains -d user | tr -d '"')
    say "identities"
    security find-identity -v -p codesigning "$KEYCHAIN" | tee "$LOG/identity.txt"
    grep "Developer ID Application: .*($APPLE_TEAM_ID)" "$LOG/identity.txt" | head -1 | awk '{print $2}' > "$WORK/identity"
    test -s "$WORK/identity"
    ;;

  sign)
    plutil -lint "$ENT"
    if grep -q 'disable-library-validation' "$ENT"; then echo "wrong entitlements file"; exit 1; fi
    macho_list > "$LOG/macho.txt"
    echo "Mach-O files: $(wc -l < "$LOG/macho.txt")"
    if [ -n "$(resume_line app)" ]; then
    say "signed by the earlier run, only checked here"
    else
    say "1. loose binaries and libraries (everything that is not the main binary of a bundle)"
    while IFS= read -r f; do
      case "$f" in
        */Contents/MacOS/*) continue ;;
        *.framework/Versions/A/*)
          fw="${f%%.framework/Versions/A/*}"
          if [ "$f" = "$fw.framework/Versions/A/$(basename "$fw")" ]; then continue; fi
          ;;
      esac
      case "$(file -b "$f")" in
        *executable*) echo "exec    ${f#"$APP"/}"; sign --preserve-metadata=identifier --entitlements "$ENT" "$f" ;;
        *)            echo "library ${f#"$APP"/}"; sign --preserve-metadata=identifier "$f" ;;
      esac
    done < "$LOG/macho.txt"
    say "2. frameworks"
    for fw in "$APP"/Contents/Frameworks/*.framework; do echo "${fw#"$APP"/}"; sign "$fw"; done
    say "3. helper apps"
    for helper in "$APP"/Contents/Frameworks/*.app; do echo "${helper#"$APP"/}"; sign --entitlements "$ENT" "$helper"; done
    say "4. the app"
    sign --entitlements "$ENT" "$APP"
    fi
    say "codesign --verify --deep --strict"
    codesign --verify --deep --strict --verbose=2 "$APP" 2>&1 | tee "$LOG/codesign-verify.txt"
    say "every Mach-O: our team, hardened runtime, secure timestamp"
    bad=0
    : > "$LOG/signatures.txt"
    while IFS= read -r f; do
      d="$(codesign -dvv "$f" 2>&1)"
      ok=ok
      printf '%s' "$d" | grep -q "TeamIdentifier=$APPLE_TEAM_ID" || ok=NO-TEAM
      printf '%s' "$d" | grep -Eq 'flags=0x[0-9a-f]+\([^)]*runtime' || ok=NO-RUNTIME
      printf '%s' "$d" | grep -q '^Timestamp=' || ok=NO-TIMESTAMP
      codesign --verify --strict "$f" > /dev/null 2>&1 || ok=INVALID
      echo "$ok ${f#"$APP"/}" | tee -a "$LOG/signatures.txt"
      [ "$ok" = ok ] || bad=$((bad + 1))
    done < "$LOG/macho.txt"
    test "$bad" -eq 0
    codesign -dvv "$APP" 2>&1 | tee "$LOG/codesign-app.txt"
    say "entitlements of the app"
    codesign -d --entitlements - --xml "$APP" 2>/dev/null | plutil -convert xml1 -o - - | tee "$LOG/entitlements-app.plist"
    if grep -Eq 'disable-library-validation|get-task-allow' "$LOG/entitlements-app.plist"; then echo "forbidden entitlement"; exit 1; fi
    ;;

  smoke)
    # The packaged runtime and window check of this release, on a copy: with library validation on, a wrongly signed addon
    # would only show when the app really runs.
    tools="$WORK/tools"
    npm install --prefix "$tools" --no-save --no-fund --no-audit --ignore-scripts playwright-core@1.61.1 ws@8.22.0 @electron/asar@3.4.1
    export NODE_PATH="$tools/node_modules"
    rm -rf "$WORK/smoke" && mkdir -p "$WORK/smoke" && ditto "$APP" "$WORK/smoke/Autark.app"
    cd "$GITHUB_WORKSPACE/apps/desktop"
    node -e 'require("@electron/asar").extractAll(process.argv[1], process.argv[2])' "$WORK/smoke/Autark.app/Contents/Resources/app.asar" "$WORK/asar"
    rm -rf app && cp -R "$WORK/asar/app" app
    cp ../../.github/release-ci/native-release-check.cjs scripts/native-release-check.cjs # as the release workflow does
    AUTARK_MAC_APP="$WORK/smoke/Autark.app" node scripts/native-release-check.cjs 2>&1 | tee "$LOG/smoke.txt"
    cp test-results/native-darwin*.json test-results/native-darwin*.png "$LOG/" 2>/dev/null || true
    say "Intel slice under Rosetta (information only)"
    ELECTRON_RUN_AS_NODE=1 arch -x86_64 "$WORK/smoke/Autark.app/Contents/MacOS/Autark" -e '
      const path=require("node:path"); const {createRequire}=require("node:module");
      const req=createRequire(path.join(process.argv[1],"package.json"));
      console.log("x64", process.arch, "speech addon keys", Object.keys(req("sherpa-onnx-node")).length);
    ' "$WORK/smoke/Autark.app/Contents/Resources/app.asar" 2>&1 | tee "$LOG/smoke-x64.txt" || echo "x64 probe not possible here"
    ;;

  app)
    if [ -z "$(resume_line app)" ]; then
      ditto -c -k --keepParent "$APP" "$WORK/submit-app.zip"
      notarize "$WORK/submit-app.zip" app
    fi
    xcrun stapler staple "$APP" 2>&1 | tee "$LOG/stapler-staple-app.txt"
    staple_check app "$APP"
    codesign --verify --deep --strict --verbose=2 "$APP"
    gatekeeper app -a -vv "$APP"
    ;;

  dmg)
    if [ -f "$WORK/resumed.dmg" ]; then
      mv "$WORK/resumed.dmg" "$OUT/$NEW_DMG"
      xcrun stapler staple "$OUT/$NEW_DMG" 2>&1 | tee "$LOG/stapler-staple-dmg.txt"
      exit 0
    fi
    orig="$WORK/orig/autark-mac-universal.dmg"
    hdiutil imageinfo "$orig" > "$LOG/dmg-original-imageinfo.txt"
    format="$(hdiutil imageinfo -format "$orig")"
    echo "original DMG format: $format"
    # The released DMG made writable keeps its window, icons and the Applications link; only the app inside is replaced.
    hdiutil convert "$orig" -format UDRW -o "$WORK/rw.dmg"
    hdiutil resize -size 1600m "$WORK/rw.dmg"
    attach "$WORK/rw.dmg" "$WORK/rw-mnt" -readwrite
    rm -rf "$WORK/rw-mnt/Autark.app"
    ditto "$APP" "$WORK/rw-mnt/Autark.app"
    rm -rf "$WORK/rw-mnt/.fseventsd" "$WORK/rw-mnt/.Trashes" 2>/dev/null || true
    ls -la "$WORK/rw-mnt" | tee "$LOG/dmg-contents.txt"
    sync
    detach "$WORK/rw-mnt"
    final="$OUT/$NEW_DMG"
    if [ "$format" = UDZO ]; then
      hdiutil convert "$WORK/rw.dmg" -format UDZO -imagekey zlib-level=9 -o "$final"
    else
      hdiutil convert "$WORK/rw.dmg" -format "$format" -o "$final"
    fi
    rm -f "$WORK/rw.dmg"
    codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$(identity)" "$final"
    codesign --verify --verbose=2 "$final"
    notarize "$final" dmg
    xcrun stapler staple "$final" 2>&1 | tee "$LOG/stapler-staple-dmg.txt"
    ;;

  verify)
    final="$OUT/$NEW_DMG"
    hdiutil verify "$final"
    staple_check dmg "$final"
    gatekeeper dmg-open -a -vv -t open --context context:primary-signature "$final"
    say "spctl -a -vv -t install (DMG)"
    { echo "== spctl dmg-install"; spctl -a -vv -t install "$final" 2>&1 || true; } | tee "$LOG/spctl-dmg-install.txt"
    cat "$LOG/spctl-dmg-install.txt" >> "$LOG/summary.txt"
    codesign -dvv "$final" 2>&1 | tee "$LOG/codesign-dmg.txt"
    # as a customer gets it: the app copied out of the mounted final DMG, marked as downloaded
    attach "$final" "$WORK/final-mnt" -readonly
    rm -rf "$WORK/final" && mkdir -p "$WORK/final" && ditto "$WORK/final-mnt/Autark.app" "$WORK/final/Autark.app"
    detach "$WORK/final-mnt"
    xattr -r -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;" "$WORK/final/Autark.app"
    codesign --verify --deep --strict --verbose=2 "$WORK/final/Autark.app" 2>&1 | tee "$LOG/codesign-from-dmg.txt"
    gatekeeper app-from-dmg -a -vv "$WORK/final/Autark.app"
    staple_check app-from-dmg "$WORK/final/Autark.app"
    (cd "$OUT" && shasum -a 256 "$NEW_DMG" | tee SHA256SUMS && stat -f '%z %N' "$NEW_DMG") | tee -a "$LOG/summary.txt"
    cp "$OUT/SHA256SUMS" "$LOG/SHA256SUMS"
    ;;

  feedzip)
    # The updater's zip of the same notarized, stapled app. Since 0.3.29 a Mac takes an update only when it carries the
    # Developer ID of team PGVX9NCJ29 (apps/desktop/src/main/updates/mac-self-update.ts RELEASE_SIGNING_REQUIREMENT); the
    # release build's zip is ad hoc signed. Checked the way the app checks it: unpack with ditto, one app, deep signature,
    # the release requirement, the version. Writes only into $OUT (the artifact); latest-mac.yml is changed by a person.
    zip="$OUT/autark-mac-universal-notarized.zip"
    rm -f "$zip"
    ditto -c -k --sequesterRsrc --keepParent "$APP" "$zip"
    rm -rf "$WORK/feed" && mkdir -p "$WORK/feed" && ditto -x -k "$zip" "$WORK/feed"
    [ "$(find "$WORK/feed" -maxdepth 1 -name '*.app' | wc -l | tr -d ' ')" = 1 ] || { echo 'the zip does not hold one app' >&2; exit 1; }
    codesign --verify --deep --strict --verbose=2 "$WORK/feed/Autark.app" 2>&1 | tee "$LOG/codesign-feed-zip.txt"
    codesign --verify --strict --test-requirement '=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "PGVX9NCJ29"' "$WORK/feed/Autark.app"
    staple_check feed-zip-app "$WORK/feed/Autark.app"
    version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$WORK/feed/Autark.app/Contents/Info.plist")"
    [ "v$version" = "$RELEASE_TAG" ] || { echo "app version $version is not $RELEASE_TAG" >&2; exit 1; }
    {
      echo "== feed zip (version $version, release requirement ok)"
      (cd "$OUT" && shasum -a 256 autark-mac-universal-notarized.zip | tee -a SHA256SUMS && stat -f '%z %N' autark-mac-universal-notarized.zip)
      python3 -c 'import base64,hashlib,sys; print("sha512", base64.b64encode(hashlib.sha512(open(sys.argv[1],"rb").read()).digest()).decode())' "$zip"
    } | tee -a "$LOG/summary.txt"
    cp "$OUT/SHA256SUMS" "$LOG/SHA256SUMS"
    rm -rf "$WORK/feed"
    say "SUMMARY"
    cat "$LOG/summary.txt"
    { echo '```'; cat "$LOG/summary.txt"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
    ;;

  cleanup)
    rm -f "$KEYFILE" "$WORK/cert.p12"
    security delete-keychain "$KEYCHAIN" 2>/dev/null || true
    ;;

  *) echo "unknown step $1"; exit 2 ;;
esac
