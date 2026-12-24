#!/bin/bash
# Runs E2E/QuickOpenUITests.swift on one simulator with an app that is already built, and prints what each entry brought up.
# Usage: quick-open-sim.sh <simulator udid> <derived data folder> [folder for the pictures]   (.github/workflows/ios-quick-open.yml)
set -euo pipefail
UDID="$1"
DD="$2"
KEEP="${3:-}"
cd "$(dirname "$0")/.."
OUT="$(mktemp -d)"
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
rc=0
TEST_RUNNER_AUTARK_QUICK_OPEN_DIR="$OUT" xcodebuild test-without-building \
  -project Autark.xcodeproj -scheme AutarkE2E -configuration Debug \
  -destination "id=$UDID" -derivedDataPath "$DD" \
  -only-testing:AutarkE2EUITests/QuickOpenUITests \
  CODE_SIGNING_ALLOWED=NO > "$OUT/test.log" 2>&1 || rc=$?
grep -aE "^QUICK-OPEN |Test Case .*(passed|failed|skipped)|Test skipped - |error: |Executed [0-9]+ test|TEST EXECUTE" "$OUT/test.log" || tail -60 "$OUT/test.log"
if [ -n "$KEEP" ]; then mkdir -p "$KEEP"; cp "$OUT"/*.png "$OUT/test.log" "$KEEP"/ || true; fi
xcrun simctl shutdown "$UDID" || true
exit "$rc"
