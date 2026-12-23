#!/usr/bin/env bash
# Builds proot for the phone (docs/PHONE_RUNTIME.md): the one native program the phone's Linux userland needs. Since Android 10
# an app may only run programs that came with its APK; proot is that program, and it loads everything else (Node, git, bash,
# the agent CLIs) from the app's own folder through its small loader, which comes with the APK as well.
# Owns: the pinned sources (Termux's proot, talloc) and their hashes, the static talloc, the 16 KB page alignment newer
# phones need, the two names Android unpacks (lib*.so), and what the licences ask for with them: notice, texts, source archive.
# Never: changes PRoot anywhere but in old-android.patch, takes a source without checking its hash, compiles a file that is not in the source archive, or puts a binary into the
# repository.
# Run (Linux, Android NDK): build.sh <output folder> [abi ...]
#   <output>/<abi>/libproot.so, libproot-loader.so   the APK's native libraries
#   <output>/licenses/*.txt                          the APK's assets/phonepc/licenses; NOTICE.txt is the one to show
#   <output>/autark-android-proot-source.tar.gz      lies beside the APK wherever that is offered (GPL-3.0, section 6 d)
# The archive holds this script too and builds the same bytes without a network; phone-pc.yml does exactly that on every run.
set -euo pipefail

PROOT_VERSION=5.1.107.105
PROOT_URL="https://github.com/termux/proot/archive/v${PROOT_VERSION}.zip"
PROOT_SHA256=d41ccba799f2998b19f13b89cf1bcc756cdd1f264f8d74f41fbf6bcf77990971
TALLOC_VERSION=2.6.0
TALLOC_URL="https://www.samba.org/ftp/talloc/talloc-${TALLOC_VERSION}.tar.gz"
TALLOC_SHA256=26e4cfaaf37ef924b453079fcc08ef5deb612caf6579b11fe29ebedd6f60d93d
NDK_VERSION=27.3.13750724 # another one gives other bytes and brings other notices; ANY_NDK=1 builds with it all the same
API=26 # the app's minSdk

here="$(cd "$(dirname "$0")" && pwd)"
out="$(mkdir -p "${1:?output folder}" && cd "$1" && pwd)"; shift
abis=("$@"); [ ${#abis[@]} -gt 0 ] || abis=(arm64-v8a x86_64)
# CI machines set ANDROID_NDK_HOME to whichever NDK is their newest: the wanted one beside it goes first.
ndk="${ANDROID_HOME:-/no-android-sdk}/ndk/$NDK_VERSION"
[ -f "$ndk/source.properties" ] && [ -z "${ANY_NDK:-}" ] || ndk="${ANDROID_NDK_HOME:-$ndk}"
[ -f "$ndk/source.properties" ] || { echo "no Android NDK at $ndk (ANDROID_NDK_HOME; sdkmanager --install 'ndk;$NDK_VERSION')" >&2; exit 2; }
ndk_found="$(sed -n 's/^Pkg.Revision *= *//p' "$ndk/source.properties")"
[ "$ndk_found" = "$NDK_VERSION" ] || [ -n "${ANY_NDK:-}" ] || { echo "Android NDK $ndk_found, wanted $NDK_VERSION" >&2; exit 2; }
llvm="$ndk/toolchains/llvm/prebuilt/linux-x86_64"; tools="$llvm/bin"
echo "NDK $ndk_found"

# Everything is compiled from the folder that becomes the source archive: nothing can go into the programs and be missing there.
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
archive=autark-android-proot-source
kit="$work/$archive"; mkdir -p "$kit/upstream"
cp -r "$here/build.sh" "$here/tls_align.c" "$here/signals.c" "$here/old-android.patch" "$here/talloc" "$here/licenses" "$kit/"
fetch() { # <address> <sha256> <name>: from beside this script when it runs in the unpacked archive, else from its publisher
  local to="$kit/upstream/$3"
  if [ -f "$here/upstream/$3" ]; then cp "$here/upstream/$3" "$to"; else curl -fsSL --retry 4 --retry-delay 3 -o "$to" "$1"; fi
  echo "$2  $to" | sha256sum -c - >/dev/null || { echo "wrong hash: $3 ($1)" >&2; exit 1; }
}
fetch "$PROOT_URL" "$PROOT_SHA256" "proot-${PROOT_VERSION}.zip"
fetch "$TALLOC_URL" "$TALLOC_SHA256" "talloc-${TALLOC_VERSION}.tar.gz"
mkdir "$work/src"
unzip -q "$kit/upstream/proot-${PROOT_VERSION}.zip" -d "$work/src"
patch -s -p1 -F0 -d "$work/src/proot-${PROOT_VERSION}" -i "$kit/old-android.patch"
tar -xzf "$kit/upstream/talloc-${TALLOC_VERSION}.tar.gz" -C "$work/src"
same="-ffile-prefix-map=$work=." # this folder's random name would stand in talloc's messages: other bytes on every run

for abi in "${abis[@]}"; do
  case "$abi" in
    arm64-v8a) target=aarch64-linux-android ;;
    x86_64) target=x86_64-linux-android ;;
    *) echo "unknown abi $abi" >&2; exit 2 ;;
  esac
  cc="$tools/${target}${API}-clang"
  build="$work/$abi"; mkdir -p "$build/talloc" "$out/$abi"
  cp -r "$work/src/proot-${PROOT_VERSION}" "$build/proot"
  # talloc alone needs none of Samba's configure: one C file and the few things its replace.h would have given (talloc/replace.h here).
  "$cc" -O2 "$same" -fPIC -I"$kit/talloc" -I"$work/src/talloc-${TALLOC_VERSION}" \
    -DTALLOC_BUILD_VERSION_MAJOR=2 -DTALLOC_BUILD_VERSION_MINOR=6 -DTALLOC_BUILD_VERSION_RELEASE=0 \
    -c "$work/src/talloc-${TALLOC_VERSION}/talloc.c" -o "$build/talloc/talloc.o"
  "$tools/llvm-ar" rcs "$build/talloc/libtalloc.a" "$build/talloc/talloc.o"
  "$cc" -O2 "$same" -fno-emulated-tls -c "$kit/tls_align.c" -o "$build/tls_align.o"
  "$cc" -O2 "$same" -c "$kit/signals.c" -o "$build/signals.o"
  # The flags go in through the environment: on make's command line they would replace the makefile's own += lines.
  # PROOT_UNBUNDLE_LOADER: the loader stays a file of its own (PROOT_LOADER names it at the start) – one that proot wrote out itself
  # could not be run on Android 10 and newer. -static: the same bytes run on a plain Linux too, so CI can try the arm64 build on an
  # arm64 machine, which no emulator there offers.
  proot_make() {
    env CC="$cc" STRIP="$tools/llvm-strip" OBJCOPY="$tools/llvm-objcopy" OBJDUMP="$tools/llvm-objdump" CFLAGS="$1 $same" \
      CPPFLAGS="-DARG_MAX=131072 -DVERSION=\\\"${PROOT_VERSION}\\\" -I$work/src/talloc-${TALLOC_VERSION}" \
      LDFLAGS="-static $build/tls_align.o $build/signals.o -L$build/talloc -Wl,-z,max-page-size=16384" LOADER_LDFLAGS="-Wl,-z,max-page-size=16384" \
      make -s -C "$build/proot/src" V=0 PROOT_UNBUNDLE_LOADER=/not-set "${@:2}"
  }
  # This one file calls strcmp and memset without their header, which the compiler refuses; the file itself stays as it was released.
  proot_make '-include string.h' extension/ashmem_memfd/ashmem_memfd.o
  proot_make '-w' proot loader/loader
  "$tools/llvm-strip" -o "$out/$abi/libproot.so" "$build/proot/src/proot"
  "$tools/llvm-strip" -o "$out/$abi/libproot-loader.so" "$build/proot/src/loader/loader"
  # A phone with 16 KB pages maps no program whose segments are aligned to less.
  for file in "$out/$abi"/lib*.so; do
    for align in $("$tools/llvm-readelf" -lW "$file" | awk '$1=="LOAD" { print $NF }'); do
      (( align >= 16384 )) || { echo "$abi/$(basename "$file"): segment aligned to $align" >&2; exit 1; }
    done
    for align in $("$tools/llvm-readelf" -lW "$file" | awk '$1=="TLS" { print $NF }'); do # tls_align.c says why
      [ "$abi" != arm64-v8a ] || (( align >= 64 )) || { echo "$abi/$(basename "$file"): thread-local part aligned to $align" >&2; exit 1; }
    done
    echo "$abi/$(basename "$file"): $(stat -c %s "$file") bytes, needs: $("$tools/llvm-readelf" -d "$file" 2>/dev/null | sed -n 's/.*NEEDED.*\[\(.*\)\]/\1/p' | tr '\n' ' ')"
  done
done

cat > "$kit/README.txt" <<EOF
The complete source of libproot.so and libproot-loader.so, two programs in Autark's app for Android.

  upstream/proot-${PROOT_VERSION}.zip    PRoot as the Termux project released it: GNU GPL, version 2 or any later version
                                 ${PROOT_URL}
  upstream/talloc-${TALLOC_VERSION}.tar.gz    talloc as Samba released it: GNU LGPL, version 3 or any later version (talloc.c is what is used)
                                 ${TALLOC_URL}
  talloc/replace.h               by Autark, Apache License 2.0: stands in for Samba's file of that name
  tls_align.c, signals.c         by Autark, Apache License 2.0: linked into libproot.so
  old-android.patch              by Autark, GNU GPL, version 2 or any later version: the change to PRoot's src/tracee/seccomp.c
  build.sh                       by Autark, Apache License 2.0: builds both programs from the files here
  licenses/                      the texts of the GNU GPL 3.0 and the GNU LGPL 3.0

The files in upstream/ are as they were released. What Autark changed about the programs: on 22 December 2026 PRoot's ashmem_memfd.c
is compiled with string.h included, tls_align.c and signals.c are linked in, and talloc is built with the replace.h here instead of
Samba's; on 23 December 2026 build.sh applies old-android.patch to PRoot (two more calls for Android 8 and 9).
Linked together, the programs are passed on under the GNU General Public License, version 3.

To build them (Linux with make, patch, unzip and the Android NDK ${NDK_VERSION}; no network needed):
  ANDROID_NDK_HOME=<the NDK's folder> bash build.sh <output folder>
To use changed programs in the app, put them into the APK under lib/<processor>/ and sign it with a key of your own, or build the
whole app from https://github.com/teydra/OpenAutark (apps/android; .github/workflows/phone-pc.yml shows every step).
EOF
# The same files always give the same archive, so its hash in the notice can be checked by whoever builds it again.
find "$kit" -type d -exec chmod 755 {} +; find "$kit" -type f -exec chmod 644 {} +
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00:00Z' --format=gnu -C "$work" -cf - "$archive" | gzip -9n > "$out/$archive.tar.gz"

rm -rf "$out/licenses"; cp -r "$kit/licenses" "$out/licenses"
# Android's C library and the compiler's helpers are linked in as well; their licences ask for their notices to come along.
cat "$llvm/sysroot/NOTICE" "$llvm/NOTICE" > "$out/licenses/ANDROID-NDK.txt"
cat > "$out/licenses/NOTICE.txt" <<EOF
Programs by others in this app

Autark is open source under the Apache License 2.0: https://github.com/teydra/OpenAutark
For the phone as a PC of its own the app also carries the following. Autark starts them as programs of their own.

PRoot ${PROOT_VERSION} (libproot.so and libproot-loader.so)
Copyright (C) 2015 STMicroelectronics, and the contributors to PRoot and Termux. GNU General Public License, version 2 or any
later version. Changed by Autark on 23 December 2026 (old-android.patch in the source below). Linked into it:
- talloc ${TALLOC_VERSION}, Copyright (C) Andrew Tridgell 2004, Stefan Metzmacher 2006. GNU Lesser General Public License, version 3 or
  any later version. talloc and its use are covered by that license.
- Android's C library and compiler helpers from the Android NDK ${ndk_found}, under the licenses in ANDROID-NDK.txt.
- three small files by Autark (replace.h, tls_align.c, signals.c), Apache License 2.0.
As a whole both programs are passed on under the GNU General Public License, version 3: you may use, study, share and change them
under its terms. They come WITHOUT ANY WARRANTY, to the extent permitted by law. The texts are GPL-3.0.txt and LGPL-3.0.txt.

Their complete source, with the script that builds them, is ${archive}.tar.gz. It lies beside the app's own
download, free of charge: https://github.com/teydra/OpenAutark/releases, in the release with this app's version.
SHA-256 $(sha256sum "$out/$archive.tar.gz" | cut -d' ' -f1)

Autark's runtime (autark-runtime.tgz)
Apache License 2.0. The parts by others in it are named with their licenses in its app/runtime-cli.mjs.LEGAL.txt and node_modules.

What is not in this app
The Linux itself (Alpine Linux with Node.js, git, bash, curl and ripgrep) is fetched by this phone when you switch this on, from
Alpine Linux's own server or, when that does not answer, from one of the mirrors Alpine lists. Each package has its own license:
https://pkgs.alpinelinux.org/packages names it, and https://gitlab.alpinelinux.org/alpine/aports leads to its source.
EOF
ls -l "$out/licenses" "$out/$archive.tar.gz"
