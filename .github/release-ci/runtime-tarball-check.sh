#!/bin/bash
# Checks dist/autark-runtime-linux-x64.tar.gz (scripts/runtime-tarball.mjs) the way a cloud VM gets it: from the tarball
# alone, under the oldest Node it accepts (22.16.0, downloaded from nodejs.org and checked against SHASUMS256), in throwaway
# folders – the runtime starts with --fake and answers RPC; install-runtime.sh installs, starts, restarts and refuses a wrong
# hash; a join code given in AUTARK_JOIN reaches the process and nowhere else; with HOME and TMPDIR read-only (Codex
# cloud) it installs and runs under AUTARK_SHM.
# Run in apps/desktop: bash ../../.github/release-ci/runtime-tarball-check.sh   (NODE22_BIN=<dir with node> skips the download)
# Never: installs anything outside its temporary folder, uses a real engine or a real join code.
set -euo pipefail
dist=$PWD/dist
asset=autark-runtime-linux-x64.tar.gz
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/runtime-tarball.XXXXXX")
pids=()
# A runtime told to stop still writes its data folder for a moment: wait for it, then delete. What stays behind after that
# is only a throwaway folder; it never turns a passed check into a failed one, nor a failed one into a passed one.
cleanup() {
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done
  for p in "${pids[@]}"; do
    for _ in $(seq 40); do kill -0 "$p" 2>/dev/null || break; sleep 0.5; done
    kill -9 "$p" 2>/dev/null || true
  done
  for _ in $(seq 5); do rm -rf "$work" 2>/dev/null && return 0; sleep 1; done
  echo "note: $work could not be deleted" >&2
}
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

if [ -z "${NODE22_BIN:-}" ]; then
  v=${NODE22_VERSION:-22.16.0}
  (cd "$work" && curl -fsSLO "https://nodejs.org/dist/v$v/SHASUMS256.txt" && curl -fsSLO "https://nodejs.org/dist/v$v/node-v$v-linux-x64.tar.xz" \
    && grep " node-v$v-linux-x64.tar.xz\$" SHASUMS256.txt | sha256sum -c - && tar -xJf "node-v$v-linux-x64.tar.xz" && rm "node-v$v-linux-x64.tar.xz")
  NODE22_BIN=$work/node-v$v-linux-x64/bin
fi
export PATH="$NODE22_BIN:/usr/local/bin:/usr/bin:/bin"
echo "== node $(node --version); $asset $(stat -c %s "$dist/$asset") bytes"
cp "$dist/$asset" "$dist/$asset.sha256" "$work/"
cd "$work"
sha256sum -c "$asset.sha256"
json() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]]" "$1" "$2"; }
rpc() { curl -s -o /dev/null -w '%{http_code}' -X POST ${2:+-H "authorization: Bearer $2"} --data '{"id":1,"method":"chats.list"}' "http://127.0.0.1:$1/rpc"; }
wait_for() { for _ in $(seq 120); do [ -s "$1" ] && return 0; sleep 0.5; done; return 1; }

echo '== the tarball alone: node app/runtime-cli.mjs --fake'
mkdir plain && tar -xzf "$asset" -C plain
[ ! -e plain/autark-runtime/app/ui ] || fail 'app/ui is in the tarball'
(cd plain/autark-runtime && exec node app/runtime-cli.mjs --data "$work/d1" --peer off --fake > "$work/o1" 2> "$work/e1") & pids+=($!)
wait_for "$work/o1" || { cat "$work/e1"; fail 'no {port, token} line'; }
port=$(json "$work/o1" port); token=$(json "$work/o1" token)
[ "$(rpc "$port")" = 401 ] || fail 'RPC without a token was not refused'
[ "$(rpc "$port" "$token")" = 200 ] || fail 'RPC with the person token failed'
node --input-type=module -e "const p=await import(process.argv[1]); if (typeof p.getDocument !== 'function') process.exit(1)" \
  "$work/plain/autark-runtime/node_modules/pdfjs-dist/legacy/build/pdf.mjs" || fail 'pdf.js does not load'
(cd plain/autark-runtime && node -e "require('qrcode').toDataURL('x').then((url) => process.exit(url.startsWith('data:image/png') ? 0 : 1), () => process.exit(1))") || fail 'qrcode does not load'
echo "ok: port $port, RPC 401 without and 200 with the token, pdf.js and qrcode load"
(cd plain/autark-runtime && node app/wf.mjs --help > "$work/wf") && grep -q '^Usage: wf' "$work/wf" || fail 'the agents'"'"' wf does not run'
echo 'ok: wf runs, so git in an agent'"'"'s shell can ask for the GitHub sign-in'

echo '== install-runtime.sh: install, start with a join code, restart, refuse a wrong hash'
export HOME=$work/home; mkdir -p "$HOME"
secret=check-join-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
AUTARK_JOIN=$secret AUTARK_START=1 AUTARK_TARBALL=$work/$asset sh plain/autark-runtime/install-runtime.sh --fake > "$work/i1" 2>&1 \
  || { cat "$work/i1"; fail 'install and start failed'; }
cat "$work/i1"
data=$HOME/.autark-runtime-data; pid=$(cat "$data/runtime-cli.pid"); pids+=("$pid")
tr '\0' '\n' < "/proc/$pid/environ" | grep -qx "AUTARK_JOIN=$secret" || fail 'AUTARK_JOIN did not reach the runtime'
! grep -q "$secret" "$work/i1" || fail 'the join code was printed'
[ -z "$(grep -rl "$secret" "$HOME" 2>/dev/null || true)" ] || fail 'the join code was written to a file'
! grep -q '"token"' "$data/runtime-cli.log" || fail 'the person token reached the log'
[ "$(rpc "$(json "$data/runtime.json" port)" "$(json "$data/runtime.json" token)")" = 200 ] || fail 'RPC with the launch token failed'
AUTARK_START=1 AUTARK_TARBALL=$work/$asset sh plain/autark-runtime/install-runtime.sh --fake || fail 'rerun failed'
! kill -0 "$pid" 2>/dev/null || fail 'the rerun left the old runtime running'
pids+=("$(cat "$data/runtime-cli.pid")")
[ "$(rpc "$(json "$data/runtime.json" port)" "$(json "$data/runtime.json" token)")" = 200 ] || fail 'the restarted runtime does not answer'
if AUTARK_SHA256=0 AUTARK_TARBALL=$work/$asset sh plain/autark-runtime/install-runtime.sh 2>/dev/null; then fail 'a wrong hash was accepted'; fi
echo 'ok: installed, started, restarted, wrong hash refused, join code only in the process environment'

echo '== install-runtime.sh with a read-only HOME and TMPDIR (Codex cloud): everything under AUTARK_SHM'
if [ "$(id -u)" = 0 ]; then
  echo 'skip: root writes into read-only folders'
else
  kill "$(cat "$data/runtime-cli.pid")" 2>/dev/null || true
  ro=$work/ro; shm=$work/shm; mkdir -p "$ro/home" "$ro/tmp" "$shm"; chmod 555 "$ro/home" "$ro/tmp"
  HOME=$ro/home TMPDIR=$ro/tmp AUTARK_SHM=$shm AUTARK_START=1 AUTARK_TARBALL=$work/$asset sh plain/autark-runtime/install-runtime.sh --fake \
    > "$work/i2" 2>&1 || { cat "$work/i2"; fail 'install with a read-only HOME failed'; }
  cat "$work/i2"
  home2=$shm/autark-home; d2=$home2/.autark-runtime-data; p2=$(cat "$d2/runtime-cli.pid"); pids+=("$p2")
  [ -z "$(find "$ro" -mindepth 2 -print -quit)" ] || fail 'something was written into the read-only HOME or TMPDIR'
  [ -f "$home2/.local/share/autark-runtime/app/runtime-cli.mjs" ] || fail 'the runtime was not installed under AUTARK_SHM'
  grep -q "export HOME='$home2'" "$home2/.local/bin/autark-runtime" || fail 'the launcher does not move a read-only HOME'
  tr '\0' '\n' < "/proc/$p2/environ" | grep -qx "HOME=$home2" || fail 'the runtime did not get the writable HOME'
  tr '\0' '\n' < "/proc/$p2/environ" | grep -qx "TMPDIR=$shm/autark-tmp" || fail 'the runtime did not get a writable TMPDIR'
  tr '\0' '\n' < "/proc/$p2/environ" | grep -qx "npm_config_cache=$home2/.npm" || fail 'the npm cache is not under AUTARK_SHM'
  [ "$(rpc "$(json "$d2/runtime.json" port)" "$(json "$d2/runtime.json" token)")" = 200 ] || fail 'the runtime under AUTARK_SHM does not answer'
  echo "ok: installed and started under $shm with HOME and TMPDIR read-only"

  echo '== the launcher started later from a shell that still has the read-only HOME and TMPDIR'
  kill "$p2" 2>/dev/null || true
  for _ in $(seq 40); do kill -0 "$p2" 2>/dev/null || break; sleep 0.5; done
  HOME=$ro/home TMPDIR=$ro/tmp "$home2/.local/bin/autark-runtime" --fake > "$work/o3" 2> "$work/e3" & p3=$!; pids+=("$p3")
  wait_for "$work/o3" || { cat "$work/e3"; fail 'the launcher did not start the runtime from a read-only-HOME shell'; }
  tr '\0' '\n' < "/proc/$p3/environ" | grep -qx "HOME=$home2" || fail 'the launcher kept the read-only HOME'
  tr '\0' '\n' < "/proc/$p3/environ" | grep -qx "TMPDIR=$shm/autark-tmp" || fail 'the launcher kept the read-only TMPDIR'
  [ -z "$(find "$ro" -mindepth 2 -print -quit)" ] || fail 'the launcher wrote into the read-only HOME or TMPDIR'
  kill "$p3" 2>/dev/null || true
  echo 'ok: the launcher moves HOME and TMPDIR itself'
fi

echo '== install-runtime.sh with HOME unset (cloud-init, env -i): never into RAM'
shm3=$work/shm3; mkdir -p "$shm3"
if env -u HOME AUTARK_SHM="$shm3" AUTARK_TARBALL="$work/$asset" PATH="$PATH" sh plain/autark-runtime/install-runtime.sh > "$work/i3" 2>&1; then
  [ "$(id -u)" = 0 ] || { cat "$work/i3"; fail 'an install without HOME and without root went somewhere'; }
fi
[ -z "$(ls -A "$shm3")" ] || { cat "$work/i3"; fail 'an unset HOME installed into AUTARK_SHM'; }
! grep -q 'HOME is read-only' "$work/i3" || fail 'an unset HOME was called read-only'
echo 'ok: an unset HOME is not moved to AUTARK_SHM'
