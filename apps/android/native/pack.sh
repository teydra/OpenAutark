#!/usr/bin/env bash
# Lays out what the website's app carries for the phone as a PC of its own (docs/PHONE_RUNTIME.md), where Gradle takes it for the flavour
# site alone: app/build/generated/phonepc/{jniLibs,assets}. Nothing of it is ever committed, and nothing of it is in the Play bundles.
# Owns: which files go into the APK under which name, and the empty library for each 32-bit processor.
# Never: fetches or compiles proot (proot/build.sh) or the runtime (apps/desktop/scripts/runtime-tarball.mjs), or leaves an old file lying.
# Run (Linux, Android NDK): pack.sh <proot/build.sh's output folder> <autark-runtime-linux-x64.tar.gz> [--test]
#   --test adds the emulator test's scripts; no release has them, build.ps1 refuses an APK with them
# The same input gives the same bytes. On a PC without Linux the finished folder comes from a run of phone-pc.yml or android-release.yml.
set -euo pipefail

proot="${1:?the output folder of proot/build.sh}"; runtime="${2:?autark-runtime-linux-x64.tar.gz}"; test="${3:-}"
[ -z "$test" ] || [ "$test" = --test ] || { echo "unknown argument $test" >&2; exit 2; }
android="$(cd "$(dirname "$0")/.." && pwd)"
to="$android/app/build/generated/phonepc"
ndk_version="$(sed -n 's/^NDK_VERSION=\([0-9.]*\).*/\1/p' "$android/native/proot/build.sh")" # the one place that names it
ndk="${ANDROID_HOME:-/no-android-sdk}/ndk/$ndk_version"
[ -d "$ndk" ] || ndk="${ANDROID_NDK_HOME:?no Android NDK $ndk_version}"
clang="$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/clang"

rm -rf "$to"; mkdir -p "$to/jniLibs" "$to/assets/phonepc/licenses"
for abi in arm64-v8a x86_64; do
  mkdir "$to/jniLibs/$abi"
  for name in libproot.so libproot-loader.so; do cp "$proot/$abi/$name" "$to/jniLibs/$abi/"; done
done
# The gate around an agent's code (code/CodeGate). Without it the app runs no code, so a 32-bit phone has none.
for pair in arm64-v8a:aarch64-linux-android26 x86_64:x86_64-linux-android26; do
  "$clang" --target="${pair##*:}" -std=gnu11 -O2 -Wall -Wextra -Werror -fPIC -fvisibility=hidden -ffile-prefix-map="$android=." -shared \
    -Wl,--build-id=none,-soname,libcodegate.so,-z,max-page-size=16384,-z,defs,-z,relro,-z,now \
    "$android/native/code/gate.c" "$android/native/code/jni.c" -o "$to/jniLibs/${pair%%:*}/libcodegate.so"
done
# Android installs an APK with native libraries only on a processor it finds a folder for. With the 64-bit ones alone, a 32-bit phone that
# runs Autark today could never update again. This library is empty and nothing loads it; there the switch says it needs a 64-bit phone.
for pair in armeabi-v7a:armv7a-linux-androideabi26 x86:i686-linux-android26; do
  mkdir "$to/jniLibs/${pair%%:*}"
  "$clang" --target="${pair##*:}" -shared -nostdlib -Wl,--build-id=none,-soname,libnone.so -x c /dev/null -o "$to/jniLibs/${pair%%:*}/libnone.so"
done
for text in NOTICE GPL-3.0 LGPL-3.0 ANDROID-NDK; do
  [ -s "$proot/licenses/$text.txt" ] || { echo "no $text.txt: without its licences proot goes into no app" >&2; exit 1; }
  cp "$proot/licenses/$text.txt" "$to/assets/phonepc/licenses/"
done
# Not .tar.gz: the packaging tool unpacks a .gz among the assets and drops the ending.
cp "$runtime" "$to/assets/phonepc/autark-runtime.tgz"
if [ -n "$test" ]; then mkdir "$to/assets/phonepc/tools"; cp "$android"/tools/phonepc/{turn,stand-in,dialects,plans,limit,clis,speed}.mjs "$to/assets/phonepc/tools/"; fi
find "$to" -type f -printf '%10s  %P\n' | sort -k2
