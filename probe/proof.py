"""Proof of the agents' own screen on an Android emulator (task 2.1.98). Each scenario writes its findings, dumps and pictures to out-proof/."""
import base64, json, os, re, subprocess, sys, threading, time, traceback, queue

OUT = 'out-proof'
os.makedirs(OUT, exist_ok=True)
JAR = 'host/apps/desktop/resources/phone-display/autark-display.jar'
SHARED = {'on': True, 'off': False}.get(os.environ.get('SEPARATE'))  # Android keeps every plain virtual display in the person's screen group; None: the image does not say, scenario 12 reads it from the group its plain display got
REMOTE = '/data/local/tmp/proof-of-autark-display.jar'
MAIN = 'com.teydra.autark.display.PhoneDisplay'
PIN = '1234'
results = []
sdk = 0


def adb(*args, timeout=60, raw=False):
    r = subprocess.run(['adb', *args], capture_output=True, timeout=timeout)
    return r.stdout if raw else (r.stdout + r.stderr).decode('utf8', 'replace')


def sh(cmd, timeout=60):
    return adb('shell', cmd, timeout=timeout)


def note(what, value=''):
    line = f'   {what}: {value}' if value != '' else f'   {what}'
    print(line, flush=True)
    results.append(line)


def check(what, ok, detail=''):
    line = f'   [{"PASS" if ok else "FAIL"}] {what}' + (f'  ({detail})' if detail != '' else '')
    print(line, flush=True)
    results.append(line)


class Helper:
    def __init__(self, notice=None, start=True, **extra):
        self.p = subprocess.Popen(['adb', 'shell', '-T', f'CLASSPATH={REMOTE} exec app_process / {MAIN}'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.q, self.err, self.n, self.events = queue.Queue(), [], 0, []
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=lambda: [self.err.append(l.decode('utf8', 'replace')) for l in self.p.stderr], daemon=True).start()
        self.info = None
        if start:
            req = dict(**extra)
            if notice: req['notice'] = notice
            t = time.time()
            self.info = self.ask('start', **req)
            note('helper start', f'{json.dumps(self.info)} in {time.time() - t:.2f}s')
            if self.err: note('stderr', ''.join(self.err)[:1500])

    def _read(self):
        for line in self.p.stdout:
            try: m = json.loads(line)
            except ValueError: note('no JSON on stdout', line[:200]); continue
            if 'event' in m: self.events.append(m)
            else: self.q.put(m)
        self.q.put({'error': 'ended', 'code': 'ended'})

    def ask(self, op, timeout=40, **kw):
        self.n += 1
        self.p.stdin.write((json.dumps(dict(id=self.n, op=op, **kw)) + '\n').encode()); self.p.stdin.flush()
        try: return self.q.get(timeout=timeout)
        except queue.Empty: return {'error': 'no answer', 'code': 'timeout'}

    def timed(self, op, **kw):
        t = time.time(); a = self.ask(op, **kw); short = {k: (v if len(str(v)) < 160 else f'<{len(str(v))} chars>') for k, v in a.items()}
        note(f'{op} {json.dumps(kw, ensure_ascii=False)}', f'{json.dumps(short, ensure_ascii=False)} in {time.time() - t:.2f}s')
        return a

    def shot(self, name):
        a = self.timed('shot', edge=1600)
        if a.get('jpeg'): open(f'{OUT}/{name}.jpg', 'wb').write(base64.b64decode(a['jpeg']))
        return a

    def tree(self, name=None):
        a = self.timed('tree')
        if name: open(f'{OUT}/{name}.xml', 'w').write(a.get('xml', json.dumps(a)))
        return a.get('xml', '')

    def tap_id(self, rid):
        m = re.search(r'<node[^>]*resource-id="[^"]*:id/' + rid + r'"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', self.tree())
        if not m: note('not in tree', rid); return
        l, t, r, b = map(int, m.groups())
        return self.timed('tap', x=(l + r) // 2, y=(t + b) // 2)

    def stop(self):
        try: self.p.stdin.close()
        except OSError: pass
        try: self.p.wait(10)
        except subprocess.TimeoutExpired: note('helper did not end on stdin EOF'); self.p.kill()
        time.sleep(1.5)


def shot(name):
    data = adb('exec-out', 'screencap', '-p', raw=True)
    open(f'{OUT}/{name}.png', 'wb').write(data)
    return len(data)


def grep(cmd, pattern, limit=30):
    text = sh(cmd)
    return [l.strip() for l in text.splitlines() if re.search(pattern, l)][:limit], text


def look(name, picture=True):
    """What the phone itself says about the person's screen, the lock, the focus and the keyboard."""
    power, full = grep('dumpsys power', r'^\s*mWakefulness=|Display Group User Activity|displayGroup|PowerGroup|mHalInteractive|autark|SCREEN_BRIGHT|wakefulness', 25)
    open(f'{OUT}/{name}-power.txt', 'w').write(full)
    disp, full = grep('dumpsys display', r'mScreenState=|mGlobalDisplayState|mCommittedState|DisplayDeviceInfo\{|mBlanked|state=|FLAG_OWN|displayGroupId', 40)
    open(f'{OUT}/{name}-display.txt', 'w').write(full)
    pol, full = grep('dumpsys window policy', r'showing=|showingAndNotOccluded|mAwake|mScreenOnEarly|screenState|interactiveState|mIsShowing|secure=|inputRestricted|isKeyguard', 20)
    open(f'{OUT}/{name}-policy.txt', 'w').write(full)
    win, full = grep('dumpsys window displays', r'Display: mDisplayId|mCurrentFocus|mFocusedApp=|mTopFocusedDisplayId|mAwake|sleep', 20)
    open(f'{OUT}/{name}-window.txt', 'w').write(full)
    top, full = grep('dumpsys window', r'mTopFocusedDisplayId|imeInputTarget|imeLayeringTarget|mInputMethodWindow|KeyguardShowing|KeyguardController|mKeyguardShowing|mAodShowing|mOccluded|mKeyguardGoingAway', 20)
    open(f'{OUT}/{name}-windowall.txt', 'w').write(full)
    trust, _ = grep('dumpsys trust', r'deviceLocked', 3)
    ime, full = grep('dumpsys input_method', r'mInputShown|mCurTokenDisplayId|mDisplayIdToShowIme|mImeWindowVis|mCurFocusedWindow=|mCurrentTokenDisplayId', 10)
    open(f'{OUT}/{name}-ime.txt', 'w').write(full)
    act, full = grep('dumpsys activity activities', r'topResumedActivity|mTopResumedActivity|ResumedActivity|Display #|KeyguardShowing|mKeyguardShowing|\* Task\{', 30)
    open(f'{OUT}/{name}-activities.txt', 'w').write(full)
    print(f'   --- {name}')
    for kind, lines in (('power', power), ('display', disp), ('policy', pol), ('window', win), ('windowall', top), ('trust', trust), ('ime', ime), ('activities', act)):
        for l in lines: results.append(f'      {name} {kind}| {l[:300]}'); print(f'      {kind}| {l[:300]}')
    if picture: shot(name)


def log_clear(): adb('logcat', '-c')
def probe(tag=''): return [re.sub(r'^.*?PROBE\s*:\s*', '', l) for l in adb('logcat', '-d', '-s', 'PROBE:I').splitlines() if 'PROBE' in l and '---' not in l]


def main_xml():
    sh('uiautomator dump /data/local/tmp/ui.xml'); return sh('cat /data/local/tmp/ui.xml')


def main_tap(pattern):
    x = main_xml()
    m = re.search(r'<node[^>]*' + pattern + r'[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x)
    if not m: note('not on the main screen', pattern); return False
    l, t, r, b = map(int, m.groups()); sh(f'input tap {(l + r) // 2} {(t + b) // 2}'); return True


def locked(): return '=1' in ''.join(grep('dumpsys trust', r'deviceLocked', 1)[0])
def main_state():
    """1 off, 2 on, 3 doze (DisplayPowerController of display 0)."""
    m = re.search(r'Display States.*?Display Id=0\s*\n\s*Display State=(\w+)', sh('dumpsys display'), re.S)
    return m.group(1) if m else '?'
def tasks_on():
    out, cur = {}, None
    for l in sh('dumpsys activity activities').splitlines():
        m = re.match(r'\s*Display #(\d+)', l)
        if m: cur = int(m.group(1)); out[cur] = []
        m = re.search(r'\* ActivityRecord\{\S+ \S+ (\S+)', l) or re.search(r'Hist\s+#\d+: ActivityRecord\{\S+ \S+ (\S+)', l)
        if m and cur is not None: out[cur].append(m.group(1))
    return out


def launch(pkg, wait=2): sh(f'am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n com.autark.probe.{pkg}/com.autark.probe.Main'); time.sleep(wait)


def unlock():
    if 'OFF' in main_state() or main_state() != 'ON': sh('input keyevent 224'); time.sleep(1.5)
    if locked() or keyguard():
        sh('input keyevent 82'); time.sleep(1); sh('input swipe 540 1700 540 300 200'); time.sleep(1.5)
        sh(f'input text {PIN}'); sh('input keyevent 66'); time.sleep(2.5)
    return not locked()


def pairings(address='02:41:55:'):
    """The numbers of the phone's companion pairings with this address (the helper's own by default). Android 17 prints each several times."""
    return sorted(set((re.search(r'(?i)\bm?id=(\d+)', l) or [l.strip()[:200]] * 2)[1] for l in (sh('dumpsys companiondevice') + sh('cmd companiondevice list 0')).splitlines() if address in l.lower() and 'id=' in l.lower() and not l.strip().startswith('associationInfoCache')))


def keyguard(): return bool(re.search(r'^\s*(showing=true|mIsShowing=true)', sh('dumpsys window policy'), re.M))


ROUND = os.environ.get('ROUND', 'all').split(',')
def scenario(name):
    def wrap(f):
        if ROUND == ['all'] and name.startswith('11 ') or ROUND != ['all'] and name.split()[0] not in ROUND: return f
        print(f'\n=== {name}', flush=True); results.append(f'=== {name}')
        t = time.time()
        try: f()
        except Exception: traceback.print_exc(); results.append('   [CRASH] ' + traceback.format_exc()[-800:])
        crash = [l for l in adb('logcat', '-d', '-b', 'crash').splitlines() if l.strip() and '---' not in l][:20]
        if crash: note('crash log', '\n'.join(crash)); adb('logcat', '-b', 'crash', '-c')
        results.append(f'   ({time.time() - t:.0f}s)')
        open(f'{OUT}/results.txt', 'w').write('\n'.join(results))
        return f
    return wrap


sdk = int(sh('getprop ro.build.version.sdk'))
note('phone', sh('getprop ro.build.fingerprint').strip()); note('sdk', sdk); note('id', sh('id').strip()); note('size', sh('wm size; wm density').strip())
adb('push', JAR, REMOTE); sh(f'chmod 444 {REMOTE}')
for a in ('person', 'agent', 'single', 'secure', 'fixed', 'door', 'stray', 'over', 'remote'): note(a, adb('install', '-r', '-g', f'probe/out/{a}.apk').strip()[-60:])
sh('settings put secure show_ime_with_hard_keyboard 1; settings put system screen_off_timeout 1800000; svc power stayon false; cmd battery unplug; for k in window_animation_scale transition_animation_scale animator_duration_scale; do settings put global $k 0; done')
sh('echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome')


def lost(lines): return [l for l in lines if l.startswith('person') and ('focus=false' in l or 'topResumed=false' in l or 'pause' in l)]


def icon(app):
    """As a person does it: home, all apps, the app's icon."""
    sh('input keyevent 3'); time.sleep(1.5); sh('input swipe 540 1900 540 500 250'); time.sleep(2.5)
    ok = main_tap(f'text="Probe {app}"'); note(f'icon of {app} tapped', ok)
    if not ok: shot(f'no-icon-{app}'); sh(f'am start --display 0 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n com.autark.probe.{app}/com.autark.probe.Main')
    time.sleep(2)


def host_scenario():
    """The branch's own TypeScript against this phone; its [PASS]/[FAIL] lines are taken over."""
    unlock(); launch('person'); main_tap(r'resource-id="[^"]*:id/field"'); time.sleep(1)
    r = subprocess.run(['node', 'probe/host-proof.ts', 'host/apps/desktop', str(sdk)], capture_output=True, timeout=400)
    for l in (r.stdout + r.stderr).decode('utf8', 'replace').splitlines():
        print('   ' + l, flush=True); results.append('   ' + l)
    check('the host proof ran to its end', r.returncode == 0 and b'[PASS]' in r.stdout, r.returncode)


if sdk < 34:
    @scenario('0 Android 13: refused, and the person notices nothing')
    def s0():
        launch('person'); main_tap(r'resource-id="[^"]*:id/field"'); time.sleep(2); sh('input text abc'); log_clear()
        h = Helper(notice=dict(title='Autark works on a second screen', text='-', channel='Second screen')); check('refused as unsupported', h.info.get('code') == 'unsupported', h.info)
        a = h.timed('open', package='com.autark.probe.agent'); check('opens nothing', a.get('code') == 'closed'); h.stop()
        sh('input text def'); time.sleep(1); lines = probe(); [note('log', l) for l in lines]
        check('the person lost nothing and types on', not lost(lines) and any('text=abcdef' in l for l in lines)); check('no display left', '"Autark"' not in sh('dumpsys display'))
    scenario('8h the host code of the branch')(host_scenario)
    print('\n\n######## SUMMARY'); [print(l) for l in results if '===' in l or '[PASS]' in l or '[FAIL]' in l or '[CRASH]' in l]
    sys.exit(0)


@scenario('1 unlocked: the person types, the agent works beside')
def s1():
    launch('person'); main_tap(r'resource-id="[^"]*:id/field"'); time.sleep(2); sh('input text abc')
    look('1a-person-types')
    log_clear()
    h = Helper()
    look('1b-display-open')
    h.timed('open', package='com.autark.probe.agent'); time.sleep(1)
    look('1c-agent-app-open')
    h.tap_id('field'); h.timed('type', text='hello Agent 1'); h.timed('type', text=' äöü€😀'); h.tap_id('count'); time.sleep(.5)
    x = h.tree('1d-agent-tree'); h.shot('1d-agent-screen'); h.timed('state')
    look('1d-after-agent-input')
    sh('input text def'); time.sleep(1); shot('1e-person-typed-on')
    before = len(probe()); sh('input tap 540 1870'); time.sleep(.3); sh('input tap 645 1870'); time.sleep(1); shot('1e-person-typed-on-screen-keys')
    lines = probe(); open(f'{OUT}/1-probe.log', 'w').write('\n'.join(lines))
    for l in lines: note('log', l)
    person = [l for l in lines if l.startswith('person')]; agent = [l for l in lines if l.startswith('agent')]
    d = h.info.get('display')
    check('app runs on the second display', any(f'display={d} resume' in l for l in agent))
    check('the person\'s app lost neither focus nor top place', not lost(lines), lost(lines))
    check('no touch reached the person\'s app', not any('touch' in l for l in person))
    check('agent text arrived', 'hello Agent 1 äöü€😀' in x, re.findall(r'text="(hello[^"]*)"', x))
    check('agent button pressed once', 'Count 1' in x)
    gaps = []
    for n in range(30):
        h.timed('type', text='ä' if n % 2 else 'x'); y = h.tree()
        if ':id/count' not in y or ':id/field' not in y: gaps.append((n, len(y)))
    check('the tree is whole straight after typing, 30 times', not gaps, gaps)
    check('the person types on, in their own field (hardware keyboard)', any('text=abcdef' in l for l in person))
    check('the person types on with the on-screen keyboard', any('text=' in l and l.startswith('person') for l in lines[before:]), lines[before:])
    check('nothing the person typed landed at the agent', not any('text=' in l and ('def' in l or 'g' in l.split('text=')[1][13:]) for l in agent))
    check('keyboard still open for the person', any('mInputShown=true' in l for l in grep('dumpsys input_method', 'mInputShown')[0]))
    m = main_xml(); check('the main tree still works beside it (uiautomator)', 'com.autark.probe.person' in m, m[:200])
    # a protected app, reached by a link from another app
    h.tap_id('link'); time.sleep(2); note('tasks', tasks_on()); h.timed('state')
    s = h.shot('1f-secure-app')
    for n in range(10):  # its start window comes first on a slow emulator
        if s.get('protected'): break
        time.sleep(1); s = h.shot('1f-secure-app')
    note('protected after further looks', n); t = h.tree('1f-secure-tree')
    check('a protected app says so in the picture', s.get('protected') is True); check('its tree can be read', 'com.autark.probe.secure' in t)
    for op, kw in (('tap', dict(x=540, y=600)), ('type', dict(text='a')), ('key', dict(code=4))): a = h.timed(op, **kw); check(f'{op} on it answers protected', a.get('code') == 'protected')
    h.timed('open', package='com.autark.probe.agent'); time.sleep(1); h.timed('state'); x = h.tree(); check('back from it to the other app, as it was left', 'hello Agent 1' in x)
    early = []
    for n in range(4):
        h.timed('open', package='com.android.settings'); early.append(h.timed('key', code=4)); time.sleep(2); note('after it', h.timed('state').get('package'))
    check('a key straight after opening is taken, 4 times', all(a.get('ok') is True for a in early), early)
    h.timed('open', package='com.android.settings'); time.sleep(1); h.timed('key', code=4); time.sleep(1); a = h.timed('state'); check('BACK works in an app that is not protected', a.get('package') == 'com.autark.probe.agent')
    # the person's list of recent apps
    look('1g-before-recents'); sh('input keyevent 187'); time.sleep(3); shot('1h-recents'); m = main_xml(); open(f'{OUT}/1h-recents.xml', 'w').write(m)
    check('the agent\'s copy is not in the person\'s recent apps', 'Probe agent' not in m, re.findall(r'(?:text|content-desc)="([^"]*(?:Probe|Settings)[^"]*)"', m)); sh('input keyevent 3'); time.sleep(1); a = h.timed('state'); check('the agent\'s app stays through it', a.get('package') == 'com.autark.probe.agent')
    launch('person')
    pid = sh(f'pgrep -f {MAIN}').split()
    if pid:
        c = 'cat /proc/%s/stat' % pid[-1]; a1 = sh(c).split(); time.sleep(10); a2 = sh(c).split()
        note('cpu ticks (10 ms) in 10 s idle', int(a2[13]) + int(a2[14]) - int(a1[13]) - int(a1[14])); note('memory', grep(f'dumpsys meminfo {pid[-1]}', r'TOTAL PSS|TOTAL:')[0])
    log_clear(); h.stop(); look('1i-after-stop')
    lines = probe(); [note('log', l) for l in lines]
    check('the end changed nothing on the person\'s screen', not lost(lines), lost(lines))
    check('the agent\'s app ended with its screen', not any('com.autark.probe.agent' in r for d in tasks_on().values() for r in d), tasks_on())


note('PIN', sh(f'locksettings set-pin {PIN}').strip())


@scenario('2 the person switches the screen off while the agent works')
def s2():
    launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1); log_clear()
    sh('input keyevent 26'); time.sleep(4)
    look('2a-main-off')
    check('main screen off', main_state() != 'ON', main_state()); check('PHONE LOCKED after the power key', locked(), grep('dumpsys trust', 'deviceLocked')[0])
    h.timed('state'); h.tap_id('field'); h.timed('type', text='in the dark'); h.tap_id('count'); x = h.tree('2b-tree'); h.shot('2b-agent-screen')
    check('agent works on while dark and locked', 'in the dark' in x and 'Count 1' in x)
    h.timed('open', package='com.android.settings'); time.sleep(2); h.shot('2c-settings-opened-while-locked'); a = h.timed('state'); check('a further app opens while dark and locked', a.get('package') == 'com.android.settings')
    check('main still off', main_state() != 'ON', main_state()); check('still locked', locked())
    for l in probe(): note('log', l)
    note('adb gsm call', adb('emu', 'gsm', 'call', '5551234').strip()); time.sleep(5); look('2d-incoming-call'); h.timed('state'); adb('emu', 'gsm', 'cancel', '5551234'); time.sleep(3)
    if main_state() == 'ON': sh('input keyevent 26'); time.sleep(3)
    sh('input keyevent 224'); time.sleep(2); look('2e-woken-by-a-stranger')
    check('a stranger meets the lock', locked() and keyguard(), f'locked={locked()} keyguard={keyguard()}')
    h.timed('tap', x=500, y=500); check('agent input does not unlock', locked())
    sh('input keyevent 82'); time.sleep(1); sh('input swipe 540 1700 540 300 200'); time.sleep(2); shot('2f-pin-pad'); m = main_xml(); open(f'{OUT}/2f-pin-pad.xml', 'w').write(m)
    pad = 0
    for digit in PIN:
        k = re.search(r'<node[^>]*resource-id="[^"]*key' + digit + r'"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', m) or re.search(r'<node[^>]*(?:text|content-desc)="' + digit + r'"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', m)
        if k: l, t, r, b = map(int, k.groups()); sh(f'input tap {(l + r) // 2} {(t + b) // 2}'); pad += 1
    k = re.search(r'<node[^>]*resource-id="[^"]*key_enter"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', m)
    if k: l, t, r, b = map(int, k.groups()); sh(f'input tap {(l + r) // 2} {(t + b) // 2}')
    time.sleep(3); note('digits tapped on the pad', pad); check('the PIN opens it for the person (tapped on the lock screen)', not locked())
    if locked(): check('the PIN opens it for the person (keyboard)', unlock())
    time.sleep(1); look('2g-unlocked-by-the-person'); h.timed('state')
    h.stop()


@scenario('3 the screen times out while the agent works')
def s3():
    unlock(); launch('person'); sh('settings put system screen_off_timeout 15000'); h = Helper(); h.timed('open', package='com.autark.probe.agent')
    sh('input tap 500 1500')
    for i in range(8): time.sleep(5); h.tap_id('count')
    time.sleep(6); look('3a-timeout')
    check('main screen timed out although the agent kept tapping', main_state() != 'ON', main_state()); check('PHONE LOCKED after the timeout', locked())
    h.timed('state'); h.shot('3b-agent-screen'); h.stop(); time.sleep(2); look('3c-after-stop'); sh('settings put system screen_off_timeout 1800000')


@scenario('4 the agent begins while the phone is dark and locked')
def s4():
    unlock(); launch('person'); sh('input keyevent 26'); time.sleep(6)
    look('4a-dark'); check('dark and locked before', main_state() != 'ON' and locked(), f'{main_state()} {locked()}')
    log_clear(); h = Helper(); seen = [main_state() for _ in range(4)]; note('main screen right after the start', seen)
    check('main screen stayed off at the start', 'ON' not in seen, seen)
    h.timed('open', package='com.autark.probe.agent'); time.sleep(2); h.tap_id('field'); h.timed('type', text='started locked'); h.tap_id('count')
    x = h.tree('4b-tree'); h.shot('4b-agent-screen'); h.timed('state'); look('4b-dark-with-agent')
    check('agent works from a dark, locked start', 'started locked' in x and 'Count 1' in x); check('main off, locked', main_state() != 'ON' and locked(), f'{main_state()} {locked()}')
    a = h.timed('open', url='https://example.com/'); check('a link names the browser, not the app before it', a.get('opened') == 'com.android.chrome'); time.sleep(8); h.shot('4c-link'); h.tree('4c-link-tree'); h.timed('state'); note('tasks', tasks_on())
    h.stop(); time.sleep(3); look('4d-after-stop'); check('main off, locked after the end', main_state() != 'ON' and locked(), f'{main_state()} {locked()}')
    sh('input keyevent 224'); time.sleep(2); look('4e-woken'); check('a stranger meets the lock', locked() and keyguard())


@scenario('5 the person has or opens the same app')
def s5():
    unlock(); launch('single'); h = Helper()
    a = h.timed('open', package='com.autark.probe.single'); check('an app that exists once stays with the person while they look at it', a.get('busy') == 'com.autark.probe.single')
    launch('person'); log_clear(); a = h.timed('open', package='com.autark.probe.single'); time.sleep(1); note('tasks', tasks_on())
    check('it opens when it lies behind', a.get('opened') == 'com.autark.probe.single'); check('nothing changed in front of the person', not lost(probe()), lost(probe()))
    h.stop(); note('tasks', tasks_on())
    # both have a copy, the person's one has text in it
    launch('agent'); main_tap(r'resource-id="[^"]*:id/field"'); time.sleep(1); sh('input text mine'); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1); h.tap_id('field'); h.timed('type', text='yours'); note('two copies', tasks_on())
    log_clear(); icon('agent'); note('after the person opened it too', tasks_on()); h.timed('state'); look('5c-person-opens-same'); m = main_xml()
    check('the person gets their own copy, as they left it', 'com.autark.probe.agent' in m and 'mine' in m, re.findall(r'text="([^"]*)"', m)); x = h.tree(); check('the agent keeps its copy', 'yours' in x)
    for l in probe(): note('log', l)
    h.stop(); note('tasks', tasks_on())
    # only the agent has it
    sh('am force-stop com.autark.probe.agent'); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1); h.tap_id('field'); h.timed('type', text='yours')
    log_clear(); icon('agent'); t = tasks_on(); note('the person opens an app only the agent has', t); a = h.timed('state'); h.shot('5d-agent-screen'); look('5d-person-takes-it')
    check('it comes up in front of the person', any('com.autark.probe.agent' in r for r in t.get(0, [])), t); note('the agent\'s screen then', a)
    for l in probe(): note('log', l)
    a = h.timed('open', package='com.autark.probe.agent'); time.sleep(1); note('the agent opens it again', tasks_on()); h.timed('state'); h.stop()


@scenario('5f an app whose first screen hands over to its one main window')
def s5f():
    unlock(); launch('door'); time.sleep(1); note('tasks', tasks_on()); log_clear(); h = Helper()
    a = h.timed('open', package='com.autark.probe.door'); time.sleep(1.5); note('tasks', tasks_on()); look('5f-door'); check('says that the person has it open', a.get('busy') == 'com.autark.probe.door', a)
    m = main_xml(); check('it stands in front of the person as before', 'com.autark.probe.door' in m, re.findall(r'text="([^"]*)"', m)); note('log', probe())
    h.stop(); time.sleep(1); m = main_xml(); check('and after the end too', 'com.autark.probe.door' in m)
    launch('person'); h = Helper(); a = h.timed('open', package='com.autark.probe.door'); check('it opens when it lies behind', a.get('opened') == 'com.autark.probe.door', a); h.stop()


@scenario('5e the browser: the person reads a page, the agent opens a link')
def s5e():
    unlock(); sh('am start --display 0 -a android.intent.action.VIEW -d https://example.com/ -p com.android.chrome'); time.sleep(10); main_tap(r'text="No thanks"'); time.sleep(2); look('5e-1-person-reads'); note('tasks', tasks_on())
    h = Helper(); a = h.timed('open', url='https://www.iana.org/help/example-domains'); time.sleep(8); look('5e-2-agent-opened-link'); note('tasks', tasks_on()); h.shot('5e-2-agent-screen'); h.tree('5e-2-agent-tree'); h.timed('state')
    m = main_xml(); check('the person\'s page is still theirs', 'example.com' in m and 'iana' not in m, re.findall(r'text="([^"]{3,60})"', m)[:12])
    a = h.timed('open', package='com.android.chrome'); time.sleep(3); note('tasks', tasks_on()); h.timed('state'); look('5e-3-agent-opened-browser'); h.stop(); time.sleep(1); look('5e-4-after-stop'); note('tasks', tasks_on()); m = main_xml(); check('and after the end too', 'example.com' in m and 'iana' not in m, re.findall(r'text="([^"]{3,60})"', m)[:12])


@scenario('5g an app that is kept out')
def s5g():
    unlock(); launch('person'); h = Helper(keepOut=['com.autark.probe.agent']); a = h.timed('open', package='com.autark.probe.agent'); check('is not opened', a.get('code') == 'forbidden', a)
    a = h.timed('open', package='com.autark.probe.fixed'); check('another one is', a.get('opened') == 'com.autark.probe.fixed', a); time.sleep(1)
    sh(f"am start --display {h.info.get('display')} -n com.autark.probe.agent/com.autark.probe.Main"); time.sleep(2); s = h.timed('state'); a = h.timed('tap', x=300, y=300); b = h.timed('type', text='x'); c = h.timed('key', code=66)
    check('no touch and no key once it is in front', s.get('package') == 'com.autark.probe.agent' and a.get('code') == b.get('code') == c.get('code') == 'forbidden', f'{s} {a} {b} {c}'); h.stop()


@scenario('6 real apps on the second screen')
def s6():
    unlock(); launch('person'); h = Helper(); log_clear(); h.timed('open', package='com.autark.probe.fixed'); time.sleep(1); a = h.timed('state'); check('an app marked as not resizable runs there', a.get('package') == 'com.autark.probe.fixed')
    h.timed('open', url='tel:123'); time.sleep(3); h.shot('6-dialer'); h.timed('state')
    have = sh('pm list packages')
    for pkg in ('com.google.android.apps.messaging', 'com.google.android.gm', 'com.google.android.youtube', 'com.google.android.apps.photos', 'com.google.android.apps.maps', 'com.google.android.calendar', 'com.google.android.contacts', 'com.google.android.deskclock', 'com.google.android.documentsui', 'com.android.camera2', 'com.android.settings'):
        if f'package:{pkg}\n' not in have.replace('\r', ''): continue
        a = h.timed('open', package=pkg); time.sleep(4); s = h.timed('state'); h.shot('6-' + pkg.split('.')[-1]); check(f'{pkg} stays on the second screen', a.get('opened') is not None and s.get('package') not in (None, 'com.autark.probe.fixed'), f'{a} {s}')
    check('the person\'s app noticed none of it', not lost(probe()), lost(probe())); note('tasks', tasks_on())
    h.timed('swipe', points=[[540, 1800], [540, 600]], ms=300); a = h.timed('open', package='does.not.exist'); b = h.timed('open', url='nosuch:thing'); check('what is not there says so', a.get('code') == b.get('code') == 'not_found'); h.stop()


@scenario('7 the notice, and swiping it away')
def s7():
    unlock(); sh('input keyevent 3'); h = Helper(notice=dict(title='Autark works on a second screen', text='Your screen stays yours. Swipe this away to stop it.', channel='Second screen')); time.sleep(3)
    h.timed('open', package='com.autark.probe.agent'); n = grep('dumpsys notification --noredact', r'autark-second-screen|android.substName|android.title=.*Autark', 6)[0]; check('the notice is posted', any('Autark works' in l for l in n), n)
    m = None
    for i in range(10):
        sh('cmd statusbar expand-notifications'); time.sleep(2.5); x = main_xml(); m = re.search(r'text="Autark works on a second screen"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x)
        if m: break
    shot('7a-shade'); open(f'{OUT}/7a-shade.xml', 'w').write(x); check('the person sees it in the open shade', bool(m), f'after {i + 1} looks')
    if m:
        note('flags', grep('dumpsys notification --noredact', r'autark-second-screen.*flags|NO_DISMISS|^ +flags=', 4)[0])
        for n, way in enumerate(('200 {y} 1060 {y} 150', '200 {y} 1070 {y} 500', '900 {y} 10 {y} 500', '900 {y} 10 {y} 150')):
            x = main_xml(); m = re.search(r'text="Autark works on a second screen"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x)
            if not m: break
            y = (int(m.group(2)) + int(m.group(4))) // 2; sh('input swipe ' + way.format(y=y)); time.sleep(5); shot(f'7b-swiped-{n}'); note('swipe', f'{way} {h.p.poll()} {h.events}')
            if h.p.poll() is not None: break
        note('swiping it away ends the second screen', f'{h.p.poll()} {h.events}')
    sh('cmd statusbar collapse'); h.stop()
    launch('person'); h = Helper(notice=dict(title='Autark works on a second screen', text='Your screen stays yours. Tap here to end it.', channel='Second screen')); h.timed('open', package='com.autark.probe.agent'); time.sleep(3); log_clear()
    sh('cmd statusbar expand-notifications'); time.sleep(2.5); x = main_xml(); m = re.search(r'text="Autark works on a second screen"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x)
    if m: sh(f'input tap {(int(m.group(1)) + int(m.group(3))) // 2} {(int(m.group(2)) + int(m.group(4))) // 2}')
    time.sleep(5); shot('7c-tapped'); check('a tap on it ends the second screen', h.p.poll() is not None and {'event': 'dismissed'} in h.events, f'{bool(m)} {h.p.poll()} {h.events}')
    check('its display is gone', '"Autark"' not in sh('dumpsys display')); note('log', probe()); sh('cmd statusbar collapse'); time.sleep(1); check('the person is where they were', 'com.autark.probe.person' in main_xml()); h.stop()


@scenario('8 the cable comes out; two agents')
def s8():
    unlock(); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1); log_clear(); h.p.kill(); time.sleep(3)
    check('the helper ended with its line', not sh(f'pgrep -f {MAIN}').strip()); check('the display is gone', '"Autark"' not in sh('dumpsys display'))
    check('nothing jumped to the person', not any('com.autark.probe.agent' in r for r in tasks_on().get(0, [])), tasks_on())
    for l in probe(): note('log', l)
    main_tap(r'resource-id="[^"]*:id/field"'); log_clear()
    a, b = Helper(), Helper(); a.timed('open', package='com.autark.probe.agent'); b.timed('open', package='com.autark.probe.fixed'); time.sleep(1); a.timed('state'); b.timed('state'); a.tap_id('field'); b.tap_id('field'); a.timed('type', text='one'); b.timed('type', text='two')
    xa, xb = a.tree(), b.tree(); check('two agents, two screens', 'one' in xa and 'two' in xb and 'two' not in xa and 'one' not in re.findall(r'text="([^"]*)"', xb)); a.tap_id('count'); sh('input text zzz'); time.sleep(1); lines = probe(); [note('log', l) for l in lines]
    check('the person types on beside both', any(l.startswith('person') and 'zzz' in l for l in lines) and not lost(lines), lost(lines)); a.stop(); x = b.tree(); check('one ends, the other goes on', 'two' in x); b.stop()


scenario('8h the host code of the branch')(host_scenario)


@scenario('9 before the first unlock after a restart')
def s9():
    adb('reboot'); time.sleep(5); adb('wait-for-device', timeout=300)
    for _ in range(120):
        if sh('getprop sys.boot_completed').strip() == '1': break
        time.sleep(2)
    time.sleep(15); note('unlocked user', grep('dumpsys activity', r'RUNNING_LOCKED|RUNNING_UNLOCKED|State:')[0][:4])
    h = Helper(); a = h.timed('open', package='com.autark.probe.agent'); check('says that the phone must be unlocked once', a.get('code') == 'locked'); look('9a-before-first-unlock'); h.stop()


def front0():
    """The window in front on the person's screen, also behind the lock."""
    here = tasks_on().get(0) or ['nothing']
    return here[0]


def stray(app, had):
    """The phone is dark and locked, the person left their own app in front; the agent opens an app that wants display 0."""
    unlock(); sh(f'am force-stop com.autark.probe.{app}')
    if had: launch(app); sh('input keyevent 3'); time.sleep(1)
    launch('person'); sh('input keyevent 223'); time.sleep(4)
    if not locked(): sh('input keyevent 26'); time.sleep(4)
    front, light = front0(), main_state(); note('before', f'locked={locked()} display0={light} front={front} {tasks_on()}')
    check('the phone is locked and dark before', locked() and light != 'ON', light)
    log_clear(); h = Helper(); a = h.timed('open', package=f'com.autark.probe.{app}'); time.sleep(3)
    note('what the app did', [l for l in probe() if l.startswith(app)][:14])
    check('the open is refused with the lock as the reason', a.get('code') == 'locked', a)
    t = tasks_on(); check('the person finds their own window in front', front0() == front, t)
    if had: check('the window they had of that app is still there', any(f'probe.{app}/' in x for x in t.get(0, [])), t)
    else: check('nothing of that app is left on their screen', not any(f'probe.{app}/' in x for x in t.get(0, [])), t)
    check('still locked', locked()); t = time.time()
    while main_state() != light and time.time() - t < 45: time.sleep(1)  # an app may light the phone; its lock screen goes dark by itself
    check('their display is dark', main_state() == light, f'{main_state()} after {time.time() - t:.0f}s')
    b = h.timed('open', package='com.autark.probe.agent'); check('another app still opens beside the lock', b.get('opened') == 'com.autark.probe.agent', b)
    check('and it does not count as strayed', front0() == front, front0()); look(f'10-{app}-{had}'); h.stop()


@scenario('10a locked: an app that goes on in a new window on the person\'s screen')
def s10a(): stray('stray', False)


@scenario('10b locked: the same, and the person has a window of it behind')
def s10b(): stray('stray', True)


@scenario('10c locked: an app that shows over the lock screen and lights the phone')
def s10c(): stray('over', False)


@scenario('10d unlocked: such an app stays with the person, and the answer says so')
def s10d():
    unlock(); sh('am force-stop com.autark.probe.stray'); launch('person'); h = Helper()
    a = h.timed('open', package='com.autark.probe.stray'); check('told as elsewhere', a.get('elsewhere') == 'com.autark.probe.stray', a); h.stop()


@scenario('11 nobody asks for anything any more: the helper ends by itself')
def s11():
    unlock(); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(300)
    check('after five quiet minutes it is still there', h.p.poll() is None); h.timed('state'); t = time.time()
    while h.p.poll() is None and time.time() - t < 780: time.sleep(5)
    took = time.time() - t; check('it ends eleven minutes after the last request, with stdin still open', h.p.poll() is not None and 640 < took < 700, f'{took:.0f}s, exit {h.p.poll()}')
    check('its pairing is gone', not pairings(), pairings())
    time.sleep(2); left = sh('dumpsys power'); check('its wake lock is gone', 'autark:second-screen' not in re.sub(r'(?s)Wake Lock Log.*?\n\n', '', left)); check('its display is gone', len(tasks_on()) == 1, tasks_on())


def rights():
    """What the shell may do and which companion roles are held by whom."""
    text = sh('dumpsys package com.android.shell'); granted = sorted(set(re.findall(r'(\S+): granted=true', text)))
    held = {r: sh(f'cmd role get-role-holders --user 0 android.app.role.COMPANION_DEVICE_{r}').strip()[:120] for r in ('VIRTUAL_DEVICE', 'APP_STREAMING', 'NEARBY_DEVICE_STREAMING')}
    return granted, held


def notices(): return sorted(set(re.findall(r'NotificationRecord\(\S+ pkg=(\S+)', sh('dumpsys notification --noredact'))))


@scenario('12 a screen group of its own, whichever way the phone has')
def s12():
    global SHARED
    unlock(); launch('person'); note('flag', grep('dumpsys display', r'separate_timeouts')[0]); before, held = rights(); seen = notices(); note('roles before', held)
    note('a pairing of somebody else', sh('cmd companiondevice associate 0 com.android.shell 02:00:00:00:00:77').strip()[:200]); time.sleep(1); note('pairings', pairings('02:00:00:00:00:77'))
    t = time.time(); h = Helper(); took = time.time() - t; facts = h.info.get('facts') or {}; d = h.info.get('display'); note('facts', json.dumps(facts))
    check('the second screen opens', h.info.get('ok') is True, h.info)
    if SHARED is None: SHARED = (facts.get('plain') or {}).get('group') == 0; note('a plain display shares the group of the person', SHARED)
    check('the way fits the phone', facts.get('way') == ('device' if SHARED else 'plain'), facts); check('it opens within ten seconds', took < 10, f'{took:.1f}s')
    check('its group is not the person\'s', (facts.get(facts.get('way')) or {}).get('group', 0) > 0, facts)
    check('paired only when needed', len(pairings()) == (1 if SHARED else 0), pairings()); shot('12a-person-sees'); note('new notices', [n for n in notices() if n not in seen]); during, now = rights(); note('rights more meanwhile', [r for r in during if r not in before]); note('roles meanwhile', now)
    h.timed('open', package='com.autark.probe.agent'); time.sleep(1); h.tap_id('field'); h.timed('type', text='way one'); check('an app works there', 'way one' in h.tree('12b-tree')); h.shot('12b-screen')
    a = h.timed('open', package='com.autark.probe.remote'); time.sleep(1); note('after it', h.timed('state')); h.shot('12c-remote')
    if SHARED or sdk >= 36: check('an app that refuses such screens is told', a.get('code') == 'unavailable' and 'screen "main"' in a.get('error', ''), a)
    else: check('such an app opens on a plain screen', a.get('opened') == 'com.autark.probe.remote', a)
    a = h.timed('open', package='com.autark.probe.agent'); check('the next app opens after it', a.get('opened') == 'com.autark.probe.agent', a); time.sleep(1); check('as it was left', 'way one' in h.tree())
    b = Helper(); check('a second helper beside it', b.info.get('ok') is True, b.info); check('each has its own pairing', len(pairings()) == (2 if SHARED else 0), pairings())
    b.timed('open', package='com.autark.probe.fixed'); time.sleep(1); check('the first goes on', 'way one' in h.tree()); b.stop(); time.sleep(1); check('and also after the other ended', 'way one' in h.tree()); check('one pairing left', len(pairings()) == (1 if SHARED else 0), pairings())
    pids = sh(f'pgrep -f {MAIN}').split(); note('killed', sh('kill -9 ' + ' '.join(pids))); time.sleep(3); note('pairings after the kill', pairings()); check('no display is left of a killed helper', len(tasks_on()) == 1, tasks_on())
    c = Helper(); check('the next one opens', c.info.get('ok') is True, c.info); check('and took back what the killed one left', len(pairings()) == (1 if SHARED else 0), pairings())
    if SHARED:  # an app may start one that refuses such screens: Android puts its own notice there, and the next open must not take it for its own
        c.timed('open', package='com.autark.probe.agent'); sh(f"am start --display {c.info.get('display')} -f 0x18000000 -n com.autark.probe.remote/com.autark.probe.Main"); time.sleep(2); note('the notice', c.timed('state'))
        a = c.timed('open', package='com.autark.probe.agent'); check('an app opens over the notice of Android', a.get('opened') == 'com.autark.probe.agent', a)
    c.stop(); time.sleep(2)
    check('no pairing after the end', not pairings(), pairings()); check('the other pairing is untouched', len(pairings('02:00:00:00:00:77')) == 1 or sdk < 34, pairings('02:00:00:00:00:77'))
    after, left = rights(); note('roles after', left); check('the shell lost no right', not [r for r in before if r not in after], [r for r in before if r not in after]); note('rights it kept', [r for r in after if r not in before])
    sh('cmd companiondevice disassociate 0 com.android.shell 02:00:00:00:00:77; cmd companiondevice disassociate 0 com.android.shell --mac-address 02:00:00:00:00:77')
    check('the person\'s app is still in front', 'probe.person' in front0(), front0())


print('\n\n######## SUMMARY'); [print(l) for l in results if '===' in l or '[PASS]' in l or '[FAIL]' in l or '[CRASH]' in l]
open(f'{OUT}/results.txt', 'w').write('\n'.join(results))
