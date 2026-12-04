#!/usr/bin/env bash
# inner-run.sh <scratch> <app-or-placeholder> <ready-seconds> <probe 0|1> <keyring-password>
# Body of the one isolated launch (derived from the EOS heredoc of launch-lab/s91-launch.sh, hardened for the hosted VM).
# Runs as the normal user, inside the netns + pid namespace, under `env -i`, inside its own dbus-run-session and Xvfb.
# Writes ONLY facts it measured to <scratch>/diag/readiness.txt. Exit 0 only if everything required held.
#   probe=1: runs a placeholder script instead of an app (preflight). probe=0: starts the AppImage.
# Exit codes: 3 keyring, 4 not ready / sandbox flag seen / app did not stop, 6 userns refused, 7 network not blocked, 8 uid 0
set -u
S=$1; APP=$2; READY=$3; PROBE=$4; KRPW=$5
D=$S/diag; mkdir -p "$D"
log() { echo "$*" | tee -a "$D/readiness.txt"; }
# stage diagnosis: ONLY a static allowlisted id + a numeric status, one line per stage, in diag/stages.txt (never app output, paths, ports, ids).
# The outer script (hosted-proof-b.sh) re-validates every line against the same allowlist before printing it.
stage() { printf 'stage=%s status=%d\n' "$1" "${2:-0}" >> "$D/stages.txt"; }
stage inner_start 0

[ "$(id -u)" != 0 ] || { stage preflight_uid 8; log "FAIL uid=0 (Chromium sandbox needs the normal user)"; exit 8; }
stage preflight_uid 0
log "uid=$(id -u) gid=$(id -g)"

# network: only loopback may exist in this namespace; an external connect must fail
if timeout 3 bash -c 'exec 3<>/dev/tcp/1.1.1.1/53' 2>/dev/null; then ext=REACHABLE; else ext=blocked; fi
log "loopback_addrs=$(ip -o addr show lo 2>/dev/null | grep -c 'inet 127') external_connect=$ext default_routes=$(ip -o route show default 2>/dev/null | wc -l)"
[ "$ext" = blocked ] || { stage preflight_network 7; log "FAIL network not isolated"; exit 7; }
stage preflight_network 0

# the Chromium sandbox needs unprivileged user namespaces. AppRun adds --no-sandbox only if this fails -> we refuse instead.
if un=$(unshare -Ur true 2>&1); then log "userns_for_sandbox=works"; else
  stage preflight_userns 6; log "userns_for_sandbox=refused ($un)"; log "FAIL user namespaces unavailable: Chromium sandbox impossible, --no-sandbox is not allowed"; exit 6; fi
stage preflight_userns 0

# keyring: HEAD refuses to start without an unlocked Secret Service
printf '%s' "$KRPW" | gnome-keyring-daemon --unlock --components=secrets >"$D/keyring.txt" 2>&1
KR=fail
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if printf x | secret-tool store --label=s91probe s91 probe 2>/dev/null && [ "$(secret-tool lookup s91 probe 2>/dev/null)" = x ]; then KR=ok; break; fi
  sleep 0.5
done
log "keyring_secret_service_roundtrip=$KR bus=${DBUS_SESSION_BUS_ADDRESS:+session}"
log "display=${DISPLAY:-unset} geometry=$(xdotool getdisplaygeometry 2>&1 | head -1)"
[ "$KR" = ok ] || { stage preflight_keyring 3; log "FAIL keyring"; exit 3; }
stage preflight_keyring 0

if [ "$PROBE" = 1 ]; then
  log "probe: placeholder run (not an app)"; bash "$APP"; rc=$?; log "probe_exit=$rc"; exit "$rc"
fi

"$APP" --password-store=gnome-libsecret >"$D/app.out" 2>&1 &
APID=$!
stage process_start 0
log "app_pid=$APID"
ok=0; port=''; end=$((SECONDS+READY))
seen_rt=0; seen_port=0; seen_win=0; early=0; early_rc=0
while [ "$SECONDS" -lt "$end" ]; do
  if ! kill -0 "$APID" 2>/dev/null; then
    wait "$APID" 2>/dev/null; early_rc=$?; early=1
    log "app exited before ready"; break
  fi
  if [ -s "$S/profile/runtime.json" ]; then
    seen_rt=1
    port=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["port"])' "$S/profile/runtime.json" 2>/dev/null || true)
    if [ -n "$port" ] && timeout 2 bash -c "exec 3<>/dev/tcp/127.0.0.1/$port" 2>/dev/null; then
      seen_port=1
      if xdotool search --onlyvisible --name 'Autark' >/dev/null 2>&1; then seen_win=1; ok=1; break; fi
    fi
  fi
  sleep 1
done
# readiness stages (0/1 = condition seen at least once during the poll loop); early_exit status = the app's own exit status
stage readiness_runtime_json "$seen_rt"; stage readiness_rpc_port "$seen_port"; stage readiness_window "$seen_win"
if [ "$early" = 1 ]; then stage process_early_exit "$early_rc"; elif [ "$ok" != 1 ]; then stage readiness_timeout 1; fi
stage readiness_result "$ok"
# [b] keeps this grep from matching its own command line; pid namespace = only our tree is visible
ns=$(grep -l -- '--no-sand[b]ox' /proc/[0-9]*/cmdline 2>/dev/null | wc -l)
log "READY=$ok runtime_json_port=${port:-none} loopback_rpc_port_open=$([ "$ok" = 1 ] && echo yes || echo no) window_title_Autark=$([ "$ok" = 1 ] && echo yes || echo no) no_sandbox_processes=$ns"
log "process_types: $(for p in /proc/[0-9]*; do tr '\0' ' ' <"$p/cmdline" 2>/dev/null | grep -o -- '--type=[a-z-]*'; done | sort | uniq -c | tr '\n' ';')"
log "profile_files: $(cd "$S/profile" && ls | tr '\n' ' ')"
[ -d "$S/profile/logs" ] && cp -r "$S/profile/logs" "$D/app-logs"

# clean shutdown: SIGTERM, wait for the process to be gone. A still-running app means the DB is NOT safe to snapshot.
gone=no
if kill -0 "$APID" 2>/dev/null; then
  kill -TERM "$APID" 2>/dev/null
  for _ in $(seq 1 20); do kill -0 "$APID" 2>/dev/null || { gone=yes; break; }; sleep 1; done
else gone=yes; fi
log "app_stopped_after_sigterm=$gone"
stage stop_result "$([ "$gone" = yes ] && echo 0 || echo 1)"
[ "$gone" = yes ] || { kill -KILL "$APID" 2>/dev/null; log "FAIL app did not stop; its database is not snapshotted"; exit 4; }
stage no_sandbox_processes "$ns"
[ "$ok" = 1 ] && [ "$ns" = 0 ] || { stage inner_exit 4; exit 4; }
stage inner_exit 0
exit 0
