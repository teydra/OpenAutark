"""Drives the emulator through the self-update cases. Usage: drive.py <u1u2|u3|u4> <installed.apk> <outdir>"""
import json
import pathlib
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PKG = 'com.teydralab.autark.android'
CASE, APK, OUT = sys.argv[1], sys.argv[2], pathlib.Path(sys.argv[3])
STAGED = r'waiting until Autark is idle'
results = {}


def adb(*args, binary=False, timeout=120):
    done = subprocess.run(['adb', '-s', 'emulator-5554', *args], capture_output=True, timeout=timeout)
    if binary:
        return done.stdout
    return (done.stdout + done.stderr).decode('utf-8', 'replace').replace('\r', '')


def shell(command):
    return adb('shell', command)


def log(text):
    line = f"{time.strftime('%H:%M:%S', time.gmtime())}Z {text}"
    print(line, flush=True)
    with open(OUT / 'steps.log', 'a') as f:
        f.write(line + '\n')


def nodes():
    for _ in range(4):
        shell('rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml')
        raw = adb('exec-out', 'cat', '/sdcard/u.xml', binary=True)
        try:
            return list(ET.fromstring(raw).iter('node')), raw
        except ET.ParseError:
            time.sleep(1)
    return [], b''


def label(node):
    return f"{node.get('text', '')} {node.get('content-desc', '')}".strip()


def find(pattern, seconds=0):
    end = time.time() + seconds
    while True:
        for node in nodes()[0]:
            if re.search(pattern, label(node), re.I):
                return node
        if time.time() >= end:
            return None
        time.sleep(2)


def tap(node):
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', node.get('bounds')))
    shell(f'input tap {(x1 + x2) // 2} {(y1 + y2) // 2}')


def shot(name):
    (OUT / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))
    found, raw = nodes()
    (OUT / f'{name}.xml').write_bytes(raw)
    seen = [label(n) for n in found if label(n)]
    log(f'screen {name}: {seen[:14]}')
    return seen


def info():
    dump = shell(f'dumpsys package {PKG}')
    def one(key):
        m = re.search(rf'{key}=([^\n]*)', dump)
        return m.group(1).strip() if m else None
    code = re.search(r'versionCode=(\d+)', dump)
    return {'versionCode': int(code.group(1)) if code else None, 'versionName': one('versionName'),
            'firstInstallTime': one('firstInstallTime'), 'lastUpdateTime': one('lastUpdateTime'),
            'installerPackageName': one('installerPackageName')}


def code():
    m = re.search(rf'package:{re.escape(PKG)} versionCode:(\d+)', shell(f'pm list packages --show-versioncode {PKG}'))
    return int(m.group(1)) if m else None


def top():
    m = re.search(r'(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]\s*ActivityRecord\{\S+ \S+ (\S+)', shell('dumpsys activity activities'))
    return m.group(1) if m else '-'


def watch(seconds, until=None, title=''):
    """Samples version and resumed activity; stops early when the version becomes `until`."""
    start, seen, tops, samples = time.time(), set(), set(), 0
    while time.time() - start < seconds:
        v, a = code(), top()
        if v is not None:
            seen.add(v)
        tops.add(a)
        samples += 1
        if v == until:
            break
        time.sleep(1.5)
    took = round(time.time() - start, 1)
    log(f'watch {title}: {took}s, {samples} samples, versionCodes {sorted(seen)}, resumed activities {sorted(tops)}')
    return {'seconds': took, 'versionCodes': sorted(seen), 'resumed': sorted(tops), 'final': code()}


def fresh():
    adb('uninstall', PKG)
    log('install: ' + adb('install', APK).strip())
    shell(f'appops set {PKG} REQUEST_INSTALL_PACKAGES allow')
    shell(f'pm grant {PKG} android.permission.POST_NOTIFICATIONS')
    adb('logcat', '-c')
    first = info()
    log(f'installed: {first}')
    log('appop: ' + shell(f'appops get {PKG} REQUEST_INSTALL_PACKAGES').strip())
    log('granted: ' + ' '.join(re.findall(r'(\S*(?:INSTALL_PACKAGES|WITHOUT_USER_ACTION)\S*: granted=\w+)', shell(f'dumpsys package {PKG}'))))
    return first


def launch():
    shell(f'monkey -p {PKG} -c android.intent.category.LAUNCHER 1')


def home():
    shell('input keyevent KEYCODE_HOME')
    log('HOME pressed')


def save_logcat(name):
    text = adb('logcat', '-d', '-v', 'time', timeout=180)
    (OUT / f'{name}-logcat.txt').write_text(text)
    # Lines in which Android starts an installer screen
    return [l for l in text.split('\n') if re.search(r'(ActivityTaskManager|ActivityManager).*START .*(packageinstaller|CONFIRM_INSTALL)', l, re.I)]


def result(name, verdict, detail):
    results[name] = {'verdict': verdict, 'detail': detail}
    log(f'RESULT {name}: {verdict} :: {json.dumps(detail)}')
    short = json.dumps(detail)[:900]
    print(f'::notice title={name} {verdict}::{short}', flush=True)
    (OUT / f'result-{CASE}.json').write_text(json.dumps(results, indent=2))


def staged(name):
    node = find(STAGED, 150)
    shot(f'{name}-staged' if node is not None else f'{name}-not-staged')
    return node is not None


def case_u1u2():
    first = fresh()
    launch()
    time.sleep(3)
    shot('u2-start')
    if not staged('u2'):
        save_logcat('u2')
        result('U2', 'OFFEN', {'why': 'the update never reached the staged line', 'info': info()})
        result('U1', 'OFFEN', {'why': 'not staged'})
        return
    front = watch(40, title='U2 app in front')
    shot('u2-after-40s')
    ok = front['versionCodes'] == [first['versionCode']] and all(PKG in a for a in front['resumed'])
    result('U2', 'BESTANDEN' if ok else 'DURCHGEFALLEN', {'inFront': front, 'installed': first['versionCode']})
    home()
    after = watch(120, until=first['versionCode'] + 1, title='U1 after HOME')
    time.sleep(6)
    shot('u1-after-home')
    second = info()
    dialogs = save_logcat('u1')
    notes = shell('dumpsys notification --noredact')
    texts = re.findall(r'android\.(?:title|text)=\S+ \((.*?)\)\n', notes)
    (OUT / 'u1-notification-dump.txt').write_text(notes)
    shell('cmd statusbar expand-notifications')
    time.sleep(3)
    shade = shot('u1-notification-shade')
    shell('cmd statusbar collapse')
    seen_installer = [a for a in after['resumed'] if 'installer' in a.lower()]
    ok = (second['versionCode'] == first['versionCode'] + 1 and second['firstInstallTime'] == first['firstInstallTime']
          and not dialogs and not seen_installer)
    launch()
    time.sleep(8)
    reopened = shot('u1-reopened')
    result('U1', 'BESTANDEN' if ok else 'DURCHGEFALLEN', {
        'secondsAfterHome': after['seconds'], 'before': first, 'after': second, 'installerScreensInLogcat': dialogs[:3],
        'installerActivitiesSeen': seen_installer, 'notificationTexts': [t for t in texts if 'Autark' in t or 'install' in t.lower()][:4],
        'shade': [t for t in shade if 'Autark' in t][:4], 'reopened': reopened[:6]})


def case_u3():
    first = fresh()
    launch()
    button = find(r'Enter the code instead', 40)
    if button is None:
        shot('u3-no-button')
        result('U3', 'OFFEN', {'why': 'pairing start screen not found'})
        return
    tap(button)
    time.sleep(2)
    fields = [n for n in nodes()[0] if 'EditText' in n.get('class', '')]
    if not fields:
        shot('u3-no-field')
        result('U3', 'OFFEN', {'why': 'no input field'})
        return
    tap(fields[0])
    shell('input text 123456')
    if not staged('u3'):
        save_logcat('u3')
        result('U3', 'OFFEN', {'why': 'the update never reached the staged line', 'info': info()})
        return
    home()
    busy = watch(60, until=first['versionCode'] + 1, title='U3 busy (code typed) after HOME')
    ok = busy['versionCodes'] == [first['versionCode']]
    launch()
    time.sleep(4)
    kept = shot('u3-back-in-app')
    result('U3', 'BESTANDEN' if ok else 'DURCHGEFALLEN', {'afterHomeWhileTyping': busy, 'screenOnReturn': kept[:8]})
    if not ok:
        return
    # Control: empty the field, return to the start level, leave again: now it must install.
    fields = [n for n in nodes()[0] if 'EditText' in n.get('class', '')]
    if fields:
        tap(fields[0])
        shell('input keyevent KEYCODE_MOVE_END ' + 'KEYCODE_DEL ' * 12)
    for _ in range(3):
        if find(r'Enter the code instead') is not None:
            break
        shell('input keyevent KEYCODE_BACK')
        time.sleep(2)
    start_level = find(r'Enter the code instead') is not None
    shot('u3-control-start-level')
    home()
    free = watch(90, until=first['versionCode'] + 1, title='U3 control after HOME')
    save_logcat('u3')
    result('U3-Kontrolle', 'BESTANDEN' if free['final'] == first['versionCode'] + 1 else 'DURCHGEFALLEN',
           {'startLevelReached': start_level, 'afterHome': free, 'after': info()})


def case_u4():
    first = fresh()
    launch()
    if not staged('u4'):
        save_logcat('u4')
        result('U4', 'OFFEN', {'why': 'the update never reached the staged line', 'info': info()})
        return
    button = find(r'^Confirm', 10)
    if button is None:
        shot('u4-no-confirm')
        result('U4', 'OFFEN', {'why': 'no Confirm button'})
        return
    tap(button)
    cancel = find(r'^Cancel$', 90)
    dialog = shot('u4-dialog')
    activity = top()
    if cancel is None or 'installer' not in activity.lower():
        save_logcat('u4')
        result('U4', 'DURCHGEFALLEN', {'why': 'no Android install dialog', 'resumed': activity, 'screen': dialog[:10]})
        return
    tap(cancel)
    after = watch(25, title='U4 after Cancel')
    shot('u4-after-cancel')
    save_logcat('u4')
    result('U4', 'BESTANDEN' if after['versionCodes'] == [first['versionCode']] else 'DURCHGEFALLEN',
           {'dialogActivity': activity, 'dialog': dialog[:10], 'afterCancel': after})


OUT.mkdir(exist_ok=True)
try:
    {'u1u2': case_u1u2, 'u3': case_u3, 'u4': case_u4}[CASE]()
except Exception as error:  # keep what was measured, show what broke
    log(f'driver error: {error!r}')
    try:
        shot('error')
        save_logcat('error')
    finally:
        raise
