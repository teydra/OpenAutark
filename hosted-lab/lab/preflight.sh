#!/usr/bin/env bash
# preflight.sh - cheapest check, runs BEFORE any source checkout/npm/build. Fails closed with a diagnosis.
# 1) inputs: stage file, pinned SHAs/hashes well-formed (fixture is regenerated later, not embedded)   2) tools   3) the real isolation path with a
# PLACEHOLDER (no app): Xvfb + dbus + keyring round trip + unprivileged userns + loopback-only netns + uid != 0.
# Changes nothing host-wide (no sysctl, no AppArmor). Writes STAGE=<A|B|C> to $GITHUB_ENV.
set -euo pipefail
: "${SRC_SHA:?}" "${SHA_0314:?}" "${FX_DB_SHA:?}" "${EMPTY_DB_SHA:?}" "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}"
LAB=$(cd "$(dirname "$0")" && pwd); W=$RUNNER_TEMP/s91; mkdir -p "$W/outcome"; OUT=$W/outcome
diagnosis() { # sanitized facts that explain a namespace failure
  echo "--- diagnosis"; . /etc/os-release; echo "os=$PRETTY_NAME kernel=$(uname -r) uid=$(id -u)"
  for k in kernel.apparmor_restrict_unprivileged_userns kernel.unprivileged_userns_clone user.max_user_namespaces; do
    echo "$k=$(sysctl -n "$k" 2>/dev/null || echo n/a)"; done
  echo "unshare -Ur true: $(unshare -Ur true 2>&1 && echo works || true)"
}
fail() { echo "PREFLIGHT FAIL-CLOSED: $*" | tee -a "$OUT/outcome.txt" >&2
  { echo "### preflight FAILED: $*"; echo '```'; diagnosis 2>&1; echo '```'; } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"; diagnosis >&2 || true; exit 1; }

# 1 inputs
hex() { [[ $2 =~ ^[0-9a-f]{$1}$ ]]; }
hex 40 "$SRC_SHA" || fail "SRC_SHA is not a full 40-hex commit id"
for v in SHA_0314 FX_DB_SHA EMPTY_DB_SHA; do hex 64 "${!v}" || fail "$v is not 64 hex"; done
STAGE=$(tr -d ' \r\n' < "$LAB/STAGE"); case $STAGE in B) ;; *) fail "this staged workflow is stage B only (lab/STAGE = '${STAGE:0:10}')";; esac
for f in inner-run.sh isolate.sh db-harvest.py inventory.mjs rules-s91-to-s109.json make-empty-s91.mjs gen-fixture-s91.mjs regen-fixture.sh inv-digest.py fx-expected-inventory.json diag-counts.py hosted-proof-b.sh; do
  [ -s "$LAB/$f" ] || fail "missing lab file $f"; done
echo "STAGE=$STAGE" >> "$GITHUB_ENV"

# 2 tools (installs only what the run needs; apt runs BEFORE the netns exists)
sudo apt-get -qq update && sudo apt-get -qq install -y xvfb xdotool dbus-x11 gnome-keyring libsecret-tools sqlite3 iproute2 python3 >/dev/null
for t in Xvfb xdotool dbus-run-session gnome-keyring-daemon secret-tool ip unshare python3 sha256sum gh timeout; do
  command -v "$t" >/dev/null || fail "missing tool: $t"; done
python3 -I -c 'import sqlite3, json' || fail "python3 sqlite3 module missing"
sudo install -d -m 1777 -o root -g root /tmp/.X11-unix

# 3 the real isolation path, with a placeholder instead of an app
. "$LAB/isolate.sh"
trap ns_down EXIT
unshare -Ur true 2>/dev/null || fail "unprivileged user namespaces unavailable on this runner: the Chromium sandbox cannot work and --no-sandbox is not allowed"
ns_up || fail "cannot create network namespace"
S=$(new_scratch preflight); PH=$S/placeholder.sh
printf '#!/usr/bin/env bash\necho placeholder-not-an-app\n' > "$PH"; chmod 700 "$PH"
if ! isolated_run "$S" "$PH" 10 1 >"$S/diag/run.txt" 2>&1; then diag_dump "$S" >&2; fail "isolation placeholder run failed (see readiness lines above)"; fi
R=$S/diag/readiness.txt
for need in 'keyring_secret_service_roundtrip=ok' 'external_connect=blocked' 'userns_for_sandbox=works' 'probe_exit=0'; do
  grep -q -- "$need" "$R" || { diag_dump "$S" >&2; fail "preflight check not satisfied: $need"; }; done
echo "stage=B preflight: xvfb+dbus+keyring+userns+netns(loopback only)+uid!=0 OK (placeholder, no app started; legacy-only stage B, no candidate)" | tee -a "$OUT/outcome.txt"
{ echo "### s91 preflight OK (stage $STAGE, source $SRC_SHA)"; echo '```'; cat "$R"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
