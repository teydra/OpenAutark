"""Takes debugging away from an emulator step by step and prints what still answers. Everything goes to out-proof/report.txt."""
import os, re, subprocess, sys, time
from xml.etree import ElementTree

OUT = 'out-proof'; os.makedirs(OUT, exist_ok=True)
PKG = 'com.autark.shellprobe'; LOG = f'/sdcard/Android/data/{PKG}/files/log.txt'
report = open(f'{OUT}/report.txt', 'w', encoding='utf-8')
seen = 0


def say(line):
    print(line, flush=True); report.write(line + '\n'); report.flush()


def adb(*args, t=60):
    try:
        r = subprocess.run(['adb', *args], capture_output=True, timeout=t)
        return (r.stdout + r.stderr).decode('utf-8', 'replace').strip()
    except subprocess.TimeoutExpired:
        return 'TIMEOUT'


def sh(command, t=60):
    return adb('shell', command, t=t)


def show(title, command, t=60):
    say(f'$ {title}\n' + '\n'.join('    ' + x for x in sh(command, t).splitlines()))


def news():
    """What the app has written since the last look."""
    global seen
    lines = sh(f'cat {LOG} 2>/dev/null').splitlines()
    for x in lines[seen:]:
        say('  app: ' + x)
    seen = max(seen, len(lines))
    return lines


def work(todo, label, wait=40):
    sh(f"am start-foreground-service -n {PKG}/.Work --es do {todo} --es label '{label}'")
    end = time.time() + wait
    while time.time() < end:
        time.sleep(2)
        if f'== done {label}' in sh(f'cat {LOG} 2>/dev/null'):
            break
    news()


def start_helper(label):
    uid = re.search(r'uid:(\d+)', sh(f'pm list packages -U {PKG}')).group(1)
    path = sh(f'pm path {PKG}').split('package:')[-1].splitlines()[0]
    # Detached the way a helper must be: its own session, nothing left of the adb stream.
    sh(f"CLASSPATH={path} setsid app_process / {PKG}.Helper {uid} </dev/null >/data/local/tmp/helper.log 2>&1 &")
    time.sleep(6)
    say(f'helper started ({label}): ' + sh('cat /data/local/tmp/helper.log'))
    news()


def picture(name):
    with open(f'{OUT}/{name}.png', 'wb') as f:
        try:
            f.write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True, timeout=30).stdout)
        except subprocess.TimeoutExpired:
            say('no picture ' + name)


def tap(pattern):
    # A real parser: Android puts a text that holds " into single quotes.
    sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml')
    try:
        nodes = list(ElementTree.fromstring(sh('cat /sdcard/ui.xml').encode()).iter('node'))
    except ElementTree.ParseError as e:
        say(f'  no window dump: {e}'); return None
    for node in nodes:
        if re.fullmatch(pattern, node.get('text', ''), re.I):
            x1, y1, x2, y2 = map(int, re.findall(r'\d+', node.get('bounds')))
            sh(f'input tap {(x1 + x2) // 2} {(y1 + y2) // 2}'); return node.get('text')
    say(f"  nothing to tap for {pattern}; on screen: {[n.get('text') for n in nodes if n.get('text')][:20]}")
    return None

def back():
    """Waits until the harness has its own adb again and the phone is up."""
    adb('wait-for-device', t=300)
    for _ in range(120):
        if sh('getprop sys.boot_completed') == '1':
            return
        time.sleep(2)


back()
say('### ' + sh('getprop ro.build.fingerprint') + ' | API ' + sh('getprop ro.build.version.sdk') + ' | ' + sh('getprop ro.build.type') + ' | ro.adb.secure ' + sh('getprop ro.adb.secure') + ' | SELinux ' + sh('getenforce'))
show('who', 'id; cat /proc/self/cgroup; cat /proc/$PPID/cgroup; ps -A -o PID,PPID,USER,LABEL,NAME | grep adbd')
for prop, value in [('service.adb.listen_addrs', 'tcp:localhost:5556'), ('service.adb.tcp.port', '5557'), ('persist.adb.tcp.port', '5557'), ('persist.adb.tls_server.enable', '1'), ('ctl.restart', 'adbd')]:
    show(f'setprop {prop}', f'getprop {prop}; setprop {prop} {value}; echo exit $?; getprop {prop}')
show('leave the cgroup', 'ls -lZd /sys/fs/cgroup /sys/fs/cgroup/uid_2000 2>&1; ls -lZ /sys/fs/cgroup/cgroup.procs /sys/fs/cgroup/uid_2000/cgroup.procs /sys/fs/cgroup/uid_2000/pid_*/cgroup.procs 2>&1 | head; echo $$ > /sys/fs/cgroup/cgroup.procs; echo exit $?; echo $$ > /sys/fs/cgroup/uid_2000/cgroup.procs; echo exit $?; mkdir /sys/fs/cgroup/uid_2000/pid_probe; echo exit $?')
show('the shell package', "dumpsys package com.android.shell | grep -E 'MANAGE_DEBUGGING|WRITE_SECURE|EXTERNALLY|ADB'")

say(adb('install', '-r', 'probe/out/probe1.apk'))
show('grant', f'pm grant {PKG} android.permission.WRITE_SECURE_SETTINGS; echo exit $?')
sh(f'am start -n {PKG}/.Front'); time.sleep(3)
start_helper('first')
work('look', 'A nothing changed')
work('streams', 'A streams', 60)

say('\n## wireless debugging on, the first time on this Wi-Fi')
show('wifi', "cmd wifi status | head -5")
sh('settings put global adb_wifi_enabled 1'); time.sleep(4); picture('trust-dialog')
say('tapped: ' + str(tap('cancel'))); time.sleep(3)
work('look', 'B the dialog was cancelled')
work('trust', 'B the helper trusts this Wi-Fi itself'); picture('helper-trust')
work('wifi-on', 'B the app switches wireless debugging on'); picture('after-helper-trust')
show('what adb keeps', "dumpsys adb | grep -iE 'wifi|bssid|trusted|keystore|connected' | head -20")
work('look', 'B wireless debugging on')
work('find', 'B find the port', 60)
show('listening', "cat /proc/net/tcp /proc/net/tcp6 | awk '$4==\"0A\"'")

say('\n## Wi-Fi off, mobile data on')
sh('svc data enable; svc wifi disable'); time.sleep(12)
work('look', 'C Wi-Fi off')
work('wifi-on', 'C wireless debugging asked for without Wi-Fi')

say('\n## Wi-Fi back')
sh('svc wifi enable'); time.sleep(25)
work('look', 'D Wi-Fi back, nobody asked')
work('wifi-on', 'D the app switches wireless debugging on'); picture('second-time')

say('\n## wireless debugging off')
work('wifi-off', 'E wireless off')

say('\n## USB debugging off and on (the harness is without adb meanwhile)')
work('usb-off-on', 'F both off', 70); back(); news()
start_helper('after F') if 'app_process' not in sh('ps -A -o NAME,ARGS | grep shellprobe.Helper') else say('the helper lived through F')
work('look', 'F2')
work('usb-off-on-wifi-stays', 'G one of the two stays on', 90); back(); news()

say('\n## the app dies, is stopped, is updated')
start_helper('for H')
sh(f'am crash {PKG}'); time.sleep(12); news(); work('look', 'H after the app crashed')
sh(f'am force-stop {PKG}'); time.sleep(12); news(); show('processes after force-stop', "ps -A -o PID,PPID,USER,ARGS | grep -i shellprobe | grep -v grep")
show('stopped', f"dumpsys package {PKG} | grep -oE 'stopped=[a-z]+' | head -2")
say(adb('install', '-r', 'probe/out/probe2.apk')); time.sleep(12); news(); work('look', 'I after an update')
work('streams', 'I streams', 60)

say('\n## restart, Wi-Fi known')
sh('rm -f /data/local/tmp/helper.log'); adb('reboot'); time.sleep(20); back(); time.sleep(60)
for _ in range(20):
    if '== done restart' in '\n'.join(sh(f'cat {LOG}').splitlines()[seen:]): break
    time.sleep(5)
news(); picture('after-restart')

say('\n## restart without Wi-Fi')
sh('svc wifi disable'); time.sleep(5); adb('reboot'); time.sleep(20); back(); time.sleep(120)
for _ in range(20):
    if '== done restart' in '\n'.join(sh(f'cat {LOG}').splitlines()[seen:]): break
    time.sleep(5)
news()
show('denials', "logcat -d | grep -iE 'avc: *denied' | grep -iE 'shellprobe|shell:s0' | sort -u | head -40")
say('### end')
