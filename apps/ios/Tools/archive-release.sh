#!/bin/bash
# Release archive of the iPhone app that needs NO registered device.
# usage (in apps/ios, project generated): archive-release.sh unsigned|manual <archive path> <derived data> <build number> <marketing version>
#
# Why not Xcode's automatic archive: it signs the archive with a *development* profile, and Apple cannot make one without a registered
# iPhone ("Your team has no devices from which to generate a provisioning profile"). We have no iPhone. And Xcode 26 refuses the
# way round: "Ad Hoc code signing is not allowed with SDK 'iOS 26.2'" (CI run 46169283629), while an unsigned archive carries no
# entitlements (they live in the signature) and cannot be exported with the App Group. So:
#   unsigned  CODE_SIGNING_ALLOWED=NO. Proves the structure (app + widgets + share) without any account (ios-archive-check.yml).
#   manual    Manual signing with the existing Apple Distribution certificate and the three App Store profiles that
#             Tools/testflight_signing.py installed (no device needed). Their names come in as AUTARK_PROFILE_<PRODUCT_NAME> settings;
#             one build setting picks the right one per target: PROVISIONING_PROFILE_SPECIFIER = $(AUTARK_PROFILE_$(PRODUCT_NAME)).
#             The framework target has no such setting (empty = no profile), as it must be.
# Needs for manual: APPLE_TEAM_ID, AUTARK_PROFILE_Autark, AUTARK_PROFILE_AutarkWidgets, AUTARK_PROFILE_AutarkShare.
set -uo pipefail
MODE=${1:?unsigned|manual}; ARCHIVE=${2:?archive path}; DD=${3:?derived data path}; BUILD=${4:?build number}; VERSION=${5:?marketing version}
LOG_DIR=$(dirname "$ARCHIVE")
common=(-project Autark.xcodeproj -scheme Autark -configuration Release -destination 'generic/platform=iOS'
        -derivedDataPath "$DD" CURRENT_PROJECT_VERSION="$BUILD" MARKETING_VERSION="$VERSION")
if [ "$MODE" = manual ]; then
  # The signing keychain is open: no third-party tool beside xcodebuild. Shown are errors, warnings and the result; the
  # whole log stays in $LOG_DIR.
  pretty() { grep -E '(^|: )(error|warning): |^\*\* ' || true; }
else
  if ! command -v xcbeautify >/dev/null 2>&1; then brew install xcbeautify >/dev/null 2>&1 || true; fi
  pretty() { if command -v xcbeautify >/dev/null 2>&1; then xcbeautify --renderer github-actions; else cat; fi; }
fi
rm -rf "$ARCHIVE"
case "$MODE" in
  unsigned)
    signing=(CODE_SIGNING_ALLOWED=NO) ;;
  manual)
    for name in APPLE_TEAM_ID AUTARK_PROFILE_Autark AUTARK_PROFILE_AutarkWidgets AUTARK_PROFILE_AutarkShare; do
      [ -n "${!name:-}" ] || { echo "::error::$name is not set (Tools/testflight_signing.py install writes the profile names)"; exit 1; }
    done
    # The three profile names come from the environment and were checked just above.
    # shellcheck disable=SC2154
    signing=(CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Apple Distribution" DEVELOPMENT_TEAM="$APPLE_TEAM_ID"
             PROVISIONING_PROFILE_SPECIFIER='$(AUTARK_PROFILE_$(PRODUCT_NAME))'
             AUTARK_PROFILE_Autark="$AUTARK_PROFILE_Autark" AUTARK_PROFILE_AutarkWidgets="$AUTARK_PROFILE_AutarkWidgets"
             AUTARK_PROFILE_AutarkShare="$AUTARK_PROFILE_AutarkShare") ;;
  *) echo "mode must be unsigned or manual"; exit 1 ;;
esac
echo "== archive ($MODE)"
xcodebuild archive "${common[@]}" -archivePath "$ARCHIVE" "${signing[@]}" 2>&1 | tee "$LOG_DIR/archive-$MODE.log" | pretty
if [ "${PIPESTATUS[0]}" -ne 0 ] || [ ! -d "$ARCHIVE/Products/Applications/Autark.app" ]; then
  echo "::error::the $MODE archive failed"; grep -E "error:" "$LOG_DIR/archive-$MODE.log" | sort -u | head -10; exit 1
fi
echo "archive_mode=$MODE"
[ -z "${GITHUB_ENV:-}" ] || echo "ARCHIVE_MODE=$MODE" >> "$GITHUB_ENV"
