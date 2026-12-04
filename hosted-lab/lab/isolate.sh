#!/usr/bin/env bash
# isolate.sh - sourced by preflight.sh and hosted-proof.sh. Defines the ONE isolation path used by both, so the cheap
# preflight exercises exactly what a real launch uses. No host-wide change: no sysctl, no AppArmor edit, no --no-sandbox.
# Needs: W (work dir under RUNNER_TEMP), LAB (dir of the lab scripts), and sudo only for `ip netns` + `unshare --pid`.
[ -n "${W:-}" ] && [ -n "${LAB:-}" ] || { echo "isolate.sh: W and LAB must be set" >&2; return 2 2>/dev/null || exit 2; }
NS="s91-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-0}"
RUN_USER=$(id -un)
KRPW='s91-throwaway-keyring'   # throwaway keyring of a disposable VM; protects nothing

ns_up()   { sudo ip netns add "$NS" && sudo ip -n "$NS" link set lo up; }
ns_down() { sudo ip netns del "$NS" 2>/dev/null || true; }

# fresh scratch dir per launch: mktemp only, never reused, never deleted (the VM is disposable)
new_scratch() { # label -> prints dir
  local S; S=$(mktemp -d "$W/run-$1.XXXXXX") || return 1
  mkdir -p "$S"/{home,cfg,data,cache,tmp,profile,diag,state}; install -d -m700 "$S/run"; echo "$S"
}

# isolated_run <scratch> <app-or-placeholder> <ready-seconds> <probe 0|1>   -> exit code of inner-run.sh
# root only builds the namespaces: netns (loopback only) + own pid/mount-proc namespace (--kill-child reaps everything);
# the app side runs as the normal user, env -i, private HOME/XDG_*, own Xvfb, own dbus session, own keyring.
isolated_run() {
  local S=$1 APP=$2 READY=$3 PROBE=$4
  cp -- "$LAB/inner-run.sh" "$S/inner-run.sh"; chmod 700 "$S/inner-run.sh"
  sudo ip netns exec "$NS" unshare --pid --fork --mount-proc --kill-child -- \
    sudo -u "$RUN_USER" -H env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin LANG=C.UTF-8 HOME="$S/home" \
      XDG_CONFIG_HOME="$S/cfg" XDG_DATA_HOME="$S/data" XDG_CACHE_HOME="$S/cache" XDG_STATE_HOME="$S/state" \
      XDG_RUNTIME_DIR="$S/run" TMPDIR="$S/tmp" XDG_CURRENT_DESKTOP=GNOME \
      WORKFORCE_TEST_DATA="$S/profile" WORKFORCE_TEST_LAN=0 WORKFORCE_FAKE_ENGINE=1 APPIMAGE_EXTRACT_AND_RUN=1 \
      timeout "$((READY + 90))" bash -c '
        S=$1
        # Xvfb picks the display atomically; use only the number returned on fd 3.
        Xvfb -displayfd 3 -screen 0 1280x800x24 -nolisten tcp 3>"$S/diag/display-number.txt" >"$S/diag/xvfb.txt" 2>&1 & XV=$!
        ready=0
        for _ in $(seq 1 30); do
          kill -0 "$XV" 2>/dev/null || break
          if read -r n <"$S/diag/display-number.txt" && [[ "$n" =~ ^[0-9]{1,5}$ ]]; then
            export DISPLAY=":$n"
            if xdotool getdisplaygeometry >/dev/null 2>&1; then ready=1; break; fi
          fi
          sleep 0.5
        done
        if [ "$ready" != 1 ]; then
          echo "FAIL automatically assigned Xvfb display not ready" | tee -a "$S/diag/readiness.txt"
          kill "$XV" 2>/dev/null; wait "$XV" 2>/dev/null; exit 5
        fi
        dbus-run-session -- "$S/inner-run.sh" "$S" "$2" "$3" "$4" "$5"; rc=$?
        kill "$XV" 2>/dev/null; wait "$XV" 2>/dev/null; exit "$rc"' _ "$S" "$APP" "$READY" "$PROBE" "$KRPW"
}

# sanitized diagnosis for a failed launch: measured readiness lines + last lines of app output (synthetic fixture, no secrets)
diag_dump() { # scratch
  echo "--- readiness.txt"; cat "$1/diag/readiness.txt" 2>/dev/null || echo "(none)"
  echo "--- xvfb.txt"; tail -n 5 "$1/diag/xvfb.txt" 2>/dev/null || true
  echo "--- app.out (last 30 lines)"; tail -n 30 "$1/diag/app.out" 2>/dev/null || echo "(none)"
}
