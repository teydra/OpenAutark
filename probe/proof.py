"""Proof of the agents' own screen on an Android emulator (task 2.1.98). Each scenario writes its findings, dumps and pictures to out-proof/."""
import base64, json, os, re, subprocess, sys, threading, time, traceback, queue

OUT = 'out-proof'
os.makedirs(OUT, exist_ok=True)
JAR = 'autark-display.jar'
REMOTE = '/data/local/tmp/autark-display-proof.jar'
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
            req = dict(width=1080, height=2340, dpi=420, **extra)
            if notice: req['notice'] = notice
            if sdk < 34: req['unchecked'] = True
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


def keyguard(): return bool(re.search(r'^\s*(showing=true|mIsShowing=true)', sh('dumpsys window policy'), re.M))


def scenario(name):
    def wrap(f):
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
for a in ('person', 'agent', 'single', 'secure', 'fixed'): note(a, adb('install', '-r', '-g', f'probe/out/{a}.apk').strip()[-60:])
sh('settings put secure show_ime_with_hard_keyboard 1; settings put system screen_off_timeout 1800000; svc power stayon false; cmd battery unplug; for k in window_animation_scale transition_animation_scale animator_duration_scale; do settings put global $k 0; done')


@scenario('1 unlocked: the person types, the agent works beside')
def s1():
    launch('person'); main_tap(r'resource-id="[^"]*:id/field"'); time.sleep(2); sh('input text abc')
    look('1a-person-types')
    log_clear()
    h = Helper()
    look('1b-display-open')
    a = h.timed('open', package='com.autark.probe.agent'); time.sleep(1)
    look('1c-agent-app-open')
    h.tap_id('field'); h.timed('type', text='hello Agent 1'); h.timed('type', text=' äöü€😀'); h.tap_id('count'); time.sleep(.5)
    x = h.tree('1d-agent-tree'); h.shot('1d-agent-screen'); h.timed('state')
    look('1d-after-agent-input')
    sh('input text def'); time.sleep(1); shot('1e-person-typed-on')
    lines = probe(); open(f'{OUT}/1-probe.log', 'w').write('\n'.join(lines))
    person = [l for l in lines if l.startswith('person')]; agent = [l for l in lines if l.startswith('agent')]
    for l in lines: note('log', l)
    d = h.info.get('display')
    check('app runs on the second display', any(f'display={d} resume' in l for l in agent))
    check('the person\'s app lost neither focus nor top place', not any('focus=false' in l or 'topResumed=false' in l or 'pause' in l for l in person))
    check('no touch reached the person\'s app', not any('touch' in l for l in person))
    check('agent text arrived', 'hello Agent 1 äöü€😀' in x, re.findall(r'text="(hello[^"]*)"', x))
    check('agent button pressed once', 'Count 1' in x)
    check('the person types on, in their own field', any('text=abcdef' in l for l in person))
    check('keyboard still open for the person', any('mInputShown=true' in l for l in grep('dumpsys input_method', 'mInputShown')[0]))
    m = main_xml(); check('the main tree still works beside it (uiautomator)', 'com.autark.probe.person' in m)
    # a link from one app to another stays on the display
    h.tap_id('link'); time.sleep(2); note('tasks', tasks_on()); h.timed('state')
    s = h.shot('1f-secure-app'); t = h.tree('1f-secure-tree')
    check('a protected app is black in the picture', bool(s.get('blank'))); check('its tree can be read', 'com.autark.probe.secure' in t)
    h.timed('key', code=4); time.sleep(1); h.timed('state')
    # cost while nothing happens
    pid = sh(f'pgrep -f {MAIN}').split()
    note('pid', pid)
    if pid:
        c = 'cat /proc/%s/stat' % pid[-1]; a1 = sh(c).split(); time.sleep(10); a2 = sh(c).split()
        note('cpu ticks (10 ms) in 10 s idle', int(a2[13]) + int(a2[14]) - int(a1[13]) - int(a1[14])); note('memory', grep(f'dumpsys meminfo {pid[-1]}', r'TOTAL PSS|TOTAL:')[0])
    log_clear(); h.stop(); look('1g-after-stop')
    lines = probe(); [note('log', l) for l in lines]
    check('the end changed nothing on the person\'s screen', not any(l.startswith('person') and ('focus=false' in l or 'pause' in l) for l in lines))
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
    h.timed('open', package='com.android.settings'); time.sleep(2); h.shot('2c-settings-opened-while-locked'); h.timed('state')
    check('main still off', main_state() != 'ON', main_state()); check('still locked', locked())
    for l in probe(): note('log', l)
    note('adb gsm call', adb('emu', 'gsm', 'call', '5551234').strip()); time.sleep(5); look('2d-incoming-call'); h.timed('state'); adb('emu', 'gsm', 'cancel', '5551234'); time.sleep(3)
    if main_state() == 'ON': sh('input keyevent 26'); time.sleep(3)
    sh('input keyevent 224'); time.sleep(2); look('2e-woken-by-a-stranger')
    check('a stranger meets the lock', locked() and keyguard(), f'locked={locked()} keyguard={keyguard()}')
    h.timed('tap', x=500, y=500); check('agent input does not unlock', locked())
    check('the PIN opens it for the person', unlock()); time.sleep(1); look('2f-unlocked-by-the-person'); h.timed('state')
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
    h.timed('open', url='https://example.com/'); time.sleep(8); h.shot('4c-link'); h.tree('4c-link-tree'); h.timed('state'); note('tasks', tasks_on())
    h.stop(); time.sleep(3); look('4d-after-stop'); check('main off, locked after the end', main_state() != 'ON' and locked(), f'{main_state()} {locked()}')
    sh('input keyevent 224'); time.sleep(2); look('4e-woken'); check('a stranger meets the lock', locked() and keyguard())


@scenario('5 an app that exists once')
def s5():
    unlock(); launch('single'); h = Helper()
    a = h.timed('open', package='com.autark.probe.single'); check('left with the person while they look at it', a.get('busy') == 'com.autark.probe.single')
    launch('person'); log_clear(); a = h.timed('open', package='com.autark.probe.single'); time.sleep(1); note('tasks', tasks_on()); look('5a-single-moved')
    check('opens when it lies behind', a.get('opened') == 'com.autark.probe.single')
    h.stop(); note('tasks', tasks_on()); look('5b-after-stop')
    for l in probe(): note('log', l)
    # two copies of a normal app
    launch('agent'); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1); note('two copies', tasks_on())
    # the person opens the same app
    log_clear(); launch('agent'); note('after the person opened it too', tasks_on()); h.timed('state'); look('5c-person-opens-same')
    for l in probe(): note('log', l)
    h.stop(); note('tasks', tasks_on())
    sh('am force-stop com.autark.probe.agent'); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1)
    log_clear(); launch('agent'); note('person opens an app only the agent has', tasks_on()); h.timed('state'); look('5d-person-takes-it')
    for l in probe(): note('log', l)
    h.stop()


@scenario('6 an app that wants no second screen, a dialer link')
def s6():
    unlock(); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.fixed'); time.sleep(1); h.timed('state'); note('tasks', tasks_on()); h.shot('6a-fixed')
    h.timed('open', url='tel:123'); time.sleep(3); h.shot('6b-dialer'); h.timed('state'); note('tasks', tasks_on()); h.timed('open', package='com.android.chrome'); time.sleep(4); h.shot('6c-chrome'); h.timed('state')
    h.timed('swipe', points=[[540, 1800], [540, 600]], ms=300); h.timed('open', package='does.not.exist'); h.timed('open', url='nosuch:thing'); h.timed('tap', x=540, y=1000); look('6d'); h.stop()


@scenario('7 the notice, and swiping it away')
def s7():
    unlock(); sh('input keyevent 3'); h = Helper(notice=dict(title='Autark works on a second screen', text='Your screen stays yours. Swipe this away to stop it.', channel='Second screen')); time.sleep(3)
    h.timed('open', package='com.autark.probe.agent'); note('notification', grep('dumpsys notification --noredact', r'autark-second-screen|android.substName|android.title=.*Autark', 6)[0])
    sh('cmd statusbar expand-notifications'); time.sleep(2); shot('7a-shade'); x = main_xml()
    m = re.search(r'text="Autark works on a second screen"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x); check('the notice is there', bool(m))
    if m:
        y = (int(m.group(2)) + int(m.group(4))) // 2; sh(f'input swipe 200 {y} 1060 {y} 150'); time.sleep(5); shot('7b-swiped')
        check('swiping it away ends the second screen', h.p.poll() is not None and {'event': 'dismissed'} in h.events, f'{h.p.poll()} {h.events}')
        check('its display is gone', 'Autark' not in sh('dumpsys display | grep -m1 "DisplayDeviceInfo{\\"Autark"'))
    sh('cmd statusbar collapse'); h.stop()


@scenario('8 the cable comes out')
def s8():
    unlock(); launch('person'); h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(1); log_clear(); h.p.kill(); time.sleep(3)
    check('the helper ended with its line', not sh(f'pgrep -f {MAIN}').strip()); check('the display is gone', '"Autark"' not in sh('dumpsys display'))
    check('nothing jumped to the person', not any('com.autark.probe.agent' in r for r in tasks_on().get(0, [])), tasks_on())
    for l in probe(): note('log', l)
    a, b = Helper(), Helper(); a.timed('open', package='com.autark.probe.agent'); b.timed('open', package='com.autark.probe.secure'); time.sleep(1); a.timed('state'); b.timed('state'); a.tap_id('field'); b.tap_id('field'); a.timed('type', text='one'); b.timed('type', text='two')
    xa, xb = a.tree(), b.tree(); check('two agents, two screens', 'one' in xa and 'two' in xb and 'two' not in xa); a.stop(); b.stop()


@scenario('9 before the first unlock after a restart')
def s9():
    adb('reboot'); time.sleep(5); adb('wait-for-device', timeout=300)
    for _ in range(120):
        if sh('getprop sys.boot_completed').strip() == '1': break
        time.sleep(2)
    time.sleep(15); note('unlocked user', grep('dumpsys activity', r'RUNNING_LOCKED|RUNNING_UNLOCKED|State:')[0][:4])
    h = Helper(); h.timed('open', package='com.autark.probe.agent'); time.sleep(2); h.timed('state'); h.shot('9a'); look('9a-before-first-unlock'); h.stop()


print('\n\n######## SUMMARY'); [print(l) for l in results if '===' in l or '[PASS]' in l or '[FAIL]' in l or '[CRASH]' in l]
open(f'{OUT}/results.txt', 'w').write('\n'.join(results))
