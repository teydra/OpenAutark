#!/bin/sh
# Installs Autark's headless runtime on a Linux x64 PC without the desktop app (a cloud VM, a server) and optionally starts
# it, so the PC can join a company as a linked PC. Packed by scripts/runtime-tarball.mjs; attached to each release.
#   sh install-runtime.sh [runtime arguments, used with AUTARK_START=1]
# Environment (all optional):
#   AUTARK_TARBALL  a local autark-runtime-linux-x64.tar.gz (uploaded to the VM); its hash comes from AUTARK_SHA256 or
#                   the .sha256 file next to it. Without it the tarball is downloaded (curl honours HTTPS_PROXY).
#   AUTARK_VERSION  release to download, e.g. 0.3.75 or v0.3.75-beta.1; default the newest release.
#   AUTARK_BASE_URL download folder instead of github.com/teydra/OpenAutark/releases/... (a host the VM may reach).
#   AUTARK_PREFIX   install folder; default /opt/autark-runtime as root, else ~/.local/share/autark-runtime.
#   AUTARK_BIN_DIR  where the launcher `autark-runtime` goes; default /usr/local/bin as root, else ~/.local/bin.
#   AUTARK_DATA     the runtime's data folder; default ~/.autark-runtime-data (also its log and pid file).
#   AUTARK_START=1  (re)start the runtime in the background after installing.
#   AUTARK_JOIN     the one-time join code; passed to the runtime through the environment only, never printed or saved.
#   AUTARK_SHM      the writable folder used where HOME is read-only (2.1.87); default /dev/shm. HOME becomes
#                   <it>/autark-home for the install, the launcher and the runtime, so the install folder, launcher, data
#                   and npm cache land there unless set above; a read-only TMPDIR (or /tmp) becomes <it>/autark-tmp.
# Codex cloud: HOME and /tmp are read-only there and only /dev/shm is writable, which every turn's fresh container
# empties – so on Codex this is a reinstall per turn, by design: run it at the start of each turn (with a fresh join code
# when the PC is to be linked again; its data went with the container).
# Rerunning replaces the installed files and, with AUTARK_START=1, the running runtime.
set -eu
umask 077

say() { printf 'autark-runtime: %s\n' "$*"; }
die() { printf 'autark-runtime: %s\n' "$*" >&2; exit 1; }
# Whether mkdir -p "$1" could work: a folder can be made in the nearest folder of it that exists (tried, not `test -w`,
# which says yes to root on a read-only file system).
writable() {
  w=$1
  while [ ! -e "$w" ]; do w=$(dirname "$w"); done
  [ -d "$w" ] || return 1
  w=$(mktemp -d "$w/.autark-probe.XXXXXX" 2>/dev/null) || return 1
  rmdir "$w"
}

asset=autark-runtime-linux-x64.tar.gz
[ "$(uname -s)" = Linux ] || die "this runtime is for Linux; this PC runs $(uname -s)."
case "$(uname -m)" in x86_64 | amd64) ;; *) die "this runtime is for x86_64; this PC is $(uname -m)." ;; esac

shm=${AUTARK_SHM:-/dev/shm}
volatile=
# Only a HOME that is set and read-only moves: an unset one (cloud-init, env -i) keeps the paths it had, which never are RAM.
if [ -n "${HOME:-}" ] && ! writable "$HOME" && writable "$shm"; then
  volatile=1
  export HOME="$shm/autark-home"
  mkdir -p "$HOME"
  export npm_config_cache="${npm_config_cache:-$HOME/.npm}"
  say "HOME is read-only here: installing under $shm, which is emptied with this container (on Codex: every turn)"
fi
tmp=${TMPDIR:-/tmp}; tmpmoved=
if ! writable "$tmp" && writable "$shm"; then
  tmp=$shm/autark-tmp; tmpmoved=1
  mkdir -p "$tmp"
  export TMPDIR="$tmp"
fi

if [ "$(id -u)" = 0 ] && [ -z "$volatile" ]; then
  prefix=${AUTARK_PREFIX:-/opt/autark-runtime}; bindir=${AUTARK_BIN_DIR:-/usr/local/bin}
else
  prefix=${AUTARK_PREFIX:-$HOME/.local/share/autark-runtime}; bindir=${AUTARK_BIN_DIR:-$HOME/.local/bin}
fi
data=${AUTARK_DATA:-$HOME/.autark-runtime-data}

# Node 22.16 is the first 22 whose node:sqlite has all the runtime uses (isTransaction, the timeout option, Symbol.dispose).
node=${AUTARK_NODE:-$(command -v node || true)}
[ -n "$node" ] || die "Node.js 22.16 or newer is needed and none was found. Install it (https://nodejs.org) and run this again."
version=$("$node" -p process.versions.node 2>/dev/null) || die "$node does not run."
major=${version%%.*}; rest=${version#*.}; minor=${rest%%.*}
if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 16 ]; }; then
  die "Node.js 22.16 or newer is needed; $node is $version. Install a newer one and run this again."
fi

sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

work=$(mktemp -d "$tmp/autark-runtime.XXXXXX")
trap 'rm -rf "$work"' EXIT INT TERM

if [ -n "${AUTARK_TARBALL:-}" ]; then
  [ -f "$AUTARK_TARBALL" ] || die "AUTARK_TARBALL $AUTARK_TARBALL is not a file."
  tarball=$AUTARK_TARBALL
  if [ -n "${AUTARK_SHA256:-}" ]; then expected=$AUTARK_SHA256
  elif [ -f "$AUTARK_TARBALL.sha256" ]; then expected=$(cut -d' ' -f1 "$AUTARK_TARBALL.sha256")
  else die "no hash for $AUTARK_TARBALL: put $asset.sha256 next to it or set AUTARK_SHA256."
  fi
else
  command -v curl >/dev/null 2>&1 || die "curl is needed to download the runtime (or set AUTARK_TARBALL to a local file)."
  if [ -n "${AUTARK_BASE_URL:-}" ]; then base=${AUTARK_BASE_URL%/}
  elif [ -n "${AUTARK_VERSION:-}" ]; then base="https://github.com/teydra/OpenAutark/releases/download/v${AUTARK_VERSION#v}"
  else base=https://github.com/teydra/OpenAutark/releases/latest/download
  fi
  say "downloading $base/$asset"
  curl -fsSL --retry 3 -o "$work/$asset" "$base/$asset" \
    || die "download failed. Where the network blocks it, copy $asset and $asset.sha256 to this PC and set AUTARK_TARBALL."
  curl -fsSL --retry 3 -o "$work/$asset.sha256" "$base/$asset.sha256" || die "download of $asset.sha256 failed."
  tarball=$work/$asset; expected=$(cut -d' ' -f1 "$work/$asset.sha256")
fi
actual=$(sha256 "$tarball")
[ "$actual" = "$expected" ] || die "sha256 mismatch for $tarball: expected $expected, got $actual. Nothing was installed."

mkdir -p "$work/new"
tar -xzf "$tarball" -C "$work/new" --strip-components=1 --no-same-owner
[ -f "$work/new/app/runtime-cli.mjs" ] || die "$tarball holds no app/runtime-cli.mjs."
umask 022
mkdir -p "$(dirname "$prefix")" "$bindir"
rm -rf "$prefix.new" "$prefix.old"
cp -R "$work/new" "$prefix.new"
[ ! -e "$prefix" ] || mv "$prefix" "$prefix.old"
mv "$prefix.new" "$prefix"
rm -rf "$prefix.old"

launcher=$bindir/autark-runtime
relocate=
if [ -n "$volatile" ] || [ -n "$tmpmoved" ]; then # a shell of this container still has the read-only HOME (and TMPDIR)
  # The same probe as writable() above: `test -w` says yes to root on a read-only file system.
  relocate='w() { d=$1; while [ ! -e "$d" ]; do d=$(dirname "$d"); done; [ -d "$d" ] && d=$(mktemp -d "$d/.autark-probe.XXXXXX" 2>/dev/null) && rmdir "$d"; }'
fi
if [ -n "$volatile" ]; then
  relocate="$relocate
{ [ -n \"\${HOME:-}\" ] && w \"\$HOME\"; } || { export HOME='$HOME'; mkdir -p \"\$HOME\"; }
export npm_config_cache=\"\${npm_config_cache:-\$HOME/.npm}\""
fi
if [ -n "$tmpmoved" ]; then
  relocate="$relocate
w \"\${TMPDIR:-/tmp}\" || { export TMPDIR='$tmp'; mkdir -p \"\$TMPDIR\"; }"
fi
cat > "$launcher.tmp" <<EOF
#!/bin/sh
# Autark headless runtime, written by install-runtime.sh. --data and --peer are defaults; arguments override them.
$relocate
node=\${AUTARK_NODE:-$node}
[ -x "\$node" ] || node=node
data=1 peer=1
for arg in "\$@"; do case \$arg in --data) data= ;; --peer) peer= ;; esac; done
[ -z "\$peer" ] || set -- --peer off "\$@"
[ -z "\$data" ] || set -- --data "\${AUTARK_DATA:-\$HOME/.autark-runtime-data}" "\$@"
exec "\$node" --disable-warning=ExperimentalWarning "$prefix/app/runtime-cli.mjs" "\$@"
EOF
chmod 755 "$launcher.tmp"
mv "$launcher.tmp" "$launcher"
say "installed $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$prefix/package.json" | head -n 1) in $prefix, launcher $launcher"
case ":$PATH:" in *":$bindir:"*) ;; *) say "note: $bindir is not on PATH; run $launcher" ;; esac

[ "${AUTARK_START:-}" = 1 ] || exit 0

umask 077
mkdir -p "$data"
pidfile=$data/runtime-cli.pid; log=$data/runtime-cli.log
if [ -f "$pidfile" ]; then
  old=$(cat "$pidfile")
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null && grep -q runtime-cli.mjs "/proc/$old/cmdline" 2>/dev/null; then
    say "stopping the running runtime (pid $old)"
    kill "$old"
    i=0; while kill -0 "$old" 2>/dev/null && [ $i -lt 30 ]; do sleep 0.5; i=$((i + 1)); done
    ! kill -0 "$old" 2>/dev/null || kill -9 "$old"
  fi
  rm -f "$pidfile"
fi
# stdout carries the person token (src/runtime/cli.ts): it goes nowhere, never into the log.
AUTARK_DATA=$data nohup "$launcher" --data "$data" "$@" >/dev/null 2>>"$log" &
pid=$!
echo "$pid" > "$pidfile"
i=0; port=
while [ $i -lt 60 ]; do
  kill -0 "$pid" 2>/dev/null || { tail -n 20 "$log" >&2; die "the runtime stopped while starting; log: $log"; }
  port=$("$node" -e 'try{const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(r.pid===Number(process.argv[2]))console.log(r.port)}catch{}' "$data/runtime.json" "$pid")
  [ -z "$port" ] || break
  sleep 0.5; i=$((i + 1))
done
[ -n "$port" ] || die "the runtime (pid $pid) did not report ready within 30 s; log: $log"
say "running: pid $pid, port $port (127.0.0.1), data $data, log $log"
