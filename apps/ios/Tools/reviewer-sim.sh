#!/bin/bash
# Runs E2E/CompanyIdJoinUITests.swift in the Simulator (built before by `xcodebuild build-for-testing`). Run in the apps/ios of the app
# that was built. The run log is public: only the test's own fixed lines and its outcome are printed, everything else stays in the file.
# usage: reviewer-sim.sh pc <simulator-udid> <derived-data-dir> <pc-out-dir>
#        reviewer-sim.sh live <simulator-udid> <derived-data-dir> <setup.json from reviewer-id.mjs>
MODE=$1; UDID=$2; DD=$3; FROM=$4
SETUP=/tmp/autark-reviewer.json
LOG="${RUNNER_TEMP:-/tmp}/reviewer-test.log"
umask 077
trap 'rm -f "$SETUP"' EXIT
node -e '
  const fs = require("node:fs"); const [mode, from, to] = process.argv.slice(1);
  if (mode === "pc") {
    const pc = JSON.parse(fs.readFileSync(from + "/pc.json", "utf8"));
    fs.writeFileSync(to, JSON.stringify({ mode, id: pc.companyId, name: "Mia Test", chat: "Reviewer chat", relay: pc.relay, out: from }));
  } else fs.writeFileSync(to, JSON.stringify({ ...JSON.parse(fs.readFileSync(from, "utf8")), mode: "live" }));
' "$MODE" "$FROM" "$SETUP" || { echo "AUTARK-E2E-STATUS no reviewer setup"; exit 1; }

xcrun simctl ui "$UDID" appearance light > /dev/null 2>&1 || true
# XCTest waits until the app rests; its loader moves for ever without this (see e2e-sim.sh)
xcrun simctl spawn "$UDID" defaults write com.apple.Accessibility ReduceMotionEnabled -bool true > /dev/null 2>&1 || true
# the software keyboard, as on a phone
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false > /dev/null 2>&1 || true

date -u '+AUTARK-E2E-STATUS reviewer test starts %H:%M:%S UTC'
xcodebuild test-without-building \
  -project Autark.xcodeproj -scheme AutarkE2E -destination "id=$UDID" -derivedDataPath "$DD" \
  -only-testing:AutarkE2EUITests/CompanyIdJoinUITests/testJoinByCompanyIdAndGetAnAnswer \
  CODE_SIGNING_ALLOWED=NO > "$LOG" 2>&1
STATUS=$?
grep -oE '^REVIEWER-E2E [A-Za-z0-9 (),:'"'"'-]+$' "$LOG" | grep -vE '[0-9]{4,}' || true
grep -oE 'CompanyIdJoinUITests[.]swift:[0-9]+: error' "$LOG" | sort -u || true
date -u '+AUTARK-E2E-STATUS reviewer test ended %H:%M:%S UTC'
if [[ "$STATUS" == 0 ]] && ! grep -qx "REVIEWER-E2E done $MODE" "$LOG"; then echo "AUTARK-E2E-STATUS the test did not run to its end"; STATUS=1; fi
echo "AUTARK-E2E-STATUS reviewer test exit $STATUS"
exit "$STATUS"
