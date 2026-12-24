#!/usr/bin/env bash
# Owns: the one-line Linux install of Autark:
#   wget -qO- https://raw.githubusercontent.com/teydra/OpenAutark/main/scripts/install-linux.sh | bash
# On Ubuntu, Debian, Mint and their relatives (apt and dpkg, /etc/os-release names debian or ubuntu) it fetches the release
# .deb, checks its SHA-256 and installs it with apt (sudo once); no AppImage, no AppArmor profile: the package has its own
# sandbox helper and polkit update policy. AUTARK_FORMAT=appimage asks for the AppImage there too. Everywhere else:
# it fetches the release AppImage (the same file as the download button), checks its SHA-256, puts it at
# ~/Applications/Autark.AppImage, adds the app menu entry with the icon and starts it. Running it again installs the
# version the website offers at that moment: the AppImage takes the place of whatever is there, also of a newer beta; a
# newer installed package stays, because apt does not go back a version by itself. The in-app updater replaces whatever
# file Autark was started from ($APPIMAGE), so it keeps this one current; the name carries no version number so that it
# never moves.
# Why it exists: a browser download is not executable, so a double-click on the AppImage does nothing.
# On Ubuntu 23.10 and newer it also adds one AppArmor profile for that file (sudo once), so that Autark's browser sandbox
# works; a refused password skips only this and says so.
# Never: runs as root, touches Autark's data (~/.config/Autark), changes the system-wide user namespace switch, or
# installs a system package that is already there.
# libfuse2 is not needed (static AppImage runtime).
# The file comes through openautark.com/get/, which leads to it in the GitHub release the website offers, and its checksum
# from the website itself: both always belong to the same version. GitHub's newest release need not hold a checksum list.
#
# AUTARK_NO_START=1  install only, do not start Autark.

set -euo pipefail

# Everything sits in functions and runs from the last line, so a download cut off half way runs nothing.

say() { printf '%s\n' "$*"; }
die() { printf 'Autark install: %s\n' "$*" >&2; exit 1; }

fetch() { # fetch <url> <file>
  if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 3 --progress-bar -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q --show-progress --progress=bar:force:noscroll --tries=3 -O "$2" "$1"
  else
    die 'curl or wget is needed.'
  fi
}

has_lib() { # has_lib <soname>; ldconfig lives in /sbin, which is not on every user's PATH
  local ldconfig
  ldconfig=$(command -v ldconfig || echo /sbin/ldconfig)
  "$ldconfig" -p 2>/dev/null | grep -F "$1 " >/dev/null
}

has_command() { command -v "$1" >/dev/null 2>&1; }

# What Autark needs from the system and does not carry itself. Prints one word per missing part.
missing_parts() {
  has_lib libnss3.so || echo nss
  has_lib libasound.so.2 || echo alsa
  has_command fusermount3 || has_command fusermount || echo fuse
}

install_missing() {
  local missing part packages=()
  missing=$(missing_parts)
  [ -n "$missing" ] || return 0
  if ! has_command apt-get; then
    say "Missing on this system: ${missing//$'\n'/ } (nss = NSS libraries, alsa = ALSA library, fuse = fusermount3)."
    say 'Install them with your package manager if Autark does not start.'
    return 0
  fi
  say "Autark needs a few system packages (${missing//$'\n'/ }). Linux may ask for your password once."
  local sudo=()
  [ "$(id -u)" -eq 0 ] || sudo=(sudo)
  # </dev/null: apt must not read the rest of this script from the pipe. sudo asks on the terminal itself.
  "${sudo[@]}" apt-get update </dev/null || say 'Could not refresh the package lists, trying anyway.'
  for part in $missing; do
    case $part in
      nss) packages+=(libnss3) ;;
      # Ubuntu 24.04+ and Debian 13 renamed the package.
      alsa) if apt-cache show libasound2t64 >/dev/null 2>&1; then packages+=(libasound2t64); else packages+=(libasound2); fi ;;
      fuse) packages+=(fuse3) ;;
    esac
  done
  "${sudo[@]}" apt-get install -y --no-install-recommends "${packages[@]}" </dev/null \
    || die "could not install: ${packages[*]}. Install them yourself, then run this line again."
}

# A quoted argument of a desktop entry's Exec= line (Desktop Entry spec: escape \ " ` $, and % is %%).
exec_quote() {
  printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\\\\\/g' -e 's/["`$]/\\\\&/g' -e 's/%/%%/g')"
}

# Ubuntu 23.10 and newer let only programs named by AppArmor make user namespaces, which Chromium's sandbox needs; without
# that the AppImage starts with --no-sandbox. The profile names exactly the installed file; the system-wide switch stays.
# The profile line is the app's own (apps/desktop/src/host/linux-sandbox.ts; a test holds the two together).
sandbox_profile() { # sandbox_profile <file> <uid>
  local file=$1 literal='' i c
  case $file in /*) ;; *) return 1 ;; esac
  case $file in *[[:cntrl:]]*) return 1 ;; esac
  # AppArmor reads these as pattern or quoting characters, also inside quotes.
  for ((i = 0; i < ${#file}; i++)); do
    c=${file:i:1}
    case $c in \\ | '"' | '*' | '?' | '[' | ']' | '{' | '}' | '^') literal+=\\ ;; esac
    literal+=$c
  done
  printf 'abi <abi/4.0>, profile autark-appimage-%s "%s" flags=(unconfined) { userns, }\n' "$2" "$literal"
}

sandbox_needed() { # only where the switch is on and AppArmor can name a program (Ubuntu and its relatives)
  local switch=${AUTARK_USERNS_SWITCH:-/proc/sys/kernel/apparmor_restrict_unprivileged_userns}
  [ "$(cat "$switch" 2>/dev/null || true)" = 1 ] && [ -e "${AUTARK_APPARMOR_DIR:-/etc/apparmor.d}/abi/4.0" ] \
    && { has_command apparmor_parser || [ -x /usr/sbin/apparmor_parser ]; }
}

setup_sandbox() { # setup_sandbox <installed file>; never fails the install
  sandbox_needed || return 0
  local file uid target profile
  uid=$(id -u)
  target=${AUTARK_APPARMOR_DIR:-/etc/apparmor.d}/autark-appimage-$uid
  file=$(readlink -f -- "$1") || file=$1 # AppArmor matches the path behind any link
  if ! profile=$(sandbox_profile "$file" "$uid"); then
    say 'Skipped the sandbox setup: an AppArmor profile cannot name this path (control characters).'
    say 'Autark starts without the browser sandbox.'
    return 0
  fi
  if [ "$(cat "$target" 2>/dev/null || true)" = "$profile" ]; then
    say 'Browser sandbox: already set up.'
    return 0
  fi
  say 'Setting up the browser sandbox (one AppArmor profile for Autark). Linux may ask for your password once.'
  # sudo asks on the terminal itself; its input here is the profile.
  if has_command sudo && printf '%s\n' "$profile" | sudo tee "$target" >/dev/null; then
    if sudo apparmor_parser -r "$target" </dev/null; then
      say 'Browser sandbox is set up. If Autark is running, quit it from its tray icon and open it again.'
      return 0
    fi
    sudo rm -f "$target" </dev/null || true
  fi
  say 'Skipped the sandbox setup. Autark is installed, but it starts without the browser sandbox.'
  say 'Run this install line again to set it up.'
}

# Ubuntu, Debian, Mint and their relatives get the .deb (apt installs it with its libraries and the in-app updater can
# replace it); everything else gets the AppImage. AUTARK_FORMAT=appimage asks for the AppImage on a Debian-like system.
use_deb() {
  [ "${AUTARK_FORMAT:-}" != appimage ] || return 1
  has_command apt-get && has_command dpkg || return 1
  local ids
  ids=$(. "${AUTARK_OS_RELEASE:-/etc/os-release}" 2>/dev/null && printf '%s %s' "${ID:-}" "${ID_LIKE:-}") || return 1
  case " $ids " in *" debian "* | *" ubuntu "*) return 0 ;; esac
  return 1
}

# Prints the installed version when it is newer than the one in the package file.
# Otherwise apt-get install -y would try to downgrade the newer package and fail.
newer_installed() { # newer_installed <package file>
  local have offered
  have=$(dpkg-query -W -f '${db:Status-Status} ${Version}' autark 2>/dev/null) || return 1
  case $have in 'installed '*) have=${have#installed } ;; *) return 1 ;; esac # a removed package can leave its record
  offered=$(dpkg-deb -f "$1" Version) || return 1
  dpkg --compare-versions "$have" gt "$offered" || return 1
  printf '%s' "${have/\~/-}" # the package writes 1.2.3-beta.4 as 1.2.3~beta.4
}

install_deb() {
  local base=https://openautark.com/get
  local asset=autark-linux-x64.deb
  has_command sudo || die "sudo is needed to install the package. Run these two lines as root:
  wget -O $asset $base/linux-deb &&
  apt-get install ./$asset"

  # Not in the home folder: apt reads the file as its own user and must be able to open it.
  work=$(mktemp -d)
  chmod 755 "$work"
  trap 'rm -rf "$work"' EXIT

  say 'Downloading Autark (about 130 MB) …'
  fetch "$base/linux-deb" "$work/$asset" || die 'download failed. Check the connection and run the line again.'
  fetch "$base/checksums" "$work/SHA256SUMS.txt" || die 'could not download the checksums.'
  local want got
  want=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1; exit }' "$work/SHA256SUMS.txt")
  [ -n "$want" ] || die "SHA256SUMS.txt has no line for $asset."
  got=$(sha256sum "$work/$asset" | awk '{print $1}')
  [ "$got" = "$want" ] || die 'the download does not match its published checksum. Nothing was installed; run the line again.'
  echo 'Checksum OK (SHA-256 matches the published value).'
  chmod 644 "$work/$asset"

  local newer
  if newer=$(newer_installed "$work/$asset"); then
    say "Autark $newer is already installed. It is newer than the version openautark.com offers, so it stays."
    say 'Open it from your app menu. It updates itself from inside the app.'
    return 0
  fi

  say 'Installing Autark. Linux asks for your password once.'
  # </dev/null: apt must not read the rest of this script from the pipe. sudo asks on the terminal itself.
  sudo apt-get update </dev/null || say 'Could not refresh the package lists, trying anyway.'
  sudo apt-get install -y "$work/$asset" </dev/null \
    || die 'could not install the package. Fix what apt reports above, then run this line again.'

  say ''
  say 'Autark is installed. Open it from your app menu. It updates itself from inside the app.'
  if [ -e "$HOME/Applications/Autark.AppImage" ]; then
    say 'The older AppImage copy in ~/Applications stays where it is; the app menu now starts the installed package.'
  fi
  if [ -z "${AUTARK_NO_START:-}" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && [ -x /opt/Autark/autark ]; then
    say 'Starting Autark now …'
    setsid -f /opt/Autark/autark >/dev/null 2>&1 </dev/null || say 'Could not start it from here; open it from the app menu.'
  fi
}

install_appimage() {
  local base=https://openautark.com/get
  local asset=autark-linux-x64.AppImage
  local data=${XDG_DATA_HOME:-$HOME/.local/share}
  local dir=$HOME/Applications
  local app=$dir/Autark.AppImage
  local icon=$data/icons/autark.png
  local entry=$data/applications/autark.desktop

  install_missing

  mkdir -p "$dir" "$data/icons" "$data/applications"
  # In the target folder, so the final move is a rename: a running Autark keeps its old file.
  work=$(mktemp -d "$dir/.autark-install.XXXXXX")
  trap 'rm -rf "$work"' EXIT

  say 'Downloading Autark (about 150 MB) …'
  fetch "$base/linux" "$work/$asset" || die 'download failed. Check the connection and run the line again.'
  fetch "$base/checksums" "$work/SHA256SUMS.txt" || die 'could not download the checksums.'
  local want got
  want=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1; exit }' "$work/SHA256SUMS.txt")
  [ -n "$want" ] || die "SHA256SUMS.txt has no line for $asset."
  got=$(sha256sum "$work/$asset" | awk '{print $1}')
  [ "$got" = "$want" ] || die 'the download does not match its published checksum. Nothing was installed; run the line again.'
  chmod 755 "$work/$asset"

  local inside=usr/share/icons/hicolor/1024x1024/apps/autark.png
  if (cd "$work" && "./$asset" --appimage-extract "$inside" >/dev/null 2>&1) && [ -f "$work/squashfs-root/$inside" ]; then
    cp "$work/squashfs-root/$inside" "$icon"
  else
    say 'Could not read the icon from the AppImage; the menu entry shows a standard icon.'
  fi

  mv -f "$work/$asset" "$app"

  cat >"$entry" <<EOF
[Desktop Entry]
Type=Application
Name=Autark
Comment=A small AI company on your own PC: agents, chats, tasks and a calm to-do list
Exec=$(exec_quote "$app") %U
Icon=$icon
Terminal=false
Categories=Office;
StartupWMClass=autark
EOF
  chmod 644 "$entry"
  if has_command update-desktop-database; then update-desktop-database "$data/applications" >/dev/null 2>&1 || true; fi

  say ''
  say "Autark is installed: $app"
  setup_sandbox "$app"
  say 'Open it from your app menu. It updates itself from inside the app.'
  if [ -z "${AUTARK_NO_START:-}" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    say 'Starting Autark now …'
    setsid -f "$app" >/dev/null 2>&1 </dev/null || say 'Could not start it from here; open it from the app menu.'
  fi
}

main() {
  [ "$(uname -s)" = Linux ] || die 'this is the Linux installer. Other systems: https://openautark.com'
  [ "$(uname -m)" = x86_64 ] || die "Autark for Linux is built for x64 only; this PC is $(uname -m)."
  [ "$(id -u)" -ne 0 ] || die 'run it as your normal user, without sudo. It asks for the password itself if needed.'
  [ -n "${HOME:-}" ] || die 'HOME is not set.'
  local glibc
  glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}') || true
  if [ -n "$glibc" ] && [ "$(printf '2.32\n%s\n' "$glibc" | sort -V | head -n1)" != 2.32 ]; then
    die "Autark needs glibc 2.32 or newer (for example Ubuntu 22.04); this system has $glibc."
  fi
  if use_deb; then install_deb; else install_appimage; fi
}

main "$@"
