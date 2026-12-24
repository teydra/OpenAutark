#!/usr/bin/env bash
# The proof of docs/PHONE_RUNTIME.md on a running emulator: installs the phonepc APK and lets the app itself – its own user, its own
# SELinux domain, no debuggable flag – install its Linux and run agent turns in it. Nothing of the turn runs on the host.
# Owns: starting the service, waiting for each command, pulling the logs, and the pass or fail of the whole.
# Never: runs a step as root: root only reaches the service (it is not exported), reads the app's private log files, and asks for
# the agents' files the way Android's Files app does (files-app.sh).
# Run: emulator.sh <apk> <folder for the logs>
set -uo pipefail
apk="$1"; out="$(mkdir -p "$2" && cd "$2" && pwd)"
app=com.teydralab.autark.android.phonepc
service="$app/com.teydralab.autark.android.phonepc.TestShellService"
logs="/data/data/$app/no_backup/phonepc/logs"
failed=0
say() { echo "=== $*" | tee -a "$out/summary.txt"; }

adb wait-for-device
adb install -r "$apk" || { say 'the app was not installed'; exit 1; }
for _ in 1 2 3 4 5 6 7 8 9 10; do adb root >/dev/null && break; sleep 3; adb wait-for-device; done # a device just started may drop the connection once
sleep 3; adb wait-for-device
say "Android $(adb shell getprop ro.build.version.release) (API $(adb shell getprop ro.build.version.sdk)), $(adb shell getprop ro.product.cpu.abi), SELinux $(adb shell getenforce), $(adb shell getconf PAGE_SIZE) byte pages"
adb shell pm grant "$app" android.permission.POST_NOTIFICATIONS 2>/dev/null
adb shell settings put global hide_error_dialogs 1 # the emulator's own launcher hangs at times, and its dialog lay over what files-app.sh looks at
adb logcat -c

# run <name> <seconds> <shell line>: one command in the phone's Linux; its output is <name>.log
run() {
  local name="$1" limit="$2" line="$3" began=$SECONDS
  adb shell "rm -f $logs/$name.exit $logs/$name.log" 2>/dev/null
  printf -v quoted '%q' "$line"
  adb shell "am start-foreground-service -n $service --es name $name --es command $quoted" >"$out/$name.start.txt" 2>&1
  while ! adb shell "test -s $logs/$name.exit" 2>/dev/null; do
    if [ $((SECONDS - began)) -gt "$limit" ]; then say "$name: no end after $limit s"; failed=1; break; fi
    if [ "$name" = "${watch:-}" ]; then adb shell "dumpsys meminfo $app 2>/dev/null | grep -E 'TOTAL PSS|TOTAL:' ; ps -A -o USER,PID,RSS,NAME | grep -E '$(adb shell stat -c %U /data/data/$app | tr -d '\r')'" >>"$out/$name.processes.txt" 2>&1; echo '--' >>"$out/$name.processes.txt"; fi
    sleep 2
  done
  code="$(adb shell "cat $logs/$name.exit" 2>/dev/null | tr -d '\r\n')"
  adb exec-out "cat $logs/$name.log" >"$out/$name.log" 2>/dev/null
  say "$name: exit ${code:-none} after $((SECONDS - began)) s"
  sed 's/^/    /' "$out/$name.log" | tail -n "${lines:-60}"
  [ "$code" = 0 ]
}

run machine 420 'echo "domain: $(cat /proc/self/attr/current | tr -d "\0")"; echo "user: $(id -u) inside, $(awk "/^Uid/ {print \$2}" /proc/self/status) for Android"; . /etc/os-release; echo "$PRETTY_NAME, $(uname -srm)"; node --version; git --version; bash --version | head -1; node -e "const os=require(\"os\"); let nets; try { nets=Object.keys(os.networkInterfaces()) } catch (e) { nets=e.message } console.log({cpus:os.cpus().length, parallel:os.availableParallelism(), load:os.loadavg(), free:Math.round(os.freemem()/1048576), uptime:os.uptime(), nets})"' || failed=1
adb exec-out "cat $logs/prepare.log" >"$out/prepare.log" 2>/dev/null; sed 's/^/    /' "$out/prepare.log"
adb exec-out "cat $logs/packages.log" >"$out/packages.log" 2>/dev/null; tail -4 "$out/packages.log" | sed 's/^/    /'
say "on disk: $(adb shell "du -sm /data/data/$app/no_backup/phonepc/root" | tr -d '\r' | cut -f1) MB for the phone's Linux"
[ $failed = 0 ] || { adb logcat -d >"$out/logcat.txt"; exit 1; }

# Another program in the app's folder, started directly (the app tries it once itself, LinuxHome): Android forbids it since version 10
# (error 13), and in older ones it finds no loader (error 2). Both show that the way through proot is needed and used.
refused=13; [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" -ge 29 ] || refused=2
grep -q "started directly: refused.*error=$refused," "$out/prepare.log" || { say "a program from the app's folder, started without proot, did not end with error $refused"; failed=1; }

# Two old calls Android stops on x86_64 (native/proot/old-android.patch): readlink before version 10, mknod in every one.
run links 60 'cd /tmp && rm -f link pipe && ln -s /root link && [ "$(readlink link)" = /root ] && [ "$(node -p "fs.realpathSync(process.argv[1])" /tmp/link)" = /root ] && mkfifo pipe && [ -p pipe ] && echo "a link is read, a named pipe is made; $(grep Seccomp: /proc/self/status)"' || failed=1
run speed 300 'node /opt/phonepc/speed.mjs' || failed=1
watch=turn; run turn 600 'cd /opt/phonepc && rm -rf /root/work-1 && node turn.mjs /opt/autark-runtime /root/work-1' || failed=1
watch=turns3; run turns3 900 'cd /opt/phonepc && rm -rf /root/work-3 && node turn.mjs /opt/autark-runtime /root/work-3 3' || failed=1
watch=clis; run clis 1200 'cd /opt/phonepc && rm -rf /root/clis && node clis.mjs /root/clis' || failed=1
watch=plans; run plans 1800 'cd /opt/phonepc && rm -rf /root/plans && node plans.mjs /opt/autark-runtime /root/plans' || failed=1
run files 120 "$(bash "$(dirname "$0")/files-app.sh" --files)" || failed=1
bash "$(dirname "$0")/files-app.sh" "$app" "$out" 2>&1 | tee "$out/files.log"; [ "${PIPESTATUS[0]}" = 0 ] || failed=1
grep -h 'PASS' "$out/turn.log" "$out/turns3.log" "$out/clis.log" "$out/plans.log" "$out/files.log" | sed 's/^/    /' | tee -a "$out/summary.txt"
grep -q 'PASS' "$out/turn.log" || failed=1
adb logcat -d >"$out/logcat.txt"
say "SELinux denials for the app: $(grep -c "avc:.*denied.*$app" "$out/logcat.txt")"; grep -o 'avc:.*denied.*{[^}]*}.*' "$out/logcat.txt" | grep "$app" | sed -E 's/(pid|ino|dev)=[^ ]+//g; s/^.*denied/denied/' | sort | uniq -c | sort -rn | head -12
[ $failed = 0 ] && say 'PASSED' || say 'FAILED'
exit $failed
