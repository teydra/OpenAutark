#!/usr/bin/env bash
# Package the same already Developer ID signed and stapled app used for the DMG.
# This packager has no credentials, never signs and never publishes.
set -euo pipefail
app="${1:?signed app}"
out="${2:?output directory}"
tag="${3:?release tag}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
version="${tag#v}"
# Match the pinned Developer ID requirement in apps/desktop/src/main/updates/mac-self-update.ts.
requirement='anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "PGVX9NCJ29"'
script_dir="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d "${RUNNER_TEMP:?}/mac-feed.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
asset=autark-mac-universal-notarized.zip
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/$asset"
ditto -x -k "$work/$asset" "$work/extracted"
bundle="$work/extracted/Autark.app"
test "$(find "$work/extracted" -maxdepth 1 -name '*.app' | wc -l | tr -d ' ')" = 1
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$bundle/Contents/Info.plist")" = com.teydralab.workforce
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$bundle/Contents/Info.plist")" = "$version"
codesign --verify --deep --strict --all-architectures --verbose=2 "$bundle"
codesign --verify --strict --test-requirement "=$requirement" "$bundle"
xcrun stapler validate "$bundle"
spctl -a -vv "$bundle" 2>&1 | tee "$work/gatekeeper.txt"
grep -q 'source=Notarized Developer ID' "$work/gatekeeper.txt"
python3 "$script_dir/mac-feed-manifest.py" "$version" "$work/$asset" > "$work/latest-mac.yml"
mkdir -p "$out"
mv "$work/$asset" "$work/latest-mac.yml" "$out/"
