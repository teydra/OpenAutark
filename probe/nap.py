# THROWAWAY: lets a locked emulator lie still until "Hey Autark" naps, and writes down what the phone itself says about it.
# nap.py <A|B1|B2|C1|C2|D1|D2|E1|E2|E3|E4|E5|E6> <voice folder> <out>; E1 to E6 are the second proof (second.py). Sound goes into the host's null sink 'room';
# bridge.py carries the room to the phone's microphone.
import base64, calendar, hashlib, json, os, re, subprocess, sys, threading, time
import second, rest
import numpy as np
from scipy.signal import resample_poly

JOB, VOICE, OUT = sys.argv[1:4]
PKG = 'com.teydralab.autark.android.preview'
RATE = 16000
LEVEL = 60 if JOB == 'B1' else 12
# What the app is expected to do, in seconds; E1 and E2 plan and judge by these alone (second_test.py reads them here too).
HOLD = 600        # Autark's own hold (autark:phone-use) after the screen went off, and anew after each step of the PC (AwakeRule.REACH_MS)
FIRST = 1800      # so long nobody has to be at the phone before it naps (WakeNap.SOMEBODY_MS); the look comes when that is over
PASSING = 600     # and so long nothing has to be heard or to move it (WakeNap.PASSING_MS)
AFTER_HOLD = 300  # a nap that the hold keeps back begins at the first look after it: the still phone looks only this often (WakeLook.SAFE_MS)
TRIAL = 600       # from the beginning of a nap until a phone that never slept in it gives it up (WakeRhythm.TRIAL_MS)
os.makedirs(OUT, exist_ok=True)
T0 = time.time()
RESULT = {'job': JOB, 'noise': LEVEL}


def sh(command, timeout=60):
    try:
        return subprocess.run(['adb', 'shell', command], capture_output=True, text=True, errors='replace', timeout=timeout).stdout.replace('\r', '')
    except subprocess.TimeoutExpired:
        return ''


def emu(*args):
    return subprocess.run(['adb', 'emu', *args], capture_output=True, text=True, timeout=30).stdout.replace('\r', '').strip()


def note(line):
    text = f'{time.strftime("%H:%M:%S", time.gmtime())} {time.time() - T0:7.1f} {line}'
    print(text, flush=True)
    with open(OUT + '/drive.txt', 'a') as file:
        file.write(text + '\n')


def keep(**what):
    RESULT.update(what)
    json.dump(RESULT, open(OUT + '/result.json', 'w'), indent=1, default=str)


# ---------------------------------------------------------------- the two clocks: everything below is in the phone's time
def offset():
    best = None
    for _ in range(8):
        a = time.time(); there = sh('date +%s.%N').strip(); b = time.time()
        if re.fullmatch(r'\d+\.\d+', there) and (best is None or b - a < best[0]):
            best = (b - a, float(there) - (a + b) / 2)
    return best


TRIP, OFF = offset()


def now():
    return time.time() + OFF


# ---------------------------------------------------------------- the phone's log
LOG = []


def follow_log():
    since = '1'
    while True:
        run = subprocess.Popen(['adb', 'logcat', '-v', 'epoch', '-T', since, 'autark:V', 'PowerManagerService:I', 'AndroidRuntime:E', '*:S'], stdout=subprocess.PIPE, text=True, errors='replace')
        for line in run.stdout:
            hit = re.match(r'\s*(\d+\.\d+)\s+\d+\s+\d+\s+\w\s+(.*?)\s*: (.*)$', line)
            if hit:
                LOG.append((float(hit[1]), hit[2], hit[3].strip()))
                with open(OUT + '/app.log', 'a') as file:
                    file.write(f'{hit[1]} {hit[2]}: {hit[3].strip()}\n')
        since = f'{LOG[-1][0] + 0.001:.3f}' if LOG else '1'
        time.sleep(1)


def logged(pattern, since, until=1e12):
    return [(at, text) for at, tag, text in list(LOG) if since <= at <= until and re.search(pattern, text)]


def wait(pattern, since, seconds):
    end = time.time() + seconds
    while True:
        hits = logged(pattern, since)
        if hits:
            return hits[0]
        if time.time() > end:
            return None
        time.sleep(0.05)


def ours(since, until=1e12):
    return [f'{at:.3f} {text}' for at, tag, text in list(LOG) if since <= at <= until and (tag == 'autark' or 'ake' in text or 'leep' in text)]


# ---------------------------------------------------------------- Android's own list of recordings
EVENTS, LOCK = {}, threading.Lock()
ZONE = sh('date +%z').strip() or '+0000'
YEAR = sh('date +%Y').strip()
SHIFT = (1 if ZONE[0] == '+' else -1) * (int(ZONE[1:3]) * 3600 + int(ZONE[3:5]) * 60)


def poll():
    text = sh('dumpsys audio')
    with LOCK:
        for hit in re.finditer(r'(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)[:.](\d{3}) rec (\w+) (.*)', text):
            if PKG not in hit[8]:
                continue
            at = calendar.timegm(time.strptime(f'{YEAR}-{hit[1]}-{hit[2]} {hit[3]}:{hit[4]}:{hit[5]}', '%Y-%m-%d %H:%M:%S')) - SHIFT + int(hit[6]) / 1000
            riid = re.search(r'riid:(-?\d+)', hit[8])
            EVENTS[(at, hit[7], riid and riid[1])] = hit[0]
    return text


def poller():
    while True:
        time.sleep(15)
        poll()


def recordings(since=0):
    """[start, stop or None] of every recording of the app, in the phone's time."""
    with LOCK:
        rows = sorted(EVENTS)
    out, live = [], {}
    for at, kind, riid in rows:
        if kind in ('start', 'update') and riid not in live:  # an update without a start is one, too
            live[riid] = len(out); out.append([at, None])
        elif kind in ('stop', 'release') and riid in live:
            out[live.pop(riid)][1] = at
    return [row for row in out if row[1] is None or row[1] >= since]


def nap(since, seconds, looks=2):
    """When the listener's microphone closed for a nap after `since`: `looks` short recordings with pauses follow it."""
    end = time.time() + seconds
    while time.time() < end:
        poll()
        rows = recordings(since)
        for i in range(len(rows) - looks):
            following = rows[i + 1:i + 1 + looks]
            if all(r[1] for r in rows[i:i + 1 + looks]) and all(r[1] - r[0] < 3.5 for r in following) \
                    and all(3 < b[0] - a[1] < 9 for a, b in zip(rows[i:], following)) and not logged('nap over', rows[i][1]):
                return rows[i][1]
        time.sleep(3)
    return None


def reopened(since, seconds=20):
    """The first recording that begins after `since`."""
    end = time.time() + seconds
    while time.time() < end:
        poll()
        for start, stop in recordings(since):
            if start >= since:
                return start
        time.sleep(0.5)
    return None


def next_look():
    """The start of a look at least 3 s ahead, and the period, from the last looks."""
    poll()
    starts = [r[0] for r in recordings(now() - 45) if (r[1] or now()) - r[0] < 8]  # not the long one before the nap
    steps = np.diff(starts)
    period = float(np.median(steps)) if len(steps) else 5.0
    at = starts[-1]
    while at < now() + 3:
        at += period
    return at, period


# ---------------------------------------------------------------- the room: steady noise, one voice, and an ear that says when it really sounded
def endless(level):
    path = '/tmp/noise.raw'
    # The whole 1.51 s fixture is a surge, not room tone: on every loop it keeps
    # SoundGate.stirs() true again (six starting phases, 36 s). At the same level
    # this steady middle has no stir after 1.1 s. Use the same bed for every job.
    room = fixture('hiss')[9600:16000]
    assert len(room) == 6400
    part = (room * (level / np.sqrt(np.mean(room ** 2)))).astype('<i2').tobytes()
    with open(path, 'wb') as out:
        for _ in range(1 + RATE * 3600 // len(room)):
            out.write(part)
    subprocess.Popen(['pacat', '--raw', '--device=room', f'--rate={RATE}', '--channels=1', '--format=s16le', path])


HEARD = []  # (phone time, rms) of each 20 ms in the room


def ear():
    run = subprocess.Popen(['parec', '--raw', '--device=room.monitor', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=20'], stdout=subprocess.PIPE)
    while True:
        block = run.stdout.read(640)
        if len(block) < 640:
            return
        HEARD.append((now(), float(np.sqrt(np.mean(np.frombuffer(block, '<i2').astype(float) ** 2)))))


# Fixed, public test recordings. No voice model or random synthesis in this run.
from scipy.io import wavfile
FIXTURES = ('kerstin-1', 'libritts-room-2', 'vctk-room-7', 'libritts-1', 'vctk-3')


def fixture(name):
    rate, sound = wavfile.read('apps/android/test/phoneuse/hotword/' + name + '.wav')
    assert rate == RATE and sound.ndim == 1
    return sound.astype(float) / 32768


def clip(name, sound):
    path = f'/tmp/{name}.raw'
    np.clip(sound, -32768, 32767).astype('<i2').tofile(path)
    return path


def words(take):
    sound = fixture(FIXTURES[take])
    note(f'voice {take} is the fixed recording {FIXTURES[take]}')
    voiced = np.flatnonzero(np.abs(sound) > 0.02)
    sound = sound[voiced[0]:voiced[-1] + 1]
    level = np.sqrt(np.mean(sound[np.abs(sound) > 0.02] ** 2))
    return clip(f'hey{take}', sound * (2600 / level)), len(sound) / RATE  # about -22 dBFS: a phone one metre away


LEADS = [0.1]


def play(path, at=None):
    """Plays it, at the phone's time `at` if given; returns when the room really heard it begin and end."""
    if at is not None:
        time.sleep(max(0, at - OFF - float(np.median(LEADS)) - time.time()))
    began = now()
    subprocess.run(['paplay', '--raw', '--device=room', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=60', path])
    time.sleep(0.15)
    loud = [t for t, rms in HEARD[-1500:] if t >= began and rms > 300]
    if not loud:
        note('the room heard nothing of ' + path)
        return began, now()
    LEADS.append(loud[0] - 0.02 - began)
    return loud[0] - 0.02, loud[-1]


# ---------------------------------------------------------------- the phone's states
def put(name, body):
    open('/tmp/' + name, 'w').write("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n" + body + '\n</map>\n')
    subprocess.run(['adb', 'push', '/tmp/' + name, '/data/local/tmp/' + name], capture_output=True)
    sh(f'cat /data/local/tmp/{name} | run-as {PKG} sh -c "mkdir -p shared_prefs; cat > shared_prefs/{name}"')


def hours():
    hit = re.search(r'name="wake_hours">([^<]*)', sh(f'run-as {PKG} cat shared_prefs/todo_button.xml'))
    return hit and hit[1]


REST = [None]  # the row's stored choice; None: never touched, the usual 15 minutes


def paired(seed=os.urandom(32), pub=os.urandom(32)):
    """What Companies.record stores of a paired company whose PC is never reached (nothing listens there): only a paired phone listens while it is locked."""
    def b64(raw):
        return base64.urlsafe_b64encode(raw).decode().rstrip('=')
    pc = dict(fingerprint=hashlib.sha256(pub).hexdigest(), publicKey=b64(pub), name='PC', deviceId='dev_pc')
    row = dict(id='c1', name='', avatar=None, port=47920, relay='wss://127.0.0.1:9/autark', seed=b64(seed), deviceId='dev_test', pcs=[pc])
    text = json.dumps([row]).replace('&', '&amp;').replace('<', '&lt;').replace('"', '&quot;')
    return f'<string name="list">{text}</string>\n<string name="current">c1</string>\n<string name="next">2</string>'


def fresh():
    """A new process whose hours are all rare ones, listening on the locked phone; returns when it was locked."""
    sh(f'am force-stop {PKG}'); sh('settings put secure enabled_accessibility_services null'); time.sleep(2)
    put('todo_button.xml', '<boolean name="hotword" value="true" />\n<string name="lock_screen">send</string>' + (f'\n<int name="hotword_rest" value="{REST[0]}" />' if REST[0] is not None else ''))
    put('phone-use-disclosure.xml', '<int name="disclosureAgreed" value="2" />')
    if JOB[:2] == 'R3' and len(JOB) == 3:
        put('companies.xml', paired())
    began = now()
    sh('input keyevent 224'); sh('wm dismiss-keyguard'); time.sleep(1)
    note('start: ' + sh(f'am start -W -n {PKG}/com.teydralab.autark.android.MainActivity').replace('\n', ' '))
    time.sleep(8)
    sh(f'settings put secure enabled_accessibility_services {PKG}/com.teydralab.autark.android.phoneuse.UseService'); sh('settings put secure accessibility_enabled 1')
    up = wait('Hey Autark: listening', began, 60)
    note(f'listens: {up}')
    sh('input keyevent 3'); time.sleep(2)
    if not up:
        shot('deaf'); note('\n'.join(ours(began)))
        note(sh('dumpsys accessibility | grep -iE "bound|crash|enabled serv" | head -8')); note(str(hours()))
    return lock()


def lock():
    sh('input keyevent 223'); time.sleep(2.5)
    slept = logged('Going to sleep|Sleeping', now() - 6)
    at = slept[-1][0] if slept else now() - 2.5
    note(f'locked at {at:.3f}: ' + ' '.join(re.findall(r'mWakefulness=\w+', sh('dumpsys power'))) + ' keyguard ' + str(re.findall(r'(?:mShowing|showing)=(\w+)', sh('dumpsys window policy'))[:1]))
    return at


def shot(name):
    with open(f'{OUT}/{name}.png', 'wb') as file:
        file.write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True, timeout=60).stdout)


def state(name):
    """What decides about a nap (WakeDoze.alone, WakeRhythm) and what keeps the phone awake, as Android tells it."""
    note(f'{name}: battery ' + ' '.join(sh('dumpsys battery | grep -E "powered|status|level"').split()))
    note(f'{name}: exempt ' + ' '.join(sh('dumpsys deviceidle whitelist | grep autark').split()) + '; alarms ' + ' | '.join(' '.join(l.split())[:150] for l in sh('dumpsys alarm | grep -E "HEY_AUTARK"').splitlines()[:8]))
    locks = sh('dumpsys power'); at = locks.find('Wake Locks: size')
    note(f'{name}: ' + ' | '.join(' '.join(l.split())[:110] for l in locks[at:at + 2500].split('\n\n')[0].splitlines()[:10]))
    prefs = sh(f'run-as {PKG} cat shared_prefs/todo_button.xml')
    note(f'{name}: gave up ' + str(re.findall(r'name="wake_nap_poor" value="(\d+)"', prefs)) + ' hours ' + str(sorted(set((hours() or '').split(',')))) + ' phone clock ' + sh('date').strip())


def rested(name, since, seconds=450):
    """Waits for the nap and says how long the phone lay still before it."""
    begin = nap(since, seconds)
    if begin is None:
        note(f'{name}: NO NAP within {seconds} s'); note('\n'.join(ours(since)[-30:])); state(name)
        note('recordings ' + str(recordings(since)[-6:])); note('\n'.join(monitor())); keep(**{name: 'no nap'})
        return None
    opened = next((a for a, b in recordings(since) if b == begin), None)  # a listener opened anew waits as long as a first one
    note(f'{name}: nap began {begin:.3f}, {begin - since:.1f} s after the phone lay still ({since:.3f}), its microphone had been open {opened and round(begin - opened, 1)} s')
    BEGAN.append(dict(name=name, still=round(begin - since, 1), open=opened and round(begin - opened, 1))); keep(began=BEGAN)
    return begin


def measure(name, begin, until):
    """The looks of a nap: how long each held the microphone open, and from one to the next."""
    poll()
    rows = [r for r in recordings(begin + 0.5) if r[0] > begin and r[1] and r[1] <= until]
    opened, steps = [b - a for a, b in rows], list(np.diff([r[0] for r in rows]))
    facts = dict(looks=len(rows), seconds=round(until - begin, 1), open_median=round(float(np.median(opened)), 3), open_min=round(min(opened), 3), open_max=round(max(opened), 3),
                 period_median=round(float(np.median(steps)), 3), period_min=round(min(steps), 3), period_max=round(max(steps), 3), open_share=round(sum(opened) / (until - begin), 3)) if len(rows) > 1 else dict(looks=len(rows))
    note(f'{name}: ' + json.dumps(facts)); keep(**{name: facts})
    return rows


BEGAN = []
SAMPLER = '''while :; do
echo "S $(date +%s.%N)"
dumpsys power | grep -E "_WAKE_LOCK +'(autark:|AudioIn)" | cut -c1-90
echo "M $(date +%s.%N)"
dumpsys audio | sed -n '/RecordActivityMonitor/,/vents log/p' | grep -E "active|source client"
echo "E $(date +%s.%N)"
sleep 0.4
done
'''


def sampled(name, rows):
    """What Android lists as held and recording, inside the looks and between them."""
    parts, current = [], None
    for line in open(OUT + '/samples.txt', errors='replace'):
        line = line.strip()
        if line[:2] == 'S ':
            current = dict(s=float(line[2:]), locks=[], recs=[])
        elif current and line[:2] == 'M ':
            current['m'] = float(line[2:])
        elif current and line[:2] == 'E ':
            current['e'] = float(line[2:]); parts.append(current); current = None
        elif current:
            (current['recs'] if 'm' in current else current['locks']).append(line)
    count = dict(between=0, inside=0, edge=0, between_locks={}, inside_locks={}, between_recording=0, inside_recording=0)
    for p in parts:
        for a, b, what in ((p['s'], p['m'], 'locks'), (p['m'], p['e'], 'recs')):
            if not rows or a < rows[0][0] or b > rows[-1][1]:
                continue
            where = 'inside' if any(r[0] + 0.1 < a and b < r[1] - 0.1 for r in rows) else 'between' if all(b < r[0] - 0.1 or a > r[1] + 0.15 for r in rows) else 'edge'
            if what == 'locks':
                count[where] += 1
                if where != 'edge':
                    for held in {re.search(r"'([^']+)'", l)[1] for l in p['locks'] if re.search(r"'([^']+)'", l)}:
                        count[where + '_locks'][held] = count[where + '_locks'].get(held, 0) + 1
            elif where != 'edge' and any('active? true' in l or 'active?true' in l for l in p['recs']):
                count[where + '_recording'] += 1
    note(f'{name}: samples ' + json.dumps(count)); keep(**{name + '_samples': count})


# ---------------------------------------------------------------- the way from the room to the phone's microphone (bridge.py)
MODES = ['real', 'gate', 'always']


def feed(mode):
    open('/tmp/bridge-mode', 'w').write(mode); note('FEED ' + mode); keep(feed=mode)


def D():
    """Seconds from the room to the phone's microphone: the real-time ring is always full, 32767 bytes of it."""
    return 1.02 if RESULT.get('feed') == 'real' else 0.0


def rig():
    """Records the phone's microphone with a tool of its own, without the app: does the room come in, and clean?"""
    from scipy.io import wavfile
    path, long = words(0)
    for mode in list(MODES):
        feed(mode); time.sleep(3)
        if os.path.exists('/tmp/rig.wav'):
            os.remove('/tmp/rig.wav')
        log = open(OUT + '/rig-scrcpy.txt', 'a')
        tool = subprocess.Popen(['/tmp/scrcpy/scrcpy', '--no-video', '--no-window', '--no-control', '--no-playback', '--audio-source=mic', '--audio-codec=raw', '--time-limit=9', '--record=/tmp/rig.wav'], stdout=log, stderr=log)
        time.sleep(5); began, ended = play(path)
        try:
            tool.wait(20)
        except subprocess.TimeoutExpired:
            tool.kill()
        starts = [calendar.timegm(time.strptime(f'{YEAR}-{h[1]}-{h[2]} {h[3]}', '%Y-%m-%d %H:%M:%S')) - SHIFT + int(h[4]) / 1000
                  for h in re.finditer(r'(\d\d)-(\d\d) (\d\d:\d\d:\d\d)[:.](\d{3}) rec start .*com\.android\.shell', sh('dumpsys audio'))]
        try:
            rate, sound = wavfile.read('/tmp/rig.wav')
        except Exception as wrong:
            note(f'rig {mode}: no recording, {wrong!r}'); continue
        sound = sound.astype(float).reshape(len(sound), -1)[:, 0]; step = rate // 20
        levels = np.sqrt(np.mean(sound[:len(sound) // step * step].reshape(-1, step) ** 2, axis=1))
        if not len(levels):
            note(f'rig {mode}: an empty recording'); continue
        loud = np.flatnonzero(levels > 600)
        lag = round(starts[-1] + loud[0] / 20 - began, 2) if starts and len(loud) else None
        good = 4 < len(loud) < 40 and np.median(levels) < 200
        note(f'rig {mode}: {len(sound) / rate:.1f} s at {rate}, median level {np.median(levels):.1f}, silent {np.mean(levels < 0.5):.2f}, loudest {levels.max():.0f}, '
             f'{len(loud) / 20:.2f} s loud of {ended - began:.2f} s said, {lag} s later: {"GOOD" if good else "bad"}')
        keep(**{'rig_' + mode: dict(median=round(float(np.median(levels)), 1), loudest=round(float(levels.max())), lag=lag, good=bool(good))})
        if good:
            break
    else:
        feed('real')
    while MODES and MODES[0] != RESULT['feed']:
        MODES.pop(0)


def said(name, path, seconds=4.0, at=None):
    """Says the words and waits for the app's own line; returns (began, ended, line or None)."""
    began, ended = play(path, at)
    line = wait('the words were heard', began + D(), D() + seconds)
    note(f'{name}: said {began:.3f}-{ended:.3f}, ' + (f'HEARD {line[0] - ended - D():+.2f} s after the end: {line[1]}' if line else 'not heard'))
    return began, ended, line


def deaf():
    """No voice was heard even by a phone that listens all the time: the rig is deaf, not the nap."""
    note('RIG DEAF ' + os.environ.get('RIG', ''))
    note(subprocess.run(['tail', '-n', '40', OUT + '/bridge.txt'], capture_output=True, text=True).stdout)
    for kind in ('source-outputs', 'clients'):
        note(kind + ': ' + subprocess.run(['pactl', 'list', 'short', kind], capture_output=True, text=True).stdout.strip())
    note('\n'.join(ours(0)[-20:])); note('\n'.join(monitor()))
    os._exit(3)


def control(takes):
    """The same voices to a phone that listens all the time: what is missed here is the net's, not the nap's."""
    takes = list(takes)
    time.sleep(45)  # the emulator's microphone, closed and opened within half a second at the lock, gives 30 s of silence; the app opens it anew
    while True:
        out = {}
        for take in takes:
            path, long = words(take)
            began, _, line = said(f'control, voice {take} ({long:.2f} s), full listening', path)
            out[take] = bool(line)
            if line:  # a take runs now; when it is over the listener opens the microphone anew
                again = wait('Hey Autark: listening', line[0] + 1, 60)
                note(f'      listens again {again and round(again[0] - line[0], 1)} s after it heard the words'); time.sleep(8)
            else:
                time.sleep(6)
            for text in ours(began - 0.3):
                note('      ' + text[:230])
            if len(out) == 3 and not any(out.values()):
                break
        keep(control=out)
        if any(out.values()):
            break
        MODES.pop(0)
        if not MODES:
            deaf()
        note('no voice was heard, another way in'); feed(MODES[0]); time.sleep(3)
    if RESULT['feed'] == 'always':
        note('only a stream that queues is heard, and that says nothing about a nap'); deaf()
    SURE.extend(take for take in out if out[take])


SURE = []  # the voices a phone that listens all the time does hear


def renewed():
    """The words were called in this hour, so this process does not nap in it (WakeHabit.CALLED): a new one, in which nobody called."""
    note('a new process, nobody called in it'); return fresh()


# ---------------------------------------------------------------- the jobs
def quiet_night():
    control([0, 1, 2, 3, 4])
    still = renewed()
    begin = rested('first nap', still)
    if not begin:
        return
    with open(OUT + '/samples.txt', 'w') as file:
        sampler = subprocess.Popen(['adb', 'shell', 'sh /data/local/tmp/s.sh'], stdout=file)
        for at in (40, 200, 330, 560):  # the PC was never there: does anything hold the phone awake or ring for it?
            while now() < begin + at:
                time.sleep(1)
            state(f'nap, minute {at / 60:.1f}, the PC out of reach')
        over = wait('nap over', begin, 11 * 60)
        sampler.terminate(); sh('pkill -f s.sh')
    note(f'10 minutes: {over}, {over and over[0] - begin:.1f} s after it began')
    keep(still_seconds=round(begin - still, 1), gave_up=over, gave_up_after=over and round(over[0] - begin, 1))
    rows = measure('quiet', begin, over[0] if over else now())
    sampled('quiet', rows)
    back = reopened(over[0] - 0.5) if over else None
    note(f'full listening again at {back}'); time.sleep(20); poll()
    last = recordings(now() - 15)
    note(f'20 s later the recordings are {last}')
    state('after it gave up')
    # it said "no more": 6 more minutes of stillness begin none
    since = now(); more = nap(since, 380); poll()
    note(f'another nap within 380 s of stillness: {more}; its recordings {recordings(now() - 5)}'); keep(naps_again=more)
    heard = []
    for take in (SURE or [2, 4])[:3]:
        line = said(f'after it gave up, voice {take}', words(take)[0])[2]; heard.append(bool(line))
        if line:
            wait('Hey Autark: listening', line[0] + 1, 60)
        time.sleep(8)
    keep(heard_after=heard); note('\n'.join(ours(since)[-30:]))


def noise_and_clicks(still):
    begin = rested('nap in noise', still)
    if not begin:
        return
    while now() < begin + 130 and not logged('nap over', begin):
        time.sleep(1)
    measure('noise', begin, now()); note('nap over lines so far: ' + str(logged('nap over', begin)))
    rng = np.random.default_rng(5)
    click = clip('click', rng.normal(0, 6000, int(0.03 * RATE)))
    clicks = []
    for i in range(6):
        if logged('nap over', begin):
            note('the nap is over: ' + str(logged('nap over', begin))); break
        at, period = next_look()
        t = [0.35, 0.5, 0.65, 0.8, 0.5, 0.65][i]
        a, b = play(click, at + t - D()); a += D()
        time.sleep(12); poll()
        look = next((r for r in recordings(a - 8) if r[0] <= a and (r[1] is None or r[1] >= a)), None)
        clicks.append(dict(into_look=look and round(a - look[0], 2), look_open=look and look[1] and round(look[1] - look[0], 2), ended=logged('nap over', a)))
        note(f'click {i}: {clicks[-1]}')
    keep(clicks=clicks)
    if not logged('nap over', begin):
        # Android's deepest idle, forced: do the looks go on?
        note('deviceidle: ' + sh('dumpsys deviceidle force-idle deep').strip()); idle = now()
        time.sleep(75); note('deviceidle is ' + sh('dumpsys deviceidle get deep').strip()); measure('deep idle', idle, now()); sh('dumpsys deviceidle unforce')
    # plugged in
    at = now(); sh('dumpsys battery set ac 1'); sh('dumpsys battery set status 2')
    over = wait('nap over', at, 20); back = reopened(at)
    note(f'plugged in at {at:.3f}: {over}; a recording open {back and round(1000 * (back - at))} ms later')
    none = nap(at, 400)
    rows = recordings(now() - 5)
    note(f'400 s on the charger: nap {none}, recordings now {rows}, nap lines {logged("nap over", at + 20)}')
    keep(plugged=dict(over=over, open_ms=back and round(1000 * (back - at)), nap_within_400_s=none, recording=rows))
    at = now(); sh('dumpsys battery unplug'); sh('dumpsys battery set status 3')
    begin = rested('nap after the charger', at, 400)
    keep(after_charger=begin and round(begin - at, 1))
    if begin:
        taken(begin)


def monitor():
    """Android's own list of who records just now, and who of them gets only silence."""
    text = sh('dumpsys audio'); at = text.find('RecordActivityMonitor')
    return [line.strip()[:220] for line in text[at:at + 9000].split('vents log')[0].splitlines()[1:16] if line.strip()]


def deaf_or_not(name, since):
    """What the app says it does and what Android says is open: 'listening' without a recording would be the fault."""
    poll()
    says = [t for _, t in logged(r'Hey Autark: (listening|another app|the microphone|nap over)', since)]
    live = [r for r in recordings(now() - 1) if r[1] is None]
    note(f'{name}: the app says {says[-3:]}; its own recordings open now {live}')
    for line in monitor():
        note('      ' + line)
    return dict(says=says, open_now=bool(live))


def taken(begin):
    """Something else takes the microphone of a phone that naps, then the screen comes on; and the same with a microphone nobody can open."""
    out = {}
    while now() < begin + 17:
        time.sleep(0.2)
    at = now()
    log = open(OUT + '/scrcpy.txt', 'w')
    other = subprocess.Popen(['/tmp/scrcpy/scrcpy', '--no-video', '--no-window', '--no-control', '--no-playback', '--audio-source=mic-voice-communication', '--record=/tmp/other.mkv'], stdout=log, stderr=log)
    time.sleep(25)
    note(f'another app records since about {at:.3f}, still running: {other.poll() is None}')
    out['other_app_dark'] = deaf_or_not('other app, dark', at)
    lit = now(); sh('input keyevent 224'); time.sleep(6)
    out['other_app_lit'] = deaf_or_not('other app, screen on', at)
    note('\n'.join(ours(at)))
    other.terminate(); time.sleep(8)
    out['after_other_app'] = deaf_or_not('the other app is gone', lit)
    out['words_after_other_app'] = bool(said('after the other app', words((SURE or [2])[0])[0])[2])
    keep(taken=out)
    begin = rested('nap before a refused microphone', renewed())
    if not begin:
        return
    while now() < begin + 17:
        time.sleep(0.2)
    at = now(); sh(f'appops set {PKG} RECORD_AUDIO deny'); note('refused: ' + sh(f'appops get {PKG} RECORD_AUDIO').strip().replace('\n', ' '))
    time.sleep(12)
    out['refused_dark'] = deaf_or_not('refused, dark', at)
    lit = now(); sh('input keyevent 224'); time.sleep(6)
    out['refused_lit'] = deaf_or_not('refused, screen on', at)
    sh(f'appops set {PKG} RECORD_AUDIO allow'); back = now()
    first = reopened(back, 100)
    note(f'allowed again at {back:.3f}, a recording open {first and round(first - back, 1)} s later'); time.sleep(3)
    out['after_refused'] = deaf_or_not('allowed again', lit)
    out['words_after_refused'] = bool(said('after the refusal', words((SURE or [2])[0])[0])[2])
    out['open_after_s'] = first and round(first - back, 1)
    note('\n'.join(ours(at)))
    keep(taken=out)


def somebody(still):
    out = []
    keep(ends=out)
    lying = re.search(r'acceleration = (\S+)', emu('sensor', 'get', 'acceleration'))
    note(f'acceleration {lying and lying[1]}; ' + sh('dumpsys sensorservice | grep -iE "tilt|significant|light|accelero" | head -12'))
    for name in ('screen', 'power', 'tilt', 'tilt'):
        begin = rested(f'nap before {name}', still)
        if not begin:
            return
        while now() < begin + 17:
            time.sleep(0.2)
        look, period = next_look()
        time.sleep(max(0, look + 2.5 - now()))  # between two looks: nothing records
        at = now()
        if name == 'tilt':
            note('tilt: ' + emu('sensor', 'set', 'acceleration', '3:9:2' if sum(o['name'] == 'tilt' for o in out) == 0 else '-3:8:-4'))
        else:
            sh('input keyevent ' + ('224' if name == 'screen' else '26'))
            woke = wait('Waking up', at - 0.2, 5)
            note(f'{name}: {woke}')
            at = woke[0] if woke else at
        over = wait('nap over', at - 0.2, 15); back = reopened(at - 0.05)
        out.append(dict(name=name, over=over and [round(1000 * (over[0] - at)), over[1]], open_ms=back and round(1000 * (back - at))))
        note(f'{name}: {out[-1]}'); keep(ends=out)
        time.sleep(4); poll()
        note(f'{name}: recordings after it {recordings(now() - 4)}')
        still = now() if name == 'tilt' else lock()


def offsets(still, wanted, first):
    control(range(first, first + 5))
    out = []
    since = renewed()
    for i, shift in enumerate(wanted):
        take = first + i
        path, long = words(take)
        begin = rested(f'nap {i}', since)
        if not begin:
            break
        while now() < begin + 17:
            time.sleep(0.2)
        look, period = next_look()
        began, ended, line = said(f'offset {shift}, voice {take} ({long:.2f} s), look expected at {look:.3f}', path, 2.4, look + shift - D())
        over = logged('nap over', began); reached = began + D()
        row = dict(wanted=shift, take=take, heard_first=bool(line), over=over and [round(over[0][0] - reached, 2), over[0][1]])
        if not line:
            again = said('  said again 3 s later', path, 4, ended + 3)
            row['heard_second'] = bool(again[2])
            over = logged('nap over', began)
            row.update(over=over and [round(over[0][0] - reached, 2), over[0][1]])
        poll()
        close = min((r[0] for r in recordings(began - 12)), key=lambda s: abs(s + shift - reached), default=None)
        row.update(length=round(long, 2), real_offset=close and round(reached - close, 2), looks=[[round(r[0] - reached, 2), r[1] and round(r[1] - reached, 2)] for r in recordings(began - 7)])
        out.append(row); keep(offsets=out)
        note('  ' + json.dumps(row))
        for text in ours(began - 0.5):
            note('      ' + text[:230])
        since = renewed() if line or row.get('heard_second') else now()
        time.sleep(3)
    note('hours still rare: ' + str(set((hours() or '').split(','))))


# ---------------------------------------------------------------- 30309f8998: a microphone lost in a nap, and words kept without the PC
def held(name, path, since, until, what='autark:hotword'):
    """From Android's own list, about twice a second: the stretches in which the app held `what`."""
    rows, current = [], None
    for line in open(path, errors='replace'):
        line = line.strip()
        if line[:2] == 'S ':
            current = [float(line[2:]), False]
        elif current and line[:2] == 'M ':
            rows.append(current); current = None
        elif current and what in line:
            current[1] = True
    rows = [r for r in rows if since <= r[0] <= until]
    runs = []
    for at, has in rows:
        if runs and runs[-1][0] == has:
            runs[-1][2] = at
        else:
            runs.append([has, at, at])
    facts = dict(samples=len(rows), with_it=sum(r[1] for r in rows), longest_gap=round(max([b[0] - a[0] for a, b in zip(rows, rows[1:])] or [0]), 2),
                 runs=[[('held' if r[0] else 'not held'), round(r[1] - since, 1), round(r[2] - since, 1)] for r in runs][:20])
    note(f'{name}: {what} ' + json.dumps(facts))
    return facts


def slept():
    """How often the emulator's processor really slept so far (success, fail), and its uptime."""
    return ' '.join(sh('cat /sys/power/suspend_stats/success /sys/power/suspend_stats/fail; cat /proc/uptime').split())


def lost_microphone():
    """No PC all the time. The microphone cannot be had (the throwaway flag in Mic.open) for two, then for three openings in a row."""
    control([0, 1, 2])
    out = []
    keep(lost=out)
    for count in (2, 3):
        begin = rested(f'nap before {count} losses', renewed())
        if not begin:
            return
        path = f'{OUT}/samples{count}.txt'
        row = dict(losses=count, slept_before=slept())
        with open(path, 'w') as file:
            sampler = subprocess.Popen(['adb', 'shell', 'sh /data/local/tmp/s.sh'], stdout=file)
            while now() < begin + 32:
                time.sleep(0.2)
            look, period = next_look()
            time.sleep(max(0, look + 2.5 - now()))
            at = now()
            sh(f'run-as {PKG} touch files/nomic')
            note('no microphone from now on: ' + sh(f'run-as {PKG} ls files/nomic').strip())
            line, end = r'the microphone .*(again in|opened anew, if)', time.time() + 150
            while len(logged(line, at)) < count and time.time() < end:
                time.sleep(0.1)
            losses = logged(line, at)
            row['lines'] = [[round(a - at, 2), t] for a, t in losses]
            note(f'losses {row["lines"]}')
            if len(losses) < count:
                note('too few losses'); note('\n'.join(ours(at)))
            first, last = (losses[0][0], losses[-1][0]) if losses else (at, now())
            while now() < last + (8 if count == 2 else 45):
                time.sleep(0.2)
            state(f'after loss {len(losses)}')
            sh(f'run-as {PKG} rm files/nomic')
            note('the microphone can be had again: ' + ' '.join(sh(f'run-as {PKG} ls files').split()))
            back = reopened(last + 0.5, 90 if count == 2 else 340)
            listens = wait('Hey Autark: listening', last, 10)
            time.sleep(6); poll()
            sampler.terminate(); sh('pkill -f s.sh')
        row.update(open_after_first_loss=back and round(back - first, 2), open_after_last_loss=back and round(back - last, 2),
                   says=listens and [round(listens[0] - first, 2), listens[1]], slept_after=slept())
        row['nap'] = held('in the nap before it', path, begin + 3, at)
        row['pauses'] = held('from the first loss to the open microphone', path, first + 0.3, back or now())
        out.append(row); keep(lost=out)
        note(json.dumps(row)); note('\n'.join(ours(at)))
        row['heard_after'] = bool(said('after the microphone came back', words((SURE or [2])[0])[0])[2])
        keep(lost=out)


CALLS, LINKS = [], []


def pc():
    """Stands for the PC from now on (TestLink): takes a recording, says what was spoken, refuses the rest."""
    import socket

    def talk(one):
        one.sendall(b'{}\n'); LINKS.append(one)
        for line in one.makefile('r', encoding='utf-8'):
            ask = json.loads(line)
            method = ask['method']
            CALLS.append((now(), method, json.dumps(ask.get('params'))))
            if method == 'files.upload':
                answer = dict(result=dict(file=dict(id=f'file_{len(CALLS)}')))
            elif method == 'voice.transcribe':
                answer = dict(result=dict(text='Hey Autark, please write down that the milk is empty.'))
            else:
                answer = dict(error='not here')
            one.sendall((json.dumps(dict(id=ask['id'], **answer)) + '\n').encode())

    server = socket.socket()
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(('0.0.0.0', 8123))
    server.listen(5)

    def door():
        while True:
            one, _ = server.accept()
            threading.Thread(target=talk, args=(one,), daemon=True).start()

    threading.Thread(target=door, daemon=True).start()


def sentence(take):
    raise ValueError('not part of this proof')


def files():
    return ' '.join(sh(f"run-as {PKG} find files -name '*.wav' -o -name '*.txt'").split())


def kept_words():
    """A sentence said without the PC, the phone naps, the PC comes back."""
    time.sleep(45)
    out = {}
    keep(kept=out)
    for take in (0, 2, 1, 3, 4):
        path = sentence(take)
        began, ended = play(path)
        line = wait('the words were heard', began, 4)
        note(f'a sentence without the PC, voice {take}: said {began:.3f}-{ended:.3f}, {line}')
        if line:
            break
        time.sleep(8)
    if not line:
        return
    time.sleep(25)
    out['files'] = files()
    note('\n'.join(ours(began - 0.3))); note('kept: ' + out['files'])
    still = renewed()
    note('kept over the new process: ' + files())
    begin = rested('nap before the PC comes back', still)
    if not begin:
        return
    while now() < begin + 17:
        time.sleep(0.2)
    look, period = next_look()
    time.sleep(max(0, look + 2.5 - now()))
    at = now()
    pc(); note(f'the PC is back from now on, {at:.3f}')
    link = wait('TestLink: the PC is there', at, 30)
    over, heard = wait('nap over', at, 30), wait('kept without a connection heard', at, 90)
    since = link[0] if link else at
    open_ = reopened(since - 0.05)
    out.update(server_to_link=link and round(link[0] - at, 2), nap_over=over and [round(over[0] - since, 3), over[1]],
               heard=heard and [round(heard[0] - since, 3), heard[1]], open_after=open_ and round(open_ - since, 3),
               asked=[[round(a - since, 2), m, len(p)] for a, m, p in CALLS][:12])
    keep(kept=out); note(json.dumps(out)); note('\n'.join(ours(at)))
    # does it nap again beside a PC that is there?
    again = rested('nap with the PC there', max(at, heard[0] if heard else 0))
    if again:
        while now() < again + 62:
            time.sleep(0.5)
        measure('with_pc', again, now()); state('nap with the PC there')
    lit, mark = now(), len(CALLS)
    sh('input keyevent 224'); time.sleep(1); sh('wm dismiss-keyguard'); time.sleep(2); sh('input text 1234'); sh('input keyevent 66')
    line = wait("in the bubble's line", lit, 60)
    time.sleep(5); shot('unlocked')
    note('unlocked, keyguard ' + str(re.findall(r'(?:mShowing|showing)=(\w+)', sh('dumpsys window policy'))[:1]))
    out.update(line=line and [round(line[0] - lit, 2), line[1]], left=files(),
               asked_after=[[round(a - lit, 2), m, p[:300]] for a, m, p in CALLS[mark:] if 'milk' in p or m == 'voice.transcribe'][:5])
    keep(kept=out); note(json.dumps(out)); note('\n'.join(ours(lit)))


# ---------------------------------------------------------------- what second.py (E1 to E4) needs of the host
def follow_hal():
    """Every line in which the emulator's own microphone fails (rig.py: such a call does not count)."""
    since = '1'
    while True:
        run = subprocess.Popen(['adb', 'logcat', '-v', 'epoch', '-T', since, '-e', 'pcm_readi'], stdout=subprocess.PIPE, text=True, errors='replace')
        for line in run.stdout:
            hit = second.rules.hal(line)
            if hit:
                second.HAL.append(hit); since = f'{hit[0] + 0.001:.3f}'
                with open(OUT + '/hal.txt', 'a') as file:
                    file.write(line)
        time.sleep(0.5)


def sounded(began, ended):
    return any(rms > 300 for t, rms in HEARD[-1500:] if began - 0.05 <= t <= ended + 0.05)


def lines_at(path):
    try:
        return open(OUT + '/' + path, errors='replace').read().splitlines()
    except FileNotFoundError:
        return []


def quickly(pattern, since, seconds):
    end = time.time() + seconds
    while time.time() < end:
        hits = [(at, text) for at, tag, text in LOG[-40:] if at >= since and re.search(pattern, text)]
        if hits:
            return hits[0]
        time.sleep(0.004)
    return None


def press(key):
    subprocess.Popen(['adb', 'shell', f'input keyevent {key}'])


def sampler(name):
    """Android's list of held locks and recordings, about twice a second, into `name`; returns how to stop it."""
    file = open(OUT + '/' + name, 'w')
    run = subprocess.Popen(['adb', 'shell', 'sh /data/local/tmp/s.sh'], stdout=file)

    def stop():
        run.terminate(); sh('pkill -f s.sh'); file.close()
    return stop


def recorder():
    """Another app that records (scrcpy's helper on the phone); returns how to stop it, and whether it still runs."""
    log = open(OUT + '/scrcpy.txt', 'a')
    run = subprocess.Popen(['/tmp/scrcpy/scrcpy', '--no-video', '--no-window', '--no-control', '--no-playback', '--audio-source=mic-voice-communication', f'--record=/tmp/other{time.time():.0f}.mkv'], stdout=log, stderr=log)
    return run.terminate, lambda: run.poll() is None


def step(what):
    """An agent's step, as the PC would send it (TestLink)."""
    if LINKS:
        LINKS[-1].sendall((json.dumps(dict(step=what)) + '\n').encode())


def hum():
    """A noise of 7 s, long enough to be there in a look whenever it begins."""
    return play(clip('hum', np.random.default_rng(7).normal(0, 2500, 7 * RATE)))


def second_proof():
    second.load(dict(globals(), pause=time.sleep, lines_of=lines_at, clock=lambda: OFF))
    second.END[0] = T0 + OFF + second.LIMIT
    if JOB[0] == 'R':
        rest.load(dict(globals(), pause=time.sleep, lines_of=lines_at, clock=lambda: OFF)); rest.run(JOB)
    else:
        second.run(JOB)
    drift = offset(); note(f'the clocks moved by {1000 * (drift[1] - OFF):+.0f} ms against each other')
    there = sum('pcm_readi' in line for line in subprocess.run(['adb', 'logcat', '-d', '-v', 'epoch', '-e', 'pcm_readi'], capture_output=True, text=True, errors='replace').stdout.splitlines())
    note(f'lines of a failing microphone: {len(second.HAL)} read on the way, {there} still in the phone\'s log')


try:
    note(f'phone {sh("getprop ro.build.fingerprint").strip()}, clock {OFF:+.3f} s (trip {TRIP * 1000:.0f} ms), zone {ZONE}')
    endless(LEVEL)
    for job in (follow_log, follow_hal, poller, ear):
        threading.Thread(target=job, daemon=True).start()
    open('/tmp/s.sh', 'w').write(SAMPLER); subprocess.run(['adb', 'push', '/tmp/s.sh', '/data/local/tmp/s.sh'], capture_output=True)
    sh('dumpsys battery unplug'); sh('dumpsys battery set status 3')
    note('light ' + emu('sensor', 'set', 'light', '0') + ' ' + emu('sensor', 'get', 'light'))
    note('battery ' + ' '.join(sh('dumpsys battery | grep -E "powered|status|level"').split()))
    time.sleep(2)
    if JOB[0] in 'ER':
        MODES.pop(0); feed('gate')  # the one way by which every phone of the first proof heard
    else:
        rig()
    still = fresh()
    time.sleep(6)
    text = poll()
    open(OUT + '/audio.txt', 'w').write(text[text.find('RecordActivityMonitor'):][:12000])
    note(f'rig {os.environ.get("RIG")}, room {np.median([r for _, r in HEARD[-200:]]):.0f} RMS; recordings {recordings()}')
    if JOB in ('B1', 'B2'):
        control([0, 1, 2, 3, 4]); still = renewed()
    {'A': quiet_night, 'B1': lambda: noise_and_clicks(still), 'B2': lambda: somebody(still),
     **{f'R{i}': second_proof for i in range(1, 40)}, 'D1': lost_microphone, 'D2': kept_words, **{f'E{i}': second_proof for i in range(1, 7)},
     'C1': lambda: offsets(still, [0.0, 1.0, 2.0, 3.0, 4.0], 0), 'C2': lambda: offsets(still, [0.5, 1.5, 2.5, 3.5, 4.5], 0)}[JOB]()
finally:
    sh('dumpsys battery reset')
    crash = [t for _, tag, t in LOG if tag == 'AndroidRuntime']
    note('crashes: ' + '\n'.join(crash[:20]) if crash else 'no crash')
    gaps = [round(b[0] - a[0], 2) for a, b in zip(HEARD, HEARD[1:]) if b[0] - a[0] > 0.3]
    note(f'the room\'s ear: {len(HEARD)} blocks, silent ones {sum(r < 1 for _, r in HEARD)}, holes {gaps[:10]}')
    poll(); open(OUT + '/events.txt', 'w').write('\n'.join(f'{k[0]:.3f} {v}' for k, v in sorted(EVENTS.items())))
    note('RESULT ' + json.dumps(RESULT, default=str))
    os._exit(0)
