#!/usr/bin/env bash
# The test app and the headless runtime of one commit on GitHub, built as .github/workflows/phone-pc.yml does it, without that one's tests.
# Owns: which commit it is ("--before": the state of main it was joined with last), and the kit's own way into the app (app/src/phonepc) laid
# on its tree. Leaves the tree in $RUNNER_TEMP/app, for its meeting server, and app.txt with the commit.
# Run on a build server: app-of.sh <commit> <output folder> [--before]
set -euo pipefail
commit="$1"; out="$2"; app="$RUNNER_TEMP/app"
[ "${3:-}" != --before ] || commit="$(gh api "repos/$GITHUB_REPOSITORY/compare/main...$commit" --jq .merge_base_commit.sha)"
git fetch -q --depth=1 origin "$commit"
git worktree add -q --detach "$app" "$commit"
git -C "$app" checkout -q "$GITHUB_SHA" -- apps/android/app/src/phonepc
mkdir -p "$out"; git -C "$app" log -1 --format='%H %s' "$commit" | tee "$out/app.txt"
cd "$app"
ndk="$(sed -n 's/^NDK_VERSION=\([0-9.]*\).*/\1/p' apps/android/native/proot/build.sh)"
[ -d "$ANDROID_HOME/ndk/$ndk" ] || (yes || true) | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --install "ndk;$ndk" >/dev/null
bash apps/android/native/proot/build.sh "$RUNNER_TEMP/proot"
(cd apps/desktop
  npm ci --ignore-scripts --no-fund --no-audit && node scripts/build.mjs --only cli,wf,ui && node scripts/runtime-tarball.mjs
  ui=../android/app/build/generated/ui; mkdir -p "$ui" && cp -r app/ui "$ui/ui" && node scripts/ui-list.mjs "$ui/ui")
npm ci --prefix services/remote-relay --ignore-scripts --no-fund --no-audit
bash apps/android/native/pack.sh "$RUNNER_TEMP/proot" apps/desktop/dist/autark-runtime-linux-x64.tar.gz --test
cd apps/android
export JAVA_HOME="$JAVA_HOME_17_X64"
for wait in 30 90 0; do # again only when something could not be fetched
  sh ./gradlew --no-daemon -Dorg.gradle.jvmargs='-Xmx3g -XX:MaxMetaspaceSize=512m' :app:assembleSitePhonepc 2>&1 | tee "$RUNNER_TEMP/gradle.log" && break
  [ "$wait" != 0 ] && grep -qE "Could not (GET|HEAD|download)|status code (429|5[0-9][0-9])|response code: (429|5[0-9][0-9])" "$RUNNER_TEMP/gradle.log" || exit 1
  sleep "$wait"
done
cp "$(find app/build/outputs/apk -name '*.apk')" "$out/phonepc.apk"
tar -xzf ../desktop/dist/autark-runtime-linux-x64.tar.gz -C "$out"
ls -l "$out"
