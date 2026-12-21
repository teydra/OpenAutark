#!/bin/sh
# Autark's SessionStart hook for a Claude Code cloud session (2.1.87). src/runtime/cloud/bundle.ts puts it at
# autark/session-start.sh beside autark/runtime/ and names it in .claude/settings.json; Claude Code runs it in the
# background at the session's start and on every resume. Rerunning it is always safe:
#  - a runtime of ours that is alive (pid file, and its command line names this bundle's runtime-cli.mjs) is left
#    running and gets SIGUSR2: it reconnects to the meeting server at once (a resumed VM's sockets are dead);
#  - else it starts one, detached, on the VM's own Node (22.16 or newer), with its data on the VM's disk outside the
#    repository (~/.autark-cloud/data), so a resumed VM is still the PC that joined;
#  - NODE_EXTRA_CA_CERTS becomes the agent proxy's CA (/root/.ccr/ca-bundle.crt) when that file exists and it is unset;
#  - AUTARK_RELAY comes from autark/relay when it is unset;
#  - the join code comes from AUTARK_JOIN, else ~/.autark-cloud/join (removed once used), else autark/join, and goes to
#    the runtime through its environment only. When the data is gone (a reclaimed VM, a first start) and there is no code,
#    it writes one line that a fresh join code is needed and starts nothing.
# Its lines go to ~/.autark-cloud/data/hook.log and, one per run, to stdout. The runtime's own lines: runtime-cli.log there.
# Environment for other machines and tests: AUTARK_STATE (~/.autark-cloud), AUTARK_DATA, AUTARK_NODE, AUTARK_CA.
# Never: prints, logs or saves the join code; starts a second runtime on the same data.
set -u
umask 077

here=$(cd "$(dirname "$0")" && pwd -P)
cli=$here/runtime/app/runtime-cli.mjs
state=${AUTARK_STATE:-$HOME/.autark-cloud}
data=${AUTARK_DATA:-$state/data}
pidfile=$data/runtime-cli.pid
mkdir -p "$data" 2>/dev/null || { printf 'autark: cannot make %s\n' "$data"; exit 0; }
log=$data/hook.log

line() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$log"
  printf 'autark: %s\n' "$*"
}

# One run at a time where flock exists (fd 9 is closed for the runtime, so it never holds the lock).
if command -v flock >/dev/null 2>&1; then
  exec 9>>"$data/hook.lock"
  flock -w 40 9 || { line 'another start of the runtime is still running'; exit 0; }
fi

# ours PID: alive, and started on this bundle's runtime.
ours() {
  case ${1:-} in '' | *[!0-9]*) return 1 ;; esac
  kill -0 "$1" 2>/dev/null || return 1
  tr '\0' '\n' < "/proc/$1/cmdline" 2>/dev/null | grep -qxF "$cli"
}

# The pid runtime.json names ({"port":…,"token":…,"pid":…}; the token is never read here).
jsonpid() { sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p' "$data/runtime.json" 2>/dev/null | head -n 1; }

old=$(cat "$pidfile" 2>/dev/null || true)
ours "$old" || old=$(jsonpid)
if ours "$old"; then
  echo "$old" > "$pidfile"
  # Only a runtime that wrote runtime.json has its SIGUSR2 handler (cli.ts); to one still starting the signal would be fatal.
  if [ "$(jsonpid)" = "$old" ]; then
    kill -USR2 "$old" 2>/dev/null || true
    line "runtime running (pid $old); told it to reconnect"
  else
    line "runtime starting (pid $old)"
  fi
  exit 0
fi

[ -f "$cli" ] || { line "no runtime at $cli"; exit 0; }
node=${AUTARK_NODE:-$(command -v node || true)}
[ -n "$node" ] || { line 'no Node.js found: 22.16 or newer is needed'; exit 0; }
version=$("$node" -p process.versions.node 2>/dev/null) || { line "$node does not run"; exit 0; }
major=${version%%.*}; rest=${version#*.}; minor=${rest%%.*}
if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 16 ]; }; then
  line "Node.js $version is too old: 22.16 or newer is needed"
  exit 0
fi

code=${AUTARK_JOIN:-}
dropped=
if [ -z "$code" ] && [ -s "$state/join" ]; then code=$(head -n 1 "$state/join"); dropped=1; fi
if [ -z "$code" ] && [ -s "$here/join" ]; then code=$(head -n 1 "$here/join"); fi
if [ ! -s "$data/runtime.key" ] && [ -z "$code" ]; then
  line 'no join code: this PC has no data here yet (a new or reclaimed VM), so a fresh join code is needed – make one in Settings › Devices and give it to this session'
  exit 0
fi

if [ -z "${NODE_EXTRA_CA_CERTS:-}" ]; then
  for ca in ${AUTARK_CA:-} /root/.ccr/ca-bundle.crt "$HOME/.ccr/ca-bundle.crt"; do
    if [ -f "$ca" ]; then NODE_EXTRA_CA_CERTS=$ca; export NODE_EXTRA_CA_CERTS; break; fi
  done
fi
if [ -z "${AUTARK_RELAY:-}" ] && [ -s "$here/relay" ]; then AUTARK_RELAY=$(head -n 1 "$here/relay"); export AUTARK_RELAY; fi

detach=
command -v setsid >/dev/null 2>&1 && detach=setsid
# stdout carries the person token (src/runtime/cli.ts): it goes nowhere, never into a log.
if [ -n "$code" ]; then
  AUTARK_JOIN=$code AUTARK_DATA=$data $detach nohup "$node" --disable-warning=ExperimentalWarning "$cli" --data "$data" --peer off \
    </dev/null >/dev/null 2>>"$data/runtime-cli.log" 9>&- &
else
  unset AUTARK_JOIN
  AUTARK_DATA=$data $detach nohup "$node" --disable-warning=ExperimentalWarning "$cli" --data "$data" --peer off \
    </dev/null >/dev/null 2>>"$data/runtime-cli.log" 9>&- &
fi
started=$!
code=
echo "$started" > "$pidfile"
[ -z "$dropped" ] || rm -f "$state/join"

# Ready when runtime.json names a live process on this runtime (setsid may run it under another pid than $!).
i=0
while [ $i -lt 60 ]; do
  pid=$(jsonpid)
  if ours "$pid"; then
    echo "$pid" > "$pidfile"
    line "runtime started (pid $pid), data $data"
    exit 0
  fi
  [ -n "$detach" ] || kill -0 "$started" 2>/dev/null || { line "the runtime stopped while starting; its log: $data/runtime-cli.log"; exit 0; }
  sleep 0.5; i=$((i + 1))
done
line "the runtime did not report ready within 30 s; its log: $data/runtime-cli.log"
exit 0
