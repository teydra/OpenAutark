#!/usr/bin/env bash
# The agents' work folder in Android's own Files app (WorkFiles.java), on the emulator of emulator.sh after its files were made there:
# asked as Android asks (the provider's own addresses), then opened in the Files app and looked at.
# Owns: what must be shown, read and written, and what must not. Never: more than these made-up files; the rule itself has its host
# test (test/phonepc/WorkFoldersTest.java).
# Run: files-app.sh <app id> <folder for the logs>      Make the files first, in the phone's Linux: files-app.sh --files prints how.
set -uo pipefail
if [ "$1" = --files ]; then
  echo 'mkdir -p /root/Workforce/train/.git /root/.autark && cd /root/Workforce/train && echo "from the agent" > note.txt && echo hidden-word > .env && echo hidden-word > /root/beside.txt && ln -sfn /root out && ln -sf /root/beside.txt link.txt && ls -la'
  exit 0
fi
app="$1"; out="$2"; at="content://$app.work"; failed=0
ask() { adb shell "$* 2>&1" | tr -d '\r' | tee -a "$out/files-app.txt"; }
must() { if grep -q -- "$2" <<<"$3"; then echo "    ok: $1"; else echo "    NOT: $1"; failed=1; fi; }
never() { if grep -q -- "$2" <<<"$3"; then echo "    NOT: $1"; failed=1; else echo "    ok: $1"; fi; }

must 'Autark is one of the places' 'title=Autark' "$(ask content query --uri "$at/root")"
list="$(ask content query --uri "$at/document/work%2Ftrain/children")"
must "the agent's file is listed" '_display_name=note.txt' "$list"
never 'hidden names and links are not' '_display_name=\(\.\|out\|link\)' "$list"
# 328: create in it 8, rename 64, move 256. Delete would be 4, and Android offers "Cut" only with it.
must 'a repository is offered neither for deleting nor for moving away' 'flags=328' "$(ask content query --uri "$at/document/work%2Ftrain")"
must "the agent's file opens" '^from the agent$' "$(ask content read --uri "$at/document/work%2Ftrain%2Fnote.txt")"
if [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" -ge 28 ]; then
  adb shell "echo 'from the person' | content write --uri $at/document/work%2Ftrain%2Fnote.txt"
  must 'and takes what the person writes' '^from the person$' "$(ask content read --uri "$at/document/work%2Ftrain%2Fnote.txt")"
else echo "    not tried: writing into it, which Android's own content command cannot do before Android 9"; fi
for no in work%2Ftrain%2F.env work%2Ftrain%2Flink.txt work%2Ftrain%2Fout%2Fbeside.txt work%2F..%2Fbeside.txt ..%2Fbeside.txt; do
  got="$(ask content read --uri "$at/document/$no")"
  never "$no gives nothing" 'hidden-word' "$got"
  must "$no is refused" 'FileNotFoundException' "$got"
done

# The Files app itself, at the place "Autark".
adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard
adb shell "am start -W -a android.intent.action.VIEW -d $at/root/work -t vnd.android.document/root" >>"$out/files-app.txt" 2>&1
screen=''
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 3
  adb shell 'uiautomator dump /sdcard/files-app.xml >/dev/null 2>&1'; screen="$(adb exec-out cat /sdcard/files-app.xml 2>/dev/null)"
  grep -q 'text="train"' <<<"$screen" && break
  # "… isn't responding" of another app, from before emulator.sh turned such dialogs off: its button "Wait"
  wait_button="$(grep -o 'resource-id="android:id/aerr_wait"[^>]*bounds="\[[0-9]*,[0-9]*\]' <<<"$screen" | grep -o '[0-9]*,[0-9]*\]$' | tr -d ']')"
  [ -n "$wait_button" ] && adb shell input tap $((${wait_button%,*} + 20)) $((${wait_button#*,} + 20))
done
adb exec-out screencap -p >"$out/files-app.png"; printf '%s' "$screen" >"$out/files-app.xml"
must "the Files app shows the agent's folder" 'text="train"' "$screen"
must 'it is the Files app that shows it' 'package="com\.\(google\.\)\?android\.documentsui"' "$screen"
adb shell input keyevent KEYCODE_HOME
[ $failed = 0 ] && echo 'PASS: the phone'\''s Files app shows the agents'\'' work and nothing beside it'
exit $failed
