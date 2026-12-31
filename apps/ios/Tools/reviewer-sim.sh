#!/bin/bash
# Runs E2E/CompanyIdJoinUITests.swift in the Simulator (built before by `xcodebuild build-for-testing`). Run in the apps/ios of the app
# that was built. The run log is public: only the test's own fixed lines and its outcome are printed, everything else stays in the file.
# usage: reviewer-sim.sh pc <simulator-udid> <derived-data-dir> <pc-out-dir>
#        reviewer-sim.sh live <simulator-udid> <derived-data-dir> <setup.json from reviewer-id.mjs>
# REVIEWER_WAY=digits (default) types the Company ID; picture lays its QR code into the Simulator's photos and chooses it there.
MODE=$1; UDID=$2; DD=$3; FROM=$4
SETUP=/tmp/autark-reviewer.json
LOG="${RUNNER_TEMP:-/tmp}/reviewer-test.log"
umask 077
QR="${RUNNER_TEMP:-/tmp}/reviewer-qr"
SHOTS="${RUNNER_TEMP:-/tmp}/reviewer-shots" # pictures of the screen, taken only when the sender gave a key to encrypt them with
mkdir -p "$SHOTS"
trap 'rm -rf "$SETUP" "$QR"' EXIT
node -e '
  const fs = require("node:fs"); const [mode, from, to, way] = process.argv.slice(1);
  const write = ({ link, ...rest }) => {
    if (way === "picture" && !link) throw new Error("no link");
    fs.writeFileSync(to, JSON.stringify(way === "picture" ? { ...rest, link } : rest));
  };
  if (mode === "pc") {
    const pc = JSON.parse(fs.readFileSync(from + "/pc.json", "utf8"));
    const [address, key] = pc.link.split("#"); // the My ID link: the same company key with the Company ID behind it is what the company QR code holds
    write({ mode, id: pc.companyId, link: [address, key, pc.companyId].join("#"), name: "Mia Test", chat: "Reviewer chat", relay: pc.relay, out: from });
  } else {
    const { back, ...rest } = JSON.parse(fs.readFileSync(from, "utf8"));
    write({ ...rest, mode: "live", ...(back ? { shots: process.argv[5] } : {}) });
  }
' "$MODE" "$FROM" "$SETUP" "${REVIEWER_WAY:-digits}" "$SHOTS" 2> /dev/null || { echo "AUTARK-E2E-STATUS no reviewer setup"; exit 1; }

xcrun simctl ui "$UDID" appearance light > /dev/null 2>&1 || true
# XCTest waits until the app rests; its loader moves for ever without this (see e2e-sim.sh)
xcrun simctl spawn "$UDID" defaults write com.apple.Accessibility ReduceMotionEnabled -bool true > /dev/null 2>&1 || true
# the software keyboard, as on a phone
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false > /dev/null 2>&1 || true

if [[ "${REVIEWER_WAY:-digits}" == picture ]]; then
  mkdir -p "$QR"
  node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).link' "$SETUP" | tr -d '\n' > "$QR/text"
  swift "$(dirname "$0")/qr-png.swift" "$QR/text" "$QR/code.png" > "$QR/log" 2>&1 || { echo "AUTARK-E2E-STATUS no QR picture, exit $?"; exit 1; }
  xcrun simctl addmedia "$UDID" "$QR/code.png" > "$QR/log" 2>&1 || { echo "AUTARK-E2E-STATUS the picture did not reach the photos"; exit 1; }
  echo "AUTARK-E2E-STATUS QR picture in the photos"
fi

date -u '+AUTARK-E2E-STATUS reviewer test starts %H:%M:%S UTC'
xcodebuild test-without-building \
  -project Autark.xcodeproj -scheme AutarkE2E -destination "id=$UDID" -derivedDataPath "$DD" \
  -only-testing:AutarkE2EUITests/CompanyIdJoinUITests/testJoinByCompanyIdAndGetAnAnswer \
  CODE_SIGNING_ALLOWED=NO > "$LOG" 2>&1
STATUS=$?
grep -oE '^REVIEWER-E2E [A-Za-z0-9 (),:'"'"'-]+$' "$LOG" | grep -vE '[0-9]{4,}' || true
grep -oE 'CompanyIdJoinUITests[.]swift:[0-9]+: error' "$LOG" | sort -u || true
# what kind of failure, in XCTest's fixed words alone
grep -oE 'No matches found|Multiple matching elements found|Failed to get matching snapshot|Failed to (tap|synthesize event|scroll to visible)|Timed out while|crashed in|Test exceeded execution time' "$LOG" | sort | uniq -c || true
date -u '+AUTARK-E2E-STATUS reviewer test ended %H:%M:%S UTC'
if [[ "$STATUS" == 0 ]] && ! grep -qx "REVIEWER-E2E done $MODE" "$LOG"; then echo "AUTARK-E2E-STATUS the test did not run to its end"; STATUS=1; fi
echo "AUTARK-E2E-STATUS reviewer test exit $STATUS"
exit "$STATUS"
