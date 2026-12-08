#!/usr/bin/env bash
# Owns: the one-line Linux install of Autark:
#   wget -qO- https://raw.githubusercontent.com/teydra/OpenAutark/main/scripts/install-linux.sh | bash
# It fetches the release AppImage (the same file as the download button), checks its SHA-256, puts it at
# ~/Applications/Autark.AppImage, adds the app menu entry with the icon and starts it. Running it again installs the
# newest version over the old one. The in-app updater replaces whatever file Autark was started from ($APPIMAGE), so it
# keeps this one current; the name carries no version number so that it never moves.
# Why it exists: a browser download is not executable, so a double-click on the AppImage does nothing.
# Never: runs as root, touches Autark's data (~/.config/Autark), or installs a system package that is already there.
# libfuse2 is not needed (static AppImage runtime).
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
    wget -q --show-progress --tries=3 -O "$2" "$1"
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

main() {
  local base=https://github.com/teydra/OpenAutark/releases/latest/download
  local asset=autark-linux-x64.AppImage

  [ "$(uname -s)" = Linux ] || die 'this is the Linux installer. Other systems: https://openautark.com'
  [ "$(uname -m)" = x86_64 ] || die "Autark for Linux is built for x64 only; this PC is $(uname -m)."
  [ "$(id -u)" -ne 0 ] || die 'run it as your normal user, without sudo. It asks for the password itself if needed.'
  [ -n "${HOME:-}" ] || die 'HOME is not set.'
  local glibc
  glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}') || true
  if [ -n "$glibc" ] && [ "$(printf '2.32\n%s\n' "$glibc" | sort -V | head -n1)" != 2.32 ]; then
    die "Autark needs glibc 2.32 or newer (for example Ubuntu 22.04); this system has $glibc."
  fi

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
  fetch "$base/$asset" "$work/$asset" || die 'download failed. Check the connection and run the line again.'
  fetch "$base/SHA256SUMS.txt" "$work/SHA256SUMS.txt" || die 'could not download the checksums.'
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
Comment=Local-first AI workforce: agents, chats, tasks and a calm to-do list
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
  say 'Open it from your app menu. It updates itself from inside the app.'
  if [ -z "${AUTARK_NO_START:-}" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    say 'Starting Autark now …'
    setsid -f "$app" >/dev/null 2>&1 </dev/null || say 'Could not start it from here; open it from the app menu.'
  fi
}

main "$@"
