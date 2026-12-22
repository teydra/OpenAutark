#!/usr/bin/env bash
# Builds proot for the phone (docs/PHONE_RUNTIME.md): the one native program the phone's Linux userland needs. Since Android 10
# an app may only run programs that came with its APK; proot is that program, and it loads everything else (Node, git, bash,
# the agent CLIs) from the app's own folder through its small loader, which comes with the APK as well.
# Owns: the pinned sources (Termux's proot, talloc) and their hashes, the static talloc, the 16 KB page alignment newer
# phones need, and the two names Android unpacks (lib*.so): libproot.so and libproot-loader.so per processor.
# Never: takes a source without checking its hash, or puts a binary into the repository.
# Run (Linux, Android NDK): build.sh <output folder> [abi ...]   -> <output>/<abi>/libproot.so, libproot-loader.so, <output>/NOTICE.txt
set -euo pipefail

PROOT_VERSION=5.1.107.105
PROOT_URL="https://github.com/termux/proot/archive/v${PROOT_VERSION}.zip"
PROOT_SHA256=d41ccba799f2998b19f13b89cf1bcc756cdd1f264f8d74f41fbf6bcf77990971
TALLOC_VERSION=2.6.0
TALLOC_URL="https://www.samba.org/ftp/talloc/talloc-${TALLOC_VERSION}.tar.gz"
TALLOC_SHA256=26e4cfaaf37ef924b453079fcc08ef5deb612caf6579b11fe29ebedd6f60d93d
API=26 # the app's minSdk

here="$(cd "$(dirname "$0")" && pwd)"
out="$(mkdir -p "${1:?output folder}" && cd "$1" && pwd)"; shift
abis=("$@"); [ ${#abis[@]} -gt 0 ] || abis=(arm64-v8a x86_64)
ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-${ANDROID_NDK_LATEST_HOME:-}}}"
[ -d "$ndk" ] || { echo 'no Android NDK (ANDROID_NDK_HOME)' >&2; exit 2; }
tools="$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin"
echo "NDK $(sed -n 's/^Pkg.Revision *= *//p' "$ndk/source.properties")"

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
fetch() { curl -fsSL --retry 4 --retry-delay 3 -o "$3" "$1"; echo "$2  $3" | sha256sum -c - >/dev/null || { echo "wrong hash: $1" >&2; exit 1; }; }
fetch "$PROOT_URL" "$PROOT_SHA256" "$work/proot.zip"
fetch "$TALLOC_URL" "$TALLOC_SHA256" "$work/talloc.tar.gz"
mkdir "$work/src"; unzip -q "$work/proot.zip" -d "$work/src"; tar -xzf "$work/talloc.tar.gz" -C "$work/src"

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
  "$cc" -O2 -fPIC -I"$here/talloc" -I"$work/src/talloc-${TALLOC_VERSION}" \
    -DTALLOC_BUILD_VERSION_MAJOR=2 -DTALLOC_BUILD_VERSION_MINOR=6 -DTALLOC_BUILD_VERSION_RELEASE=0 \
    -c "$work/src/talloc-${TALLOC_VERSION}/talloc.c" -o "$build/talloc/talloc.o"
  "$tools/llvm-ar" rcs "$build/talloc/libtalloc.a" "$build/talloc/talloc.o"
  "$cc" -O2 -fno-emulated-tls -c "$here/tls_align.c" -o "$build/tls_align.o"
  "$cc" -O2 -c "$here/signals.c" -o "$build/signals.o"
  # The flags go in through the environment: on make's command line they would replace the makefile's own += lines.
  # PROOT_UNBUNDLE_LOADER: the loader stays a file of its own (PROOT_LOADER names it at the start) – one that proot wrote out itself
  # could not be run on Android 10 and newer. -static: the same bytes run on a plain Linux too, so CI can try the arm64 build on an
  # arm64 machine, which no emulator there offers.
  proot_make() {
    env CC="$cc" STRIP="$tools/llvm-strip" OBJCOPY="$tools/llvm-objcopy" OBJDUMP="$tools/llvm-objdump" CFLAGS="$1" \
      CPPFLAGS="-DARG_MAX=131072 -DVERSION=\\\"${PROOT_VERSION}\\\" -I$work/src/talloc-${TALLOC_VERSION}" \
      LDFLAGS="-static $build/tls_align.o $build/signals.o -L$build/talloc -Wl,-z,max-page-size=16384" LOADER_LDFLAGS="-Wl,-z,max-page-size=16384" \
      make -s -C "$build/proot/src" V=0 PROOT_UNBUNDLE_LOADER=/not-set "${@:2}"
  }
  # This one file calls strcmp and memset without their header, which the compiler refuses; the source stays as it was released.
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

cp "$work/src/proot-${PROOT_VERSION}/COPYING" "$out/COPYING.proot"
{
  echo "This app carries two separate programs beside its own code:"
  echo "proot ${PROOT_VERSION} (libproot.so, libproot-loader.so), GPL-2.0, source: ${PROOT_URL} (sha256 ${PROOT_SHA256})"
  echo "with talloc ${TALLOC_VERSION}, LGPL-3.0-or-later, source: ${TALLOC_URL} (sha256 ${TALLOC_SHA256})"
  echo "Unchanged sources; the build is apps/android/native/proot/build.sh in https://github.com/teydra/OpenAutark"
} > "$out/NOTICE.txt"
