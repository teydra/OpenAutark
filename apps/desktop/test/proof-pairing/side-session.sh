#!/usr/bin/env bash
# Owns: one side's desktop session before its driver starts: an unlocked keyring on its own D-Bus (without one the app
# shows its repair screen). Never: the network (net.sh), the app (side.mjs). Run inside xvfb-run and dbus-run-session.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$XDG_DATA_HOME/keyrings"
printf login > "$XDG_DATA_HOME/keyrings/default"
openssl rand -hex 32 | tr -d '\n' | gnome-keyring-daemon --daemonize --unlock --components=secrets > /dev/null
bash "$here/../../../../.github/release-ci/secret-service-ready.sh" >&2
exec node "$here/side.mjs"
