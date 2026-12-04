#!/usr/bin/env bash
# hosted-proof-b.sh - legacy-only stage B: hash-pinned release v0.3.14 on the regenerated SYNTHETIC schema-91 fixture, then the strict 91->109 diff.
# No candidate build, no release, no signing. Isolation = lab/isolate.sh (netns loopback only, own pid ns, Chromium sandbox ON, no --no-sandbox).
# Fail closed. On a diff failure only sanitized table/count diagnostics are printed (lab/diag-counts.py); the rules are NOT broadened here.
# The extra bridge checks are separate: they never excuse a failing strict database diff.
set -euo pipefail
: "${STAGE:?}" "${SHA_0314:?}" "${FX_DB:?}" "${SNAP91:?}" "${RUNNER_TEMP:?}" "${GITHUB_STEP_SUMMARY:?}" "${GITHUB_REPOSITORY:?}"
[ "$STAGE" = B ] || { echo "stage B only (got '$STAGE')" >&2; exit 2; }
LAB=$(cd "$(dirname "$0")" && pwd); W=$RUNNER_TEMP/s91; OUT=$W/outcome; mkdir -p "$OUT"
EXPECT_SCHEMA_0314=109
. "$LAB/isolate.sh"
sha() { sha256sum -- "$1" | cut -d' ' -f1; }
# stage diagnosis (instrumentation only): static allowlisted stage ids + numeric status, nothing else. Outer marks go to $OUT/stages-outer.txt,
# the isolated launch writes its own to <scratch>/diag/stages.txt; emit_stages re-validates EVERY line against the allowlist before printing.
STAGE_IDS='inner_start|preflight_uid|preflight_network|preflight_userns|preflight_keyring|process_start|readiness_runtime_json|readiness_rpc_port|readiness_window|process_early_exit|readiness_timeout|readiness_result|stop_result|no_sandbox_processes|inner_exit|outer_fixture_ok|outer_asset_sha_ok|outer_netns_ok|outer_isolated_run_start|outer_isolated_run_rc'
mark() { printf 'stage=%s status=%d\n' "$1" "${2:-0}" >> "$OUT/stages-outer.txt"; }
emit_stages() { # prints only lines of the exact form stage=<allowlisted id> status=<0-255>
  local f; for f in "$OUT/stages-outer.txt" "${LAST_SCRATCH:+$LAST_SCRATCH/diag/stages.txt}"; do
    [ -n "$f" ] && [ -f "$f" ] && grep -E "^stage=($STAGE_IDS) status=[0-9]{1,3}\$" "$f" || true; done; }
fail() { echo "FAIL-CLOSED: $*" | tee -a "$OUT/outcome.txt" >&2
  echo "--- stages (allowlisted ids, numeric status)" >&2; emit_stages >&2
  { echo "### FAILED: $*"; echo '```'; cat "$OUT/outcome.txt"; echo '--- stages'; emit_stages; [ -f "$OUT/diag-91-109.txt" ] && cat "$OUT/diag-91-109.txt"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"; exit 1; }
trap ns_down EXIT
[ -f "$FX_DB" ] && [ -f "$SNAP91" ] || fail "regenerated fixture/snapshot missing"
python3 -I -X utf8 -c 'import json,sys;sys.exit(0 if json.load(open(sys.argv[1]))["schema"]==91 else 1)' "$SNAP91" || fail "fixture meta.schema is not 91"

# 1 old asset: read-only token, accepted only by the pinned sha256 (fresh mktemp dir, never reused)
D=$(mktemp -d "$W/dl-0314.XXXXXX")
gh release download v0.3.14 --repo "$GITHUB_REPOSITORY" --pattern '*.AppImage' --dir "$D" >"$D/download.log" 2>&1 || fail "download of v0.3.14 failed"
files=("$D"/*.AppImage); [ "${#files[@]}" = 1 ] && [ -f "${files[0]}" ] || fail "expected exactly one .AppImage asset in v0.3.14"
A14=${files[0]}; [ "$(sha "$A14")" = "$SHA_0314" ] || fail "hash mismatch for v0.3.14 (got $(sha "$A14"))"
echo "asset v0.3.14 sha256 ok $SHA_0314" >> "$OUT/outcome.txt"
mark outer_fixture_ok 0; mark outer_asset_sha_ok 0

# 2 one launch: fresh scratch + fresh namespaces; the output DB is a SQLite backup-API snapshot taken only after the app stopped
ns_up || fail "cannot create network namespace"
mark outer_netns_ok 0
S=$(new_scratch old14) || fail "no scratch dir"
LAST_SCRATCH=$S
cp -- "$A14" "$S/app.AppImage"; chmod 700 "$S/app.AppImage"; [ "$(sha "$S/app.AppImage")" = "$SHA_0314" ] || fail "copy hash"
cp -- "$FX_DB" "$S/profile/workforce.db"
mark outer_isolated_run_start 0
started_ms=$(date +%s%3N)
if isolated_run "$S" "$S/app.AppImage" 90 0 >"$S/diag/run.txt" 2>&1; then run_rc=0; else run_rc=$?; fi
stopped_ms=$(date +%s%3N)
mark outer_isolated_run_rc "$run_rc"
if [ "$run_rc" != 0 ]; then fail "old14: launch not ready/clean"; fi
R=$S/diag/readiness.txt
grep -q 'external_connect=blocked' "$R" || fail "old14: network not isolated"
grep -q 'userns_for_sandbox=works' "$R" || fail "old14: userns/sandbox"
grep -q 'READY=1 ' "$R" && grep -q 'no_sandbox_processes=0' "$R" || fail "old14: readiness/sandbox"
grep -q 'app_stopped_after_sigterm=yes' "$R" || fail "old14: app still running, DB not snapshotted"
facts=$(python3 -I -X utf8 "$LAB/db-harvest.py" "$S/profile/workforce.db" "$W/after14.db" 2>"$S/diag/snapshot.err") || fail "old14: db snapshot failed"
grep -q "schema=$EXPECT_SCHEMA_0314 " <<<"$facts" || fail "old14: unexpected snapshot schema"
echo "old14: ready, sandbox on, network blocked, app stopped; schema=$EXPECT_SCHEMA_0314" >> "$OUT/outcome.txt"

# Both verdicts are measured even when the bridge checks fail. Their results do not relax any DB rule.
bridge_rc=0
python3 -I -X utf8 "$LAB/check-bridges.py" "$FX_DB" "$W/after14.db" "$S/profile" "$started_ms" "$stopped_ms" \
  >"$S/diag/bridges.txt" 2>"$S/diag/bridges.err" || bridge_rc=$?
grep -E '^check=(memory_content|settings_content|wake_retained|wake_run_evidence) count=[01]$' "$S/diag/bridges.txt" \
  >>"$OUT/outcome.txt" || true
echo "bridge_checks_exit=$bridge_rc" >> "$OUT/outcome.txt"

# 3 strict inventory diff 91 -> 109 with the UNCHANGED rules file
node "$LAB/inventory.mjs" snapshot "$W/after14.db" "$OUT/snap-109.json" >/dev/null 2>"$S/diag/inventory.err" || fail "snapshot of after14.db"
if node "$LAB/inventory.mjs" diff "$SNAP91" "$OUT/snap-109.json" "$LAB/rules-s91-to-s109.json" "$OUT/diff-91-109" >/dev/null 2>"$S/diag/diff.err"; then
  echo "diff 91->109: NO_UNEXPECTED_CHANGES (rules-s91-to-s109.json, unchanged)" >> "$OUT/outcome.txt"
else
  python3 -I -X utf8 "$LAB/diag-counts.py" "$OUT/diff-91-109.json" "$LAB/fx-expected-inventory.json" 2>"$S/diag/diag-counts.err" | tee "$OUT/diag-91-109.txt" >&2 || true
  fail "unexpected change in 91->109 (sanitized table/count diagnosis above; rules not broadened)"
fi
[ "$bridge_rc" = 0 ] || fail "old14: bridge checks incomplete; strict DB diff remains independent"
{ echo "### s91 hosted proof, stage B (legacy only)"; echo "- fixture regenerated on this runner from v0.3.5 source $SRC_SHA (synthetic, not committed)"; echo "- v0.3.14 asset $SHA_0314"
  sed 's/^/- /' "$OUT/outcome.txt"
  echo "- Scope: data-state diff of read-only snapshots + measured startup readiness of 0.3.14. The separate checks cover one Memory file, one settings row and one wake; other bridges, secrets and real engine traffic are NOT covered. No candidate, no release."; } >> "$GITHUB_STEP_SUMMARY"
