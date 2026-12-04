#!/usr/bin/env bash
# regen-fixture.sh - rebuild the SYNTHETIC schema-91 fixture on the runner from the exact v0.3.5 source (no committed DB blob).
# Needs: SRC_DIR (sparse checkout of v0.3.5: apps/desktop/package.json + apps/desktop/src/runtime/db), node >= 24 (node:sqlite),
#        FX_DB_SHA / EMPTY_DB_SHA (bytes measured on a local Node 24.18 run), lab/fx-expected-inventory.json (logical inventory).
# Verdicts: bytes equal -> "bytes reproduced". Bytes differ but the logical inventory is equal in every table -> accepted, said so
# loudly (a different SQLite build can change bytes). Anything else -> fail closed with table names + row counts only.
# Writes FX_DB and SNAP91 to $GITHUB_ENV. Nothing leaves the VM; no recursive delete (fresh mktemp -d).
set -euo pipefail
: "${SRC_DIR:?}" "${FX_DB_SHA:?}" "${EMPTY_DB_SHA:?}" "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}" "${GITHUB_STEP_SUMMARY:?}"
LAB=$(cd "$(dirname "$0")" && pwd); W=$RUNNER_TEMP/s91; OUT=$W/outcome; mkdir -p "$OUT"
sha() { sha256sum -- "$1" | cut -d' ' -f1; }
fail() { echo "FAIL-CLOSED(regen): $*" | tee -a "$OUT/outcome.txt" >&2
  { echo "### fixture regeneration FAILED: $*"; echo '```'; cat "$OUT/outcome.txt"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"; exit 1; }
test -f "$SRC_DIR/apps/desktop/src/runtime/db/migrate.ts" || fail "v0.3.5 source not checked out"
G=$(mktemp -d "$W/fxgen.XXXXXX")
echo "node=$(node -v) sqlite=$(node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(':memory:');console.log(d.prepare('select sqlite_version() v').get().v)")" | tee -a "$OUT/outcome.txt"
node "$LAB/make-empty-s91.mjs" "$SRC_DIR" "$G/empty/workforce.db" >"$G/make-empty.out" 2>"$G/make-empty.err" || { tail -n 5 "$G/make-empty.err" >&2; fail "make-empty-s91 failed"; }
grep -q '"to":91' "$G/make-empty.out" || fail "migrate did not stop at schema 91: $(cat "$G/make-empty.out")"
E=$(sha "$G/empty/workforce.db"); [ "$E" = "$EMPTY_DB_SHA" ] && echo "empty_s91 bytes reproduced $E" >> "$OUT/outcome.txt" || echo "empty_s91 bytes differ (got $E); the fixture is judged below" >> "$OUT/outcome.txt"
node "$LAB/gen-fixture-s91.mjs" "$G/empty/workforce.db" "$G/fx" >"$G/gen.out" 2>"$G/gen.err" || { tail -n 5 "$G/gen.err" >&2; fail "gen-fixture-s91 failed (integrity/FK/logical check inside the generator)"; }
F=$G/fx/workforce.db
node "$LAB/inventory.mjs" snapshot "$F" "$G/snap-91.json" >/dev/null || fail "snapshot of regenerated fixture"
python3 -I -X utf8 "$LAB/inv-digest.py" compare "$G/snap-91.json" "$LAB/fx-expected-inventory.json" >"$G/cmp.txt" && L=equal || L=differs
if [ "$(sha "$F")" = "$FX_DB_SHA" ]; then
  [ "$L" = equal ] || { cat "$G/cmp.txt" >&2; fail "bytes match the pin but the logical inventory does not (expected file stale?)"; }
  echo "fixture: bytes reproduced $FX_DB_SHA; logical inventory equal ($(cat "$G/cmp.txt"))" >> "$OUT/outcome.txt"
elif [ "$L" = equal ]; then
  echo "fixture: BYTES DIFFER (got $(sha "$F"), pinned $FX_DB_SHA) but the logical inventory is equal in every table - accepted as logical match only" | tee -a "$OUT/outcome.txt"
else
  cat "$G/cmp.txt" >&2; fail "regenerated fixture differs from the expected inventory (tables and counts above)"
fi
{ echo "FX_DB=$F"; echo "SNAP91=$G/snap-91.json"; } >> "$GITHUB_ENV"
