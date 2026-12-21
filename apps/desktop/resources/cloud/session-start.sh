#!/bin/sh
# Autark's SessionStart hook for a Claude Code cloud session (2.1.87). src/runtime/cloud/bundle.ts puts it at
# autark/session-start.sh beside autark/runtime/ and names it in .claude/settings.json; Claude Code runs it in the
# background at the session's start and on every resume. Rerunning it is always safe:
#  - a runtime of ours that is alive (pid file or runtime.json, and its command line names this bundle's runtime-cli.mjs)
#    is left running and gets SIGUSR2: it reconnects to the meeting server at once (a resumed VM's sockets are dead) –
#    unless it is in no company yet and a fresh join code came (~/.autark-cloud/join, or AUTARK_JOIN after its last join
#    failed): a code is read only at a start, so that runtime is stopped and one started with the code;
#  - else it starts one, detached, on the VM's own Node (22.16 or newer), with its data on the VM's disk outside the
#    repository (~/.autark-cloud/data), so a resumed VM is still the PC that joined;
#  - NODE_EXTRA_CA_CERTS becomes the agent proxy's CA (/root/.ccr/ca-bundle.crt) when that file exists and it is unset;
#  - AUTARK_RELAY comes from autark/relay when it is unset;
#  - the join code comes from ~/.autark-cloud/join (removed at every start and whenever a runtime in a company makes it
#    needless), else AUTARK_JOIN, else autark/join, and goes to the runtime through its environment only. When the data is
#    gone (a reclaimed VM, a first start) and there is no code, it writes one line that a fresh join code is needed and
#    starts nothing; when the runtime's last join failed (runtime-cli.log), its line says so too.
# Its lines go to ~/.autark-cloud/data/hook.log and, one per run, to stdout. The runtime's own lines: runtime-cli.log there.
# Environment for other machines and tests: AUTARK_STATE (~/.autark-cloud), AUTARK_DATA, AUTARK_NODE, AUTARK_CA.
# Never: prints, logs or saves the join code; starts a second runtime on the same data.
set -u
umask 077

home=${HOME:-/root}
here=$(cd "$(dirname "$0")" && pwd -P)
cli=$here/runtime/app/runtime-cli.mjs
state=${AUTARK_STATE:-$home/.autark-cloud}
data=${AUTARK_DATA:-$state/data}
pidfile=$data/runtime-cli.pid
rlog=$data/runtime-cli.log
mkdir -p "$data" 2>/dev/null || { printf 'autark: cannot make %s\n' "$data"; exit 0; }
log=$data/hook.log
fresh='a fresh join code is needed – make one in Settings › Devices and give it to this session'

line() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$log"
  printf 'autark: %s\n' "$*"
}

# One run at a time (fd 9 is closed for the runtime, so it never holds the lock). Only flock's timeout means another run
# holds it; a flock that cannot lock at all goes on without, and where there is none a folder is the lock.
if command -v flock >/dev/null 2>&1; then
  exec 9>>"$data/hook.lock"
  since=$(date +%s)
  if ! flock -w 40 9; then
    [ $(($(date +%s) - since)) -lt 39 ] || { line 'another start of the runtime is still running'; exit 0; }
    line 'flock cannot lock here: going on without the lock'
  fi
else
  i=0
  while ! mkdir "$data/hook.lockdir" 2>/dev/null; do
    # A lock older than 2 minutes is from a run that ended without its cleanup (the hook's own limit is 120 s).
    [ -z "$(find "$data/hook.lockdir" -maxdepth 0 -mmin +2 2>/dev/null)" ] || rmdir "$data/hook.lockdir" 2>/dev/null || true
    i=$((i + 1))
    [ "$i" -lt 80 ] || { line 'another start of the runtime is still running'; exit 0; }
    sleep 0.5
  done
  trap 'rmdir "$data/hook.lockdir" 2>/dev/null' EXIT
fi

# ours PID: alive, and started on this bundle's runtime (a zombie's or a foreign process's command line does not match).
ours() {
  case ${1:-} in '' | *[!0-9]*) return 1 ;; esac
  kill -0 "$1" 2>/dev/null || return 1
  tr '\0' '\n' < "/proc/$1/cmdline" 2>/dev/null | grep -qxF "$cli"
}

# The pid runtime.json names ({"port":…,"token":…,"pid":…}; the token is never read here).
jsonpid() { sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p' "$data/runtime.json" 2>/dev/null | head -n 1; }

# How the last join in the runtime's log ended (remote/headless-join.ts): in, failed, or nothing (none yet, or one running).
lastjoin() {
  case $(grep '^\[join\] ' "$rlog" 2>/dev/null | tail -n 1) in
    '[join] joined '* | '[join] this runtime is in company '*) echo in ;;
    '[join] failed'* | '[join] this is not a join code'*) echo failed ;;
  esac
}

# A dropped code is the newest there is (each start removes it), so it goes before AUTARK_JOIN, which may be old.
code=
dropped=
if [ -s "$state/join" ]; then dropped=1; code=$(head -n 1 "$state/join"); fi
[ -n "$code" ] || code=${AUTARK_JOIN:-}
joined=$(lastjoin)

old=$(cat "$pidfile" 2>/dev/null || true)
ours "$old" || old=$(jsonpid)
if ours "$old"; then
  if [ "$joined" != in ] && { [ -n "$dropped" ] || { [ -n "$code" ] && [ "$joined" = failed ]; }; }; then
    line "runtime (pid $old) is in no company yet: restarting it with the join code"
    kill "$old" 2>/dev/null || true # SIGTERM: cli.ts shuts down and exits
    i=0
    while kill -0 "$old" 2>/dev/null && [ $i -lt 30 ]; do sleep 0.5; i=$((i + 1)); done
    ! kill -0 "$old" 2>/dev/null || kill -9 "$old" 2>/dev/null || true
  else
    echo "$old" > "$pidfile"
    note=
    if [ "$joined" = in ] && [ -n "$dropped" ]; then rm -f "$state/join"; note='; it is in a company already, so the join code was not used'; fi
    [ "$joined" != failed ] || note="; its last join failed (see $rlog), so $fresh"
    # Only a runtime that wrote runtime.json has its SIGUSR2 handler (cli.ts); to one still starting the signal would be fatal.
    if [ "$(jsonpid)" = "$old" ]; then
      kill -USR2 "$old" 2>/dev/null || true
      line "runtime running (pid $old); told it to reconnect$note"
    else
      line "runtime starting (pid $old)$note"
    fi
    exit 0
  fi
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

if [ -z "$code" ] && [ -s "$here/join" ]; then code=$(head -n 1 "$here/join"); fi
if [ ! -s "$data/runtime.key" ] && [ -z "$code" ]; then
  line "no join code: this PC has no data here yet (a new or reclaimed VM), so $fresh"
  exit 0
fi
note=
[ -n "$code" ] || [ "$joined" != failed ] || note="; its last join failed (see $rlog), so $fresh"

if [ -z "${NODE_EXTRA_CA_CERTS:-}" ]; then
  for ca in ${AUTARK_CA:-} /root/.ccr/ca-bundle.crt "$home/.ccr/ca-bundle.crt"; do
    if [ -f "$ca" ]; then NODE_EXTRA_CA_CERTS=$ca; export NODE_EXTRA_CA_CERTS; break; fi
  done
fi
if [ -z "${AUTARK_RELAY:-}" ] && [ -s "$here/relay" ]; then AUTARK_RELAY=$(head -n 1 "$here/relay"); export AUTARK_RELAY; fi

detach=
command -v setsid >/dev/null 2>&1 && detach=setsid
# No runtime of ours lives here now: a runtime.json left from before (an earlier boot, a killed runtime) could name the new
# process's pid and pass for ready – only the file the new one writes counts.
rm -f "$data/runtime.json"
# stdout carries the person token (src/runtime/cli.ts): it goes nowhere, never into a log.
if [ -n "$code" ]; then
  AUTARK_JOIN=$code AUTARK_DATA=$data $detach nohup "$node" --disable-warning=ExperimentalWarning "$cli" --data "$data" --peer off \
    </dev/null >/dev/null 2>>"$rlog" 9>&- &
else
  unset AUTARK_JOIN
  AUTARK_DATA=$data $detach nohup "$node" --disable-warning=ExperimentalWarning "$cli" --data "$data" --peer off \
    </dev/null >/dev/null 2>>"$rlog" 9>&- &
fi
started=$!
code=
echo "$started" > "$pidfile"
rm -f "$state/join" # one-time: whichever code this start took, a dropped one is used or needless now

# Whether the new runtime still lives: $! itself (not its zombie), or – where setsid forked – a process on this runtime.
living() {
  if kill -0 "$started" 2>/dev/null && ! grep -q '^State:[[:space:]]*Z' "/proc/$started/status" 2>/dev/null; then return 0; fi
  [ -n "$detach" ] || return 1
  for p in /proc/[0-9]*; do ours "${p#/proc/}" && return 0; done
  return 1
}

# Ready when runtime.json names a live process on this runtime (setsid may run it under another pid than $!).
i=0; gone=0
while [ $i -lt 60 ]; do
  pid=$(jsonpid)
  if ours "$pid"; then
    echo "$pid" > "$pidfile"
    line "runtime started (pid $pid), data $data$note"
    exit 0
  fi
  if living; then gone=0; else gone=$((gone + 1)); fi
  # Twice in a row: between fork and exec the command line does not name the runtime yet.
  [ "$gone" -lt 2 ] || { line "the runtime stopped while starting; its log: $rlog"; exit 0; }
  sleep 0.5; i=$((i + 1))
done
line "the runtime did not report ready within 30 s; its log: $rlog"
exit 0
