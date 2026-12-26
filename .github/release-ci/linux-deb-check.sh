#!/usr/bin/env bash
# Owns: checking the built .deb as a user gets it, on a disposable Ubuntu CI host, run from apps/desktop after
# `npm run package -- --linux --x64`: only the .deb carries the package marker (the AppImage must keep updating itself),
# the package installs with apt, the installed app passes the native check as a normal user with Chromium's sandbox on
# and nothing changed by hand (no chmod, no sysctl), and removing the package leaves no program files behind.
# Never: publishes, uploads, disables a sandbox or runs anywhere but a throw-away CI host (it installs and removes).
set -euo pipefail
[ "${CI:-}" = true ] || { echo 'This installs a package: it runs on a CI host only.' >&2; exit 2; }

deb=$PWD/dist/autark-linux-x64.deb
appimage=$PWD/dist/autark-linux-x64.AppImage
test -f "$deb"
test -f "$appimage"
version=$(node -p "require('./package.json').version")

echo '== package marker: in the .deb, not in the AppImage'
work=$(mktemp -d)
chmod 755 "$appimage"
(cd "$work" && "$appimage" --appimage-extract 'resources/*' >/dev/null)
test -f "$work/squashfs-root/resources/app.asar"
test ! -e "$work/squashfs-root/resources/package-type"
dpkg-deb -x "$deb" "$work/deb"
test "$(cat "$work/deb/opt/Autark/resources/package-type")" = deb

echo '== control data and checksums'
dpkg-deb -I "$deb"
test "$(dpkg-deb -f "$deb" Package)" = autark
test "$(dpkg-deb -f "$deb" Version)" = "$(printf '%s' "$version" | tr - '~')" # a beta 0.3.76-beta.1 is packaged as 0.3.76~beta.1 (resources/linux/autark-update)
(cd dist && sha256sum autark-linux-x64.AppImage autark-linux-x64.deb)

echo '== install'
sudo apt-get update -qq
sudo apt-get install -y "$deb"
entry=/usr/share/applications/autark.desktop
cat "$entry"
grep -qx 'Exec=/opt/Autark/autark %U' "$entry"
grep -qx 'StartupWMClass=autark' "$entry" # the window's class: else the dock shows a second, plain icon
test -f /usr/share/metainfo/com.teydralab.workforce.metainfo.xml
test -f /usr/share/icons/hicolor/512x512/apps/autark.png # hicolor lists no 1024x1024 folder: that icon alone shows nowhere
# the update's root helper and its polkit action (src/main/updates/deb-self-update.ts): root's own, runnable, named
test "$(stat -c '%U:%G %a' /usr/lib/autark/update)" = 'root:root 755'
cmp /usr/lib/autark/update resources/linux/autark-update
policy=/usr/share/polkit-1/actions/com.teydralab.workforce.update.policy
test "$(stat -c '%U:%G %a' "$policy")" = 'root:root 644'
cmp "$policy" resources/linux/com.teydralab.workforce.update.policy
python3 -c 'import sys, xml.etree.ElementTree as xml; xml.parse(sys.argv[1])' "$policy"
grep -qx ' *curl' <<< "$(dpkg-query -W -f='${Depends}' autark | tr ',' '\n')" # the root helper reads the release feed with it; a here-string, as grep -q into a pipe can end it with Broken pipe under pipefail
ls -l /opt/Autark/chrome-sandbox
sysctl kernel.apparmor_restrict_unprivileged_userns || true
ls -l /etc/apparmor.d/autark || true

echo '== an earlier terminal install no longer hides the package (src/main/linux-package.ts, the real dpkg records)'
HOME="$work/home" XDG_DATA_HOME="$work/home/.local/share" APPIMAGE="$work/home/Applications/Autark.AppImage" VERSION="$version" \
  node --input-type=module -e '
    import assert from "node:assert/strict";
    import { existsSync, mkdirSync, writeFileSync } from "node:fs";
    import path from "node:path";
    import { ASIDE_SUFFIX, installerEntry, linuxPackageDeps, settleMenuEntry, signInProgram } from "./src/main/linux-package.ts";
    const deps = linuxPackageDeps(process.env.VERSION);
    const entry = path.join(deps.dataHome, "applications", "autark.desktop");
    mkdirSync(path.dirname(entry), { recursive: true });
    writeFileSync(entry, installerEntry(deps.home, deps.dataHome));
    assert.equal(settleMenuEntry(deps), "moved");
    assert.ok(!existsSync(entry) && existsSync(entry + ASIDE_SUFFIX));
    assert.equal(signInProgram(deps.appImage, deps), "/opt/Autark/autark");
  '

echo '== the installed app, as a normal user'
test "$(id -u)" != 0
sudo apt-get install -y --no-install-recommends gnome-keyring libsecret-tools xvfb xauth >/dev/null
AUTARK_LINUX_APP=/opt/Autark/autark AUTARK_NATIVE_RESULTS=test-results/deb xvfb-run -a dbus-run-session -- bash -euo pipefail -c '
  export XDG_CURRENT_DESKTOP=GNOME
  export GNOME_KEYRING_CONTROL=$(mktemp -d)
  export XDG_DATA_HOME=$(mktemp -d)
  mkdir -p "$XDG_DATA_HOME/keyrings" && printf login > "$XDG_DATA_HOME/keyrings/default"
  openssl rand -hex 32 | tr -d "\n" | gnome-keyring-daemon --daemonize --unlock --components=secrets --control-directory="$GNOME_KEYRING_CONTROL"
  bash ../../.github/release-ci/secret-service-ready.sh
  printf test-only-keyring-check | timeout 20 secret-tool store --label=Autark-CI-Check app autark-deb-check
  node scripts/native-release-check.cjs
'

echo '== remove'
sudo apt-get remove -y autark
for left in /opt/Autark/autark /usr/bin/autark "$entry" /etc/apparmor.d/autark /usr/lib/autark/update "$policy"; do
  if [ -e "$left" ]; then echo "still there after removal: $left" >&2; exit 1; fi
done
rm -rf "$work"
echo 'OK: the .deb installs, starts with the sandbox on and removes cleanly.'
