#!/usr/bin/env bash
# Owns: waiting until the keyring daemon a check has just unlocked is the session's Secret Service. Run it in that
# session, between gnome-keyring-daemon and the first secret-tool.
# Why: the daemon returns before it has its name on the bus. A secret-tool call in that gap makes D-Bus start a second,
# locked daemon; nobody answers its password prompt, and the check ends with 124 (26.12.2026, Linux .deb check).
# Never: starts a daemon itself – NameHasOwner only asks.
set -euo pipefail
for _ in {1..100}; do
  owned=$(dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus \
    org.freedesktop.DBus.NameHasOwner string:org.freedesktop.secrets)
  if [[ $owned == *'boolean true'* ]]; then exit 0; fi
  sleep 0.1
done
echo 'The unlocked keyring did not take org.freedesktop.secrets on this session bus within 10 seconds.' >&2
exit 1
