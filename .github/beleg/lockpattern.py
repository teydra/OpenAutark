"""Evidence: lock pattern on an Android 14 emulator, with the release-signed Autark app installed.
Usage: lockpattern.py <autark.apk> <outdir>
The pattern is INVENTED for this run (set on a throwaway emulator, never on a real phone).
What the app does itself: nothing here. The Autark app moves a locked phone only on a command from a paired PC
(phone.key wakeup -> WakeActivity, then one dispatchGesture stroke through the points: Gestures.through).
There is no paired PC in this emulator, so adb does the wake, the swipe and the stroke; steps.log says who did what."""
import json
import pathlib
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PKG = 'com.teydralab.autark.android'
SERVICE = PKG + '/' + PKG + '.phoneuse.UseService'
APK, OUT = sys.argv[1], pathlib.Path(sys.argv[2])
PATTERN = '14789'      # invented, correct: 1-4-7-8-9 (an L), grid numbers 1..9 row by row
WRONG = [1, 2, 3, 6]   # invented, wrong: four points, not the pattern above
results = {}


def adb(*args, binary=False, timeout=120):
    done = subprocess.run(['adb', '-s', 'emulator-5554', *args], capture_output=True, timeout=timeout)
    return done.stdout if binary else (done.stdout + done.stderr).decode('utf-8', 'replace').replace('\r', '')


def shell(command):
    return adb('shell', command)


def log(who, text):
    line = f"{time.strftime('%H:%M:%S', time.gmtime())}Z [{who}] {text}"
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


def texts(found):
    return [f"{n.get('text', '')} {n.get('content-desc', '')}".strip() for n in found if (n.get('text') or n.get('content-desc'))]


def shot(name, dump=True):
    (OUT / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))
    seen = []
    if dump:
        found, raw = nodes()
        (OUT / f'{name}.xml').write_bytes(raw)
        seen = texts(found)
    log('adb', f'screenshot {name}: {seen[:12]}')
    return seen


def keyguard():
    """True while the lock screen (keyguard) shows, read from the window policy."""
    text = shell('dumpsys window policy')
    m = re.search(r'isKeyguardShowing=(\w+)', text) or re.search(r'mKeyguardShowing=(\w+)', text) \
        or re.search(r'KeyguardServiceDelegate.*?showing=(\w+)', text, re.S)
    return (m.group(1) == 'true') if m else None, text


def wakefulness():
    m = re.search(r'mWakefulness=(\w+)', shell('dumpsys power'))
    return m.group(1) if m else None


def result(name, verdict, detail):
    results[name] = {'verdict': verdict, 'detail': detail}
    log('result', f'{name}: {verdict} :: {json.dumps(detail)}')
    print(f'::notice title={name} {verdict}::{json.dumps(detail)[:900]}', flush=True)
    (OUT / 'result.json').write_text(json.dumps(results, indent=2))


def grid():
    """Cell centres of the 3x3 pattern view on screen, from the lock screen's own view bounds."""
    for n in nodes()[0]:
        if 'lockPatternView' in n.get('resource-id', ''):
            x1, y1, x2, y2 = map(int, re.findall(r'\d+', n.get('bounds')))
            w, h = (x2 - x1) / 3, (y2 - y1) / 3
            log('adb', f'pattern view bounds {[x1, y1, x2, y2]}')
            return {i * 3 + j + 1: (int(x1 + w * (j + .5)), int(y1 + h * (i + .5))) for i in range(3) for j in range(3)}
    return None


def stroke(points, centres):
    """One finger, never lifted between the points: what the app's dispatchGesture stroke does (Gestures.through)."""
    xy = [centres[p] for p in points]
    commands = [f'input motionevent DOWN {xy[0][0]} {xy[0][1]}']
    for (ax, ay), (bx, by) in zip(xy, xy[1:]):
        for step in (1, 2, 3, 4):  # a few moves per leg, so every dot on the way is touched
            commands.append(f'input motionevent MOVE {ax + (bx - ax) * step // 4} {ay + (by - ay) * step // 4}')
    commands.append(f'input motionevent UP {xy[-1][0]} {xy[-1][1]}')
    shell(' && '.join(commands))
    log('adb', f'stroke through grid points {points} at {xy}')


def open_bouncer():
    """The swipe up that opens the pattern view; tries slower and longer swipes, then the menu key. Returns the cell centres."""
    for how in ('input swipe 540 1900 540 500 600', 'input swipe 540 2100 540 300 900', 'input keyevent KEYCODE_MENU', 'input swipe 540 1800 540 400 400'):
        shell(how)
        log('adb', f'open pattern view with: {how}')
        time.sleep(2.5)
        centres = grid()
        if centres is not None:
            return centres
    return None


def wake_up():
    """Screen off, then on (the key the app's phone.key wakeup stands for)."""
    shell('input keyevent KEYCODE_SLEEP')
    time.sleep(3)
    log('adb', f'screen off, wakefulness {wakefulness()}')
    shell('input keyevent KEYCODE_WAKEUP')
    time.sleep(2)
    log('adb', f'wakeup key, wakefulness {wakefulness()}, keyguard showing {keyguard()[0]}')


try:
    OUT.mkdir(exist_ok=True)
    log('adb', 'install: ' + adb('install', '-r', APK).strip())
    shell(f'pm grant {PKG} android.permission.POST_NOTIFICATIONS')
    dump = shell(f'dumpsys package {PKG}')
    version = re.search(r'versionName=(\S+)', dump)
    code = re.search(r'versionCode=(\d+)', dump)
    log('adb', f'installed {version.group(1) if version else None} code {code.group(1) if code else None}')
    # The app's phone-use service on (what the person does in Settings > Accessibility), to see it bound next to the lock screen.
    shell(f'settings put secure enabled_accessibility_services {SERVICE}; settings put secure accessibility_enabled 1')
    time.sleep(3)
    shell(f'monkey -p {PKG} -c android.intent.category.LAUNCHER 1')
    time.sleep(6)
    shot('00-app-open-before-lock')
    acc = shell('dumpsys accessibility')
    (OUT / 'accessibility.txt').write_text(acc)
    log('adb', f'UseService in dumpsys accessibility: {PKG in acc and "UseService" in acc}')
    shell('input keyevent KEYCODE_HOME')

    out = shell(f'cmd lock_settings set-pattern {PATTERN}')
    log('adb', f'set invented pattern (value not logged): {out.strip().replace(PATTERN, "*****")[:120] or "no output"}')

    # Step 1: wake, swipe, WRONG pattern
    wake_up()
    shot('01-locked-after-wake', dump=False)
    centres = open_bouncer()
    before = shot('02-pattern-before')
    if centres is None:
        result('wrong-pattern', 'OFFEN', {'why': 'pattern view not found on the lock screen', 'screen': before[:10]})
        raise SystemExit(0)
    stroke(WRONG, centres)
    time.sleep(0.6)
    after = shot('03-wrong-pattern-after')
    seen = any(re.search(r'wrong pattern', t, re.I) for t in after)
    shot('03b-wrong-pattern-after-later', dump=False)
    still, _ = keyguard()
    result('wrong-pattern', 'BESTANDEN' if seen and still is not False else 'DURCHGEFALLEN',
           {'wrongPatternTextSeen': seen, 'keyguardStillShowing': still, 'screen': after[:10]})

    # Step 2: wake again, swipe, CORRECT pattern
    time.sleep(8)  # the lock screen asks for a calm moment after a wrong try
    wake_up()
    centres = open_bouncer() or centres
    shot('04-pattern-before-correct')
    stroke([int(c) for c in PATTERN], centres)
    time.sleep(3)
    ok_screen = shot('05-unlocked')
    showing, policy = keyguard()
    (OUT / 'window-policy.txt').write_text(policy[:6000])
    result('unlock', 'BESTANDEN' if showing is False else 'DURCHGEFALLEN',
           {'keyguardShowing': showing, 'wakefulness': wakefulness(), 'screen': ok_screen[:10]})
    shell(f'monkey -p {PKG} -c android.intent.category.LAUNCHER 1')
    time.sleep(5)
    shot('06-app-after-unlock')
finally:
    text = adb('logcat', '-d', '-v', 'time', timeout=180)
    (OUT / 'keyguard-logcat.txt').write_text('\n'.join(l for l in text.split('\n') if re.search(r'keyguard|lockpattern|LockSettings|autark', l, re.I))[:300000])
