#!/usr/bin/env bash
# Builds and runs gate_test.c on this Linux machine (arm64 or x86_64), then looks from outside at what the app's files hold: the test
# itself can no longer read them. Never: an Android build (native/pack.sh makes that one) or a file left behind.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
"${CC:-cc}" -std=gnu11 -O2 -Wall -Wextra -Werror -pthread "$here/gate.c" "$here/gate_test.c" -o "$work/gate-test"
result=0
TMPDIR="$work" "$work/gate-test" || result=$?
for file in app/secret second/secret app/shared_prefs/app.xml; do
  [ "$(cat "$work"/gate-*/"$file")" = secret ] || { echo "FAILED $file was changed" >&2; result=1; }
done
exit "$result"
