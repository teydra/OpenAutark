"""What does Android allow on a locked or dark phone? Every phone action x display off / lock screen / open x accessibility service / shell / helper. Findings in out-proof/."""
import base64, json, os, queue, re, struct, subprocess, sys, threading, time, traceback, zlib

OUT = 'out-proof'
os.makedirs(OUT, exist_ok=True)
PATTERN = '25896'  # invented for this emulator
APP = 'com.autark.lockprobe'
REMOTE = '/data/local/tmp/autark-display.jar'
MAIN = 'com.teydra.autark.display.PhoneDisplay'
results, table = [], {}


def adb(*args, timeout=60, raw=False):
    try: r = subprocess.run(['adb', *args], capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired: return b'' if raw else 'TIMEOUT'
    return r.stdout if raw else (r.stdout + r.stderr).decode('utf8', 'replace')


def sh(cmd, timeout=60): return adb('shell', cmd, timeout=timeout).strip()


def note(what, value=''):
    line = f'   {what}: {value}' if value != '' else f'   {what}'
    print(line, flush=True); results.append(line)


def head(text): print(f'\n== {text}', flush=True); results.append(f'\n== {text}')


def cell(action, state, way, value):
    table[(action, way, state)] = value; note(f'CELL {action} | {way} | {state}', value)


def lines():
    raw = adb('logcat', '-d', '-s', 'PROBE:I')
    return [re.sub(r'^.*?PROBE\s*:\s*', '', l) for l in raw.splitlines() if 'PROBE' in l and '---' not in l]


def ask(cmd, pattern, extra='', seconds=8):
    """One command to the service and the first new log line that fits."""
    before = len(lines()); sh(f'am broadcast -a probe.cmd --es cmd {cmd} {extra}')
    end = time.time() + seconds
    while time.time() < end:
        for l in lines()[before:]:
            if re.search(pattern, l): return l
        time.sleep(0.4)
    return 'no answer; new lines: ' + ' ;; '.join(lines()[before:])[:300]


def service(on):
    sh(f'settings put secure enabled_accessibility_services {APP}/{APP}.Svc' if on else 'settings delete secure enabled_accessibility_services')
    sh('settings put secure accessibility_enabled ' + ('1' if on else '0')); time.sleep(3)


def locked(): return 'deviceLocked=1' in sh('dumpsys trust')
def keyguard(): return bool(re.search(r'KeyguardServiceDelegate[\s\S]{0,60}showing=true|isKeyguardShowing=true|mKeyguardShowing=true', sh('dumpsys window policy') + sh('dumpsys window | grep -i keyguardshowing')))
def awake(): return 'mWakefulness=Awake' in sh('dumpsys power')
def panel():
    m = re.search(r'mScreenState=(\w+)|mGlobalDisplayState=(\w+)', sh('dumpsys display')); return m and (m.group(1) or m.group(2))
def front(): return sh("dumpsys activity activities | grep -m2 -E 'topResumedActivity|ResumedActivity'").replace('\n', ' ; ')[:200]
def where(): return f'awake={awake()} locked={locked()} panel={panel()}'


def lit(png):
    """Share of pixels that are not black in a screencap, without a library: raw screencap, sampled."""
    raw = adb('exec-out', 'screencap', raw=True)
    if len(raw) < 100: return f'no picture ({raw[:80]!r})'
    w, h = struct.unpack('<II', raw[:8]); body = raw[len(raw) - w * h * 4:]
    pts = [(y * w + x) * 4 for y in range(0, h, 16) for x in range(0, w, 16)]
    n = sum(1 for p in pts if body[p] + body[p + 1] + body[p + 2] > 60)
    open(f'{OUT}/{png}.png', 'wb').write(adb('exec-out', 'screencap', '-p', raw=True))
    return f'{w}x{h} lit={100 * n // len(pts)}%'


def dump(name):
    sh('rm -f /sdcard/w.xml'); said = sh('uiautomator dump /sdcard/w.xml'); xml = sh('cat /sdcard/w.xml')
    open(f'{OUT}/{name}.xml', 'w').write(said + '\n' + xml)
    texts = [t for t in re.findall(r'(?:text|content-desc)="([^"]+)"', xml)]
    pk = sorted(set(re.findall(r'package="([^"]+)"', xml)))
    return f'{said[:90]} | packages={pk} texts={len(texts)} {texts[:6]}', xml


def pattern_box(xml):
    m = re.search(r'resource-id="[^"]*[lL]ock_?[pP]attern[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml)
    return tuple(map(int, m.groups())) if m else None


def points(box):
    l, t, r, b = box
    return [(round(l + (r - l) * ((int(d) - 1) % 3 * 2 + 1) / 6), round(t + (b - t) * ((int(d) - 1) // 3 * 2 + 1) / 6)) for d in PATTERN]


W = H = 0
BOX = None


def off():
    if awake(): sh('input keyevent 223'); time.sleep(3)
def lit_lock(): off(); time.sleep(3); sh('input keyevent 224'); time.sleep(2)
def bouncer(): sh(f'input swipe {W // 2} {int(H * .8)} {W // 2} {int(H * .25)} 300'); time.sleep(2)


def shell_draw(ps):
    steps = [f'input motionevent DOWN {ps[0][0]} {ps[0][1]}'] + [f'input motionevent MOVE {x} {y}' for a, b in zip(ps, ps[1:]) for x, y in (((a[0] + b[0]) // 2, (a[1] + b[1]) // 2), b)]
    return sh(' && '.join(steps + [f'input motionevent UP {ps[-1][0]} {ps[-1][1]}']))


def unlock():
    """By hand, as the person would (shell touches)."""
    if not awake(): sh('input keyevent 224'); time.sleep(1.5)
    for _ in range(3):
        if not locked() and not keyguard(): return
        bouncer(); shell_draw(points(BOX)); time.sleep(2.5)
    note('unlock by hand', where())


def draw_arg(ps, ms=1500): return f'--ei ms {ms} --es points ' + '_'.join(f'{x}x{y}' for x, y in ps)


def section(fn):
    head(fn.__doc__ or fn.__name__)
    try: fn()
    except Exception: note('SECTION FAILED', traceback.format_exc()[-1200:])


def one_state(state, enter):
    """Every action once in this state; the state is entered again before each one."""
    def at(): enter(); note('state', where())
    at(); a, _ = dump(f'dump-{state}'); cell('ui_tree', state, 'shell', a); note('after', where())
    at(); cell('screenshot', state, 'shell', lit(f'cap-{state}'))
    at(); service(True); enter(); cell('state', state, 'service', ask('state', 'STATE'))
    cell('ui_tree', state, 'service', ask('tree', r'^TREE')); [note(l) for l in lines()[-12:] if l.startswith('WINDOW')]
    cell('screenshot', state, 'service', ask('shot', r'^SHOT', f'--es name svc-{state}'))
    cell('window screenshot', state, 'service', ask('wshot', r'^WSHOT', f'--es name wsvc-{state}'))
    up = draw_arg([(W // 2, int(H * .8)), (W // 2, int(H * .25))], 300)
    at(); r = ask('draw', 'GESTURE', up); time.sleep(2); cell('swipe up', state, 'service', r + ' -> ' + ask('tree', r'^TREE')[:260])
    at(); sh(f'input swipe {W // 2} {int(H * .8)} {W // 2} {int(H * .25)} 300'); time.sleep(2); cell('swipe up', state, 'shell', ask('tree', r'^TREE')[:260])
    for n, name in ((4, 'notifications'), (5, 'quick settings'), (1, 'back'), (2, 'home'), (3, 'recents')):
        at(); r = ask('global', '^GLOBAL', f'--ei n {n}'); time.sleep(1.5); cell(f'key {name}', state, 'service', r + ' -> ' + ask('tree', r'^TREE')[:200])
    at(); r = ask('open', '^OPEN', '--es pkg com.android.settings'); time.sleep(3)
    cell('open', state, 'service', f'{r} -> {where()} front={front()} tree={ask("tree", "^TREE")[:160]}')
    if state != 'open': unlock(); time.sleep(1); note('after the person unlocks, in front', front())
    sh('input keyevent 3; am force-stop com.android.settings')
    at(); r = sh('monkey -p com.android.settings -c android.intent.category.LAUNCHER 1')[-80:]; time.sleep(3)
    cell('open', state, 'shell', f'{r!r} -> {where()} front={front()}')
    if state != 'open': unlock(); time.sleep(1); note('after the person unlocks, in front', front())
    sh('input keyevent 3; am force-stop com.android.settings')
    at(); cell('key lock', state, 'service', ask('global', '^GLOBAL', '--ei n 8')); time.sleep(2); note('then', where())
    at(); sh('input keyevent 223'); time.sleep(2); cell('key lock', state, 'shell', where())
    at(); r = ask('wake', '^WAKE'); time.sleep(2.5); cell('key wake', state, 'service', f'{r} -> {where()}')
    at(); sh('input keyevent 224'); time.sleep(1.5); cell('key wake', state, 'shell', where())


def s_off(): 'Display off, locked'; one_state('off', off)
def s_lock(): 'Lock screen lit'; one_state('lock screen', lit_lock)
def s_open(): 'Unlocked'; one_state('open', unlock)


def s_cover():
    'The agent works under a black cover: dark, unlocked by the service, a finger locks'
    service(True); off(); note('start', where())
    note('cover while off', ask('cover', '^COVER')); note('wake under it', ask('wake', '^WAKE')); time.sleep(2.5); note('now', where())
    note('brightness', sh("dumpsys display | grep -m3 -iE 'mScreenBrightness=|mBrightness=|mCurrentScreenBrightness'").replace('\n', ' ; ')); note('what the eye sees', lit('cover-eye'))
    note('tree under the cover', ask('tree', r'^TREE'))
    note('display shot under the cover', ask('shot', r'^SHOT', '--es name cover-shot')); note('window shot under the cover', ask('wshot', r'^WSHOT', '--es name cover-wshot'))
    ask('draw', 'GESTURE', draw_arg([(W // 2, int(H * .8)), (W // 2, int(H * .25))], 300)); time.sleep(2)
    before = len(lines()); ask('tree', '^DONE tree'); box = [l for l in lines()[before:] if l.startswith('PATTERN')]
    note('pattern view as the service sees it', box); note('window shot of the pattern page', ask('wshot', r'^WSHOT', '--es name cover-wshot-bouncer'))
    b = tuple(map(int, box[0].split()[1:])) if box else BOX
    note('pattern through the cover', ask('draw', 'GESTURE', draw_arg(points(b)))); time.sleep(2.5); note('unlocked under the cover?', where()); note('events', ' ;; '.join(l for l in lines()[-14:] if l.startswith('BROADCAST')))
    note('open an app', ask('open', '^OPEN', f'--es pkg {APP}')); time.sleep(3)
    note('tree of the app', ask('tree', r'^TREE')); note('window shot of the app', ask('wshot', r'^WSHOT', '--es name cover-wshot-app')); note('type', ask('text', '^TEXT', '--es value hello')); note('what the eye sees', lit('cover-eye-app'))
    time.sleep(45); note('after 45 s without a touch', where()); note('what the eye sees', lit('cover-eye-45'))
    before = len(lines()); sh(f'input tap {W // 2} {H // 2}'); time.sleep(2.5); note('a finger on it', ' ;; '.join(lines()[before:])); note('then', where())
    unlock(); note('person unlocks by hand', where()); note('events', ' ;; '.join(l for l in lines()[-8:]))


def s_ends():
    'Ends: the service goes away, the shell loop after adb is gone'
    service(True); unlock(); before = len(lines()); service(False); time.sleep(2); note('service switched off', ' ;; '.join(lines()[before:])); note('then', where())
    unlock(); service(True); before = len(lines()); pid = sh(f'pidof {APP}'); adb('root'); time.sleep(4); adb('wait-for-device'); sh(f'kill -9 {pid}'); time.sleep(8)
    note('service process killed, Android starts it again', ' ;; '.join(lines()[before:])); adb('unroot'); time.sleep(4); adb('wait-for-device')
    unlock(); off_loop = "nohup setsid sh -c 'sleep 12; input keyevent 223; echo done > /data/local/tmp/loop.txt' >/dev/null 2>&1 &"
    sh('rm -f /data/local/tmp/loop.txt'); sh(off_loop); adb('kill-server'); time.sleep(20); adb('start-server'); adb('wait-for-device'); note('detached loop after adb kill-server', sh('cat /data/local/tmp/loop.txt') + ' ' + where())
    adb('tcpip', '5555'); time.sleep(5); note('adb over tcp', adb('connect', 'localhost:5555').strip()); unlock()
    sh('rm -f /data/local/tmp/loop.txt')
    subprocess.run(['adb', '-s', 'localhost:5555', 'shell', off_loop], capture_output=True, timeout=30); note('disconnect', adb('disconnect', 'localhost:5555').strip()); time.sleep(18)
    note('detached loop after adb disconnect', adb('-s', 'emulator-5554', 'shell', 'cat /data/local/tmp/loop.txt').strip()); note('then', where())
    note('strong sign-in needed after a lock by the service?', sh("dumpsys lock_settings | grep -iE 'strongauth' -A4")[:300])


class Helper:
    def __init__(self, **start):
        self.p = subprocess.Popen(['adb', 'shell', '-T', f'CLASSPATH={REMOTE} exec app_process / {MAIN}'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.q, self.n = queue.Queue(), 0
        threading.Thread(target=self._read, daemon=True).start(); note('start', json.dumps(self.ask('start', **start))[:300])
    def _read(self):
        for line in self.p.stdout:
            try: m = json.loads(line)
            except ValueError: continue
            if 'event' not in m: self.q.put(m)
        self.q.put({'error': 'ended'})
    def ask(self, op, timeout=40, **kw):
        self.n += 1
        try: self.p.stdin.write((json.dumps(dict(id=self.n, op=op, **kw)) + '\n').encode()); self.p.stdin.flush()
        except OSError as e: return {'error': f'gone {e}'}
        try: return self.q.get(timeout=timeout)
        except queue.Empty: return {'error': 'no answer'}
    def brief(self, op, **kw):
        t = time.time(); a = self.ask(op, **kw); xml = a.get('xml', '')
        if op == 'shot' and a.get('jpeg'): return f'jpeg {len(a["jpeg"])} in {time.time() - t:.1f}s'
        if xml: return f'texts={re.findall(chr(34).join(["text=", "([^", "]+)", ""]), xml)[:6]} in {time.time() - t:.1f}s'
        return json.dumps(a)[:260] + f' in {time.time() - t:.1f}s'


def s_second():
    'Second screen with the display off, through Doze and minutes'
    service(False); adb('push', 'apps/desktop/resources/phone-display/autark-display.jar', REMOTE); unlock(); sh('input keyevent 3'); off(); note('before', where())
    h = Helper(); note('after start', where())
    known = [('settings', 'com.android.settings'), ('probe', APP), ('contacts', 'com.android.contacts'), ('messages', 'com.google.android.apps.messaging'), ('chrome', 'com.android.chrome'), ('camera', 'com.android.camera2'), ('clock', 'com.google.android.deskclock'), ('photos', 'com.google.android.apps.photos'), ('files', 'com.google.android.documentsui')]
    have = sh('pm list packages')
    for name, pkg in known:
        if f'package:{pkg}\n' not in have + '\n': note(f'{name} not on this image'); continue
        a = h.brief('open', package=pkg); time.sleep(3); cell('open', 'off', f'second screen: {name}', f'{a} tree {h.brief("tree")} shot {h.brief("shot", edge=800)} | {where()}')
        if name == 'probe':
            cell('type', 'off', 'second screen', h.brief('type', text='hello')); time.sleep(1); note('typed', h.brief('tree')); note('the app sees', [l for l in lines() if l.startswith('RESUMED')][-2:])
            cell('tap', 'off', 'second screen', h.brief('tap', x=300, y=900)); cell('swipe', 'off', 'second screen', h.brief('swipe', points=[[300, 1500], [300, 600]], ms=300)); cell('key back', 'off', 'second screen', h.brief('key', code=4))
    sh(f'am start --display 2 -n {APP}/.Secure'); time.sleep(3); cell('protected window', 'off', 'second screen', f'{h.brief("tree")} shot {h.brief("shot", edge=800)} | app sees {[l for l in lines() if l.startswith("RESUMED")][-1:]}')
    sh('dumpsys battery unplug'); note('doze', sh('dumpsys deviceidle force-idle')); h.brief('open', package='com.android.settings')
    for minute in range(1, 7):
        time.sleep(60); a = h.ask('shot', edge=1600)
        if a.get('jpeg'): open(f'{OUT}/second-{minute}.jpg', 'wb').write(base64.b64decode(a['jpeg']))
        cell(f'second screen after {minute} min in Doze', 'off', 'helper', f'{h.brief("tree")} swipe {h.brief("swipe", points=[[300, 1500], [300, 700]], ms=300)} | idle={sh("dumpsys deviceidle get deep")} {where()}')
    sh('dumpsys deviceidle unforce; dumpsys battery reset'); h.p.stdin.close(); time.sleep(3); note('after the end', where())


def main():
    global W, H, BOX
    note('phone', f"{sh('getprop ro.product.model')} Android {sh('getprop ro.build.version.release')} sdk {sh('getprop ro.build.version.sdk')} {sh('getprop ro.build.fingerprint')}")
    W, H = map(int, re.search(r'(\d+)x(\d+)', sh('wm size')).groups())
    note('install', adb('install', '-g', 'probe/out/probe.apk', timeout=180).strip()[-60:])
    sh('settings put system screen_off_timeout 600000; settings put global stay_on_while_plugged_in 0; settings put secure lock_screen_show_notifications 1; settings put secure lock_screen_allow_private_notifications 1')
    sh('wm dismiss-keyguard'); sh(f'am start -n {APP}/.Main --ez note true'); time.sleep(4); sh('input keyevent 3')
    note('lock', sh(f'locksettings set-pattern {PATTERN}')); off(); time.sleep(6); sh('input keyevent 224'); time.sleep(2); bouncer()
    said, xml = dump('bouncer'); BOX = pattern_box(xml); note('bouncer', said); note('pattern box', BOX); note('bouncer picture (shell)', lit('bouncer-cap'))
    service(True); note('bouncer picture (service)', ask('shot', '^SHOT', '--es name bouncer-svc')); note('bouncer tree (service)', ask('tree', '^TREE')); service(False)
    if not BOX: BOX = (round(W * .13), round(H * .52), round(W * .87), round(H * .52 + W * .74)); note('guessed box', BOX)
    unlock(); note('unlocked', where())
    for fn in (s_cover, s_second): section(fn)
    adb('pull', f'/sdcard/Android/data/{APP}/files', f'{OUT}/service', timeout=120)
    open(f'{OUT}/table.json', 'w').write(json.dumps([dict(action=a, way=w, state=s, value=v) for (a, w, s), v in table.items()], indent=1, ensure_ascii=False))
    open(f'{OUT}/log.txt', 'w').write('\n'.join(results)); open(f'{OUT}/probe-lines.txt', 'w').write('\n'.join(lines()))


try: main()
except Exception: note('FAILED', traceback.format_exc()); open(f'{OUT}/log.txt', 'w').write('\n'.join(results)); sys.exit(1)
