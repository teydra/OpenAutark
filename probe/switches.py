# THROWAWAY: works the bubble's switches with real taps on a locked and an unlocked emulator and plays computer voices into its microphone.
#   switches.py <old|new> <voices> <out>
# old: the build before the change, only to show what "Without the words" did with ordinary speech. No PC, no person, no real voice.
import glob, json, os, re, subprocess, sys, tempfile, time, wave
import numpy as np
from room import RATE, Room

BUILD, VOICES, OUT = sys.argv[1:4]
PKG = 'com.teydralab.autark.android.preview'
SRC = 'com.teydralab.autark.android'
SERVICE = f'{PKG}/{SRC}.phoneuse.UseService'
UNLOCK = 'Unlock the phone to change this.'
AUDIO_LOCKED = 'Phone audio needs the unlocked phone – recording the microphone only.'
CALLS = ['kerstin-1', 'vctk-3', 'libritts-1', 'kerstin-room-3', 'vctk-room-7', 'libritts-room-2']
OTHERS = ['other-hey', 'other-hey-loud', 'other-hey-you', 'other-hey-wait', 'other-okay', 'other-weather', 'other-de-hey', 'other-de-hey-du', 'other-de-hallo',
          'other-de-hey-was', 'other-de-genau', 'kerstin-other-room-31', 'vctk-other-8', 'vctk-other-room-5']
os.makedirs(OUT, exist_ok=True)
T0 = time.time()
RESULTS = []


def adb(*args, timeout=60, binary=False):
    try:
        done = subprocess.run(['adb', *args], capture_output=True, timeout=timeout).stdout
    except subprocess.TimeoutExpired:
        done = b''
    return done if binary else done.decode('utf-8', 'replace').replace('\r', '')


def sh(command, timeout=60):
    return adb('shell', command, timeout=timeout)


def note(line):
    text = f'{time.time() - T0:7.1f} {line}'
    print(text, flush=True)
    with open(OUT + '/drive.txt', 'a') as file:
        file.write(text + '\n')


def verdict(name, ok, **facts):
    RESULTS.append(dict(name=name, ok=bool(ok), **facts))
    json.dump(RESULTS, open(OUT + '/results.json', 'w'), indent=1, ensure_ascii=False)
    note(f'{"OK" if ok else "NO"}  {name}  ' + json.dumps(facts, ensure_ascii=False)[:900])
    return ok


# ---------------------------------------------------------------- what stands on the screen
def look():
    views, starts = [], []
    raw = sh(f'dumpsys activity service {SERVICE}')
    for line in raw.split('\n'):
        line = line.strip()
        if line.startswith('EVENT '):
            event = json.loads(line[6:])
            if event['kind'] == 'start':
                starts.append(event['data'])
        hit = re.match(r'VIEW (\S+) at=(-?\d+),(-?\d+) size=(\d+)x(\d+).*? desc=(-|".*?") text=(-|".*")$', line)
        if hit:
            views.append(dict(kind=hit[1], at=[int(n) for n in hit.group(2, 3, 4, 5)], desc=None if hit[6] == '-' else hit[6][1:-1], text=None if hit[7] == '-' else hit[7][1:-1]))
    return dict(views=views, starts=starts, raw=raw)


def find(now, name):
    return next((v for v in now['views'] if name in (v['text'], v['desc'])), None)


def texts(now):
    return [v['text'] for v in now['views'] if v['text']]


def row(now, name):
    """The gear strip's row that begins so, as it stands there."""
    return next((v for v in now['views'] if (v['text'] or '').startswith(name + ':')), None)


def tap(view, seconds=6):
    """A tap where the view stands once it no longer moves: run 1 tapped into the panel's own opening and hit nothing."""
    key, last, end = (view['kind'], view['desc'], view['text']), None, time.time() + seconds
    while time.time() < end:
        here = next((v['at'] for v in look()['views'] if (v['kind'], v['desc'], v['text']) == key), None)
        if here and here == last:
            break
        last = here
        time.sleep(0.5)
    if not last:
        note(f'no longer there to tap: {key}')
        return
    x, y, w, h = last
    sh(f'input tap {x + w // 2} {y + h // 2}')


def wait(seconds, test):
    end = time.time() + seconds
    while True:
        now = look()
        good = test(now)
        if good or time.time() > end:
            return now, good
        time.sleep(0.4)


def picture(name):
    open(f'{OUT}/{len(RESULTS):02d}-{name}.png', 'wb').write(adb('exec-out', 'screencap', '-p', binary=True))


def put(name, body):
    open('/tmp/' + name, 'w').write("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n" + body + '\n</map>\n')
    adb('push', '/tmp/' + name, '/data/local/tmp/' + name)
    sh(f'cat /data/local/tmp/{name} | run-as {PKG} sh -c "mkdir -p shared_prefs; cat > shared_prefs/{name}"')


def stored(key):
    text = sh(f'run-as {PKG} cat shared_prefs/todo_button.xml')
    hit = re.search(rf'name="{key}"(?: value="([^"]*)"|>([^<]*)<)', text)
    return (hit[1] or hit[2]) if hit else None


def recorders():
    """The app's open microphones, as Android's audio service lists them."""
    text = sh('dumpsys audio').split('RecordActivityMonitor dump time', 1)[-1].split('Events log', 1)[0]
    return [re.sub(r'\s+', ' ', line.strip())[:260] for line in text.split('\n') if PKG in line]


def ear(open_, seconds=45):
    """Waits until the app's microphone is open and gives sound, or is closed."""
    end = time.time() + seconds
    while time.time() < end:
        now = recorders()
        if open_ and any('silenced:false' in one or 'not silenced' in one or 'silenced' not in one for one in now) or not open_ and not now:
            time.sleep(2.5 if open_ else 0.5)
            return now or ['none']
        time.sleep(0.7)
    return None


def phone():
    policy, trust, power = sh('dumpsys window policy'), sh('dumpsys trust'), sh('dumpsys power | grep mWakefulness=')
    return dict(keyguard=(re.search(r'(?:mIsShowing|showing)=(\w+)', policy) or [0, '?'])[1], locked=(re.search(r'deviceLocked=(\w+)', trust) or [0, '?'])[1], screen=power.strip()[-12:])


def lock():
    sh('input keyevent 223'); time.sleep(3)
    sh('input keyevent 224'); time.sleep(3)
    return phone()


def unlock():
    sh('input keyevent 224'); time.sleep(1); sh('wm dismiss-keyguard'); time.sleep(2)
    sh('input text 1234'); time.sleep(0.5); sh('input keyevent 66'); time.sleep(3)
    return phone()


def fold():
    now = look()
    close = find(now, 'Collapse')
    if close:
        tap(close); time.sleep(1.5)
    return look()


def strip():
    """The panel with the gear's strip open."""
    now = look()
    taps = 0
    while not row(now, 'Hey Autark') and taps < 6:  # how many it took stands in the log: more than two is a tap that did nothing
        at = find(now, 'Bubble settings') or find(now, 'Autark to-do')
        if not at:
            break
        want = 'Hey Autark' if at['desc'] == 'Bubble settings' else None
        tap(at); taps += 1
        now, _ = wait(8, lambda n: row(n, want) if want else find(n, 'Bubble settings'))
    note(f'the strip took {taps} taps')
    return now


def turn(name, want, seconds=6):
    """Taps a row; the row afterwards, whether it says that the phone must be unlocked, and all texts."""
    now = look()
    before = row(now, name)
    if not before:
        return dict(good=False, why='no row', texts=texts(now)[:20])
    tap(before)
    now, good = wait(seconds, lambda n: (row(n, name) or {}).get('text') == want)
    time.sleep(0.6)
    now = look()
    after = (row(now, name) or {}).get('text')
    return dict(good=after == want and UNLOCK not in texts(now), before=before['text'], after=after, unlock_line=UNLOCK in texts(now))


# ---------------------------------------------------------------- what the microphone hears (the emulator's own sound input, else the host's)
proto = glob.glob(os.environ['ANDROID_HOME'] + '/emulator/lib/**/emulator_controller.proto', recursive=True)[0]
stubs = tempfile.mkdtemp()
subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '-I', os.path.dirname(proto), '--python_out', stubs, '--grpc_python_out', stubs, proto], check=True)
sys.path.insert(0, stubs)
import grpc, emulator_controller_pb2 as pb, emulator_controller_pb2_grpc as rpc

CHANNEL = grpc.insecure_channel('localhost:8554')
NOISE = np.random.default_rng(1)


def samples(sound, before, after):
    """The clip with a still room around it, which is never digitally silent."""
    whole = np.concatenate([np.zeros(int((before + 1.7) * RATE)), sound, np.zeros(int(after * RATE))])
    return np.clip(whole + NOISE.normal(0, 12, len(whole)), -32768, 32767).astype('<i2').tobytes()


room = Room(lambda packets: rpc.EmulatorControllerStub(CHANNEL).injectAudio.future(packets),
            lambda sound: pb.AudioPacket(format=pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16), audio=sound), samples, note)


def play(name):
    with wave.open(f'{VOICES}/{name}.wav') as file:
        assert (file.getframerate(), file.getnchannels(), file.getsampwidth()) == (RATE, 1, 2), name
        sound = np.frombuffer(file.readframes(file.getnframes()), '<i2').astype(float)
    room.play(sound)
    fault = room.trouble()
    if fault:  # a closed microphone takes nothing: what is left must not come out when it opens again
        note(f'the rig: {name}: {fault}')
        room.close()


def ears():
    """Without sound in the app's microphone no "started nothing" would count (run 1): the way in that brings a call through, or None."""
    for way in ('bridge', 'bridge again'):  # room.py's own stream per clip brought no sound (runs 1 and 2): bridge.py carries the room in all the time
        room.host = True
        for name in CALLS[:3]:
            ear(True, 20)
            if takes(name):
                rest()
                return way
            time.sleep(2)
        note(f'no sound came in through {way}')
    return None


def takes(name, seconds=6):
    """Plays one clip; the takes that began because of it."""
    before = len(look()['starts'])
    play(name)
    now, _ = wait(seconds, lambda n: len(n['starts']) > before)
    return now['starts'][before:]


def rest(seconds=40):
    """After a take: its own end by quiet, the panel folded, the ear open again."""
    time.sleep(9)
    fold()
    return ear(True, seconds)


def call(tries=4, first=0):
    """A played "Hey Autark" until a take begins; how many it took."""
    for n in range(tries):
        got = takes(CALLS[(first + n) % len(CALLS)])
        if got:
            return dict(good=got[0] == 'wake', took=n + 1, clip=CALLS[(first + n) % len(CALLS)], starts=got)
        time.sleep(3)
    return dict(good=False, took=tries, starts=[])


# ---------------------------------------------------------------- the rounds
def start(body):
    sh(f'am force-stop {PKG}'); sh('settings put secure enabled_accessibility_services null'); time.sleep(2)
    sh(f'pm clear {PKG}')
    for right in ('RECORD_AUDIO', 'POST_NOTIFICATIONS'):
        sh(f'pm grant {PKG} android.permission.{right}')
    put('phone-use-disclosure.xml', '<int name="disclosureAgreed" value="2" />')
    put('todo_button.xml', body)
    sh('input keyevent 224'); sh('wm dismiss-keyguard'); time.sleep(1)
    note('start: ' + sh(f'am start -W -n {PKG}/{SRC}.MainActivity').replace('\n', ' '))
    time.sleep(8)
    sh(f'settings put secure enabled_accessibility_services {SERVICE}'); sh('settings put secure accessibility_enabled 1')
    time.sleep(4)
    sh('input keyevent 3'); time.sleep(4)
    now, up = wait(40, lambda n: find(n, 'Autark to-do'))
    if not up:
        open(OUT + '/no-bubble.txt', 'w').write(now['raw']); picture('no-bubble')
        raise SystemExit('no bubble')


def words():
    """A phone on which "Without the words" was on before the update; unlocked, with ordinary speech and with calls."""
    now = strip(); picture('strip-unlocked')
    rows = [t for t in texts(now) if ':' in t]
    if BUILD == 'new':
        verdict('the strip has no "Without the words" row, although it was stored as on', row(now, 'Hey Autark') and not row(now, 'Without the words'), rows=rows, stored=stored('hotword_always'))
    else:
        verdict('before the change: the row stands there and is on', row(now, 'Without the words'), rows=rows)
    fold()
    note('ear: ' + json.dumps(ear(True)))
    began = {}
    for name in OTHERS:
        got = takes(name, 5)
        began[name] = got
        note(f'said {name}: {got}')
        if got:
            rest()
        else:
            time.sleep(1.5)
    some = [name for name, got in began.items() if got]
    if BUILD == 'new':
        verdict('ordinary speech, "hey" alone among it, starts no take', not some, played=len(OTHERS), started=some)
    else:
        verdict('before the change: ordinary speech starts takes', some, played=len(OTHERS), started=some)
    heard = []
    for name in CALLS:
        got = takes(name)
        heard.append(bool(got))
        note(f'called {name}: {got}')
        if got:
            rest()
        else:
            time.sleep(3)
    verdict('"Hey Autark" starts a take on the unlocked phone', sum(heard) >= 4, heard=f'{sum(heard)} of {len(heard)}')


def locked():
    sh('locksettings set-pin 1234'); sh('settings put secure lock_screen_lock_after_timeout 0'); time.sleep(2)
    state = lock()
    verdict('the phone is locked with a PIN', state['locked'] in ('1', 'true'), **state)
    now = strip(); picture('strip-locked')
    verdict('locked: the strip opens and has no "Without the words" row', row(now, 'Hey Autark') and not row(now, 'Without the words'), rows=[t for t in texts(now) if ':' in t])

    got = turn('Hey Autark', 'Hey Autark: Off'); picture('hey-off')
    closed = ear(False, 15)
    verdict('locked: a tap switches "Hey Autark" off, and the microphone closes', got['good'] and stored('hotword') == 'false' and closed, stored=stored('hotword'), microphone=closed, state=phone(), **got)
    fold()
    none = [takes(name, 5) for name in CALLS[:3]]
    verdict('locked, switched off: three calls start nothing', not any(none), starts=none)

    strip()
    got = turn('Hey Autark', 'Hey Autark: On'); picture('hey-on')
    opened = ear(True)
    refused = [line[-200:] for line in sh('logcat -d -s autark').split('\n') if 'refused the foreground types' in line]
    verdict('Android refused the app no microphone', not refused, refused=refused[:4])
    verdict('locked: a tap switches "Hey Autark" on again, and the microphone opens', got['good'] and stored('hotword') == 'true' and opened, stored=stored('hotword'), microphone=opened, state=phone(), **got)
    note('service: ' + ' | '.join(line.strip() for line in sh(f'dumpsys activity services {PKG}').split('\n') if re.search(r'isForeground|types=|foregroundServiceType|allowWhileInUse', line))[:600])
    fold(); time.sleep(2)
    got = call()
    verdict('locked, screen on: "Hey Autark" starts a take after that', got['good'], state=phone(), **got)
    if got['good']:
        note('ear again: ' + json.dumps(rest()))
    sh('input keyevent 223'); time.sleep(6)
    note('dark: ' + json.dumps([phone(), ear(True)]))
    got = call(first=1)
    verdict('locked, screen off: "Hey Autark" starts a take', got['good'], state=phone(), **got)
    time.sleep(9)

    sh('input keyevent 224'); time.sleep(3)
    strip()
    on, off, again = turn('Phone audio', 'Phone audio: On'), turn('Phone audio', 'Phone audio: Off'), turn('Phone audio', 'Phone audio: On'); picture('audio-on')
    verdict('locked: taps switch the phone audio on, off and on again', on['good'] and off['good'] and again['good'], state=phone(), on=on, off=off, again=again)
    for turn_ in (1, 2):  # twice: the first must not leave the button busy
        now = look(); before = len(now['starts'])
        button = find(now, 'Dictate')
        if button:
            tap(button)
        now, began = wait(8, lambda n: len(n['starts']) > before)
        time.sleep(1); now = look(); picture(f'audio-take-{turn_}')
        says = AUDIO_LOCKED in texts(now)
        verdict(f'locked, phone audio on, tap {turn_} on the microphone: a take with the microphone alone, and the line says why', began and now['starts'][before:] == ['mic'] and says,
                button=bool(button), starts=now['starts'][before:], line=says, microphone=recorders(), texts=texts(now)[:14])
        time.sleep(2)
        button = find(look(), 'Dictate')
        if button:
            tap(button)
        time.sleep(6)

    now = strip()
    before = (row(now, 'Lock screen') or {}).get('text')
    if row(now, 'Lock screen'):
        tap(row(now, 'Lock screen'))
    now, says = wait(5, lambda n: UNLOCK in texts(n)); picture('lock-row')
    verdict('locked: the lock screen row does not change and says that the phone must be unlocked', before and says and (row(now, 'Lock screen') or {}).get('text') == before, before=before, after=(row(now, 'Lock screen') or {}).get('text'), line=bool(says))


def unlocked():
    state = unlock()
    verdict('the phone is unlocked again', state['locked'] in ('0', 'false'), **state)
    now = strip(); before = (row(now, 'Lock screen') or {}).get('text')
    if row(now, 'Lock screen'):
        tap(row(now, 'Lock screen'))
    now, changed = wait(6, lambda n: row(n, 'Lock screen') and row(n, 'Lock screen')['text'] != before); picture('lock-row-unlocked')
    verdict('unlocked: the lock screen row changes', before and changed and UNLOCK not in texts(now), before=before, after=(row(now, 'Lock screen') or {}).get('text'))
    fold()


def norights():
    """Android has to ask for the microphone: only then does the locked phone still send the person to the unlocked one."""
    sh(f'pm revoke {PKG} android.permission.RECORD_AUDIO'); time.sleep(12)
    now, up = wait(40, lambda n: find(n, 'Autark to-do') or find(n, 'Bubble settings'))
    lock()
    now = strip(); before = (row(now, 'Hey Autark') or {}).get('text')
    if row(now, 'Hey Autark'):
        tap(row(now, 'Hey Autark'))
    now, says = wait(5, lambda n: UNLOCK in texts(n)); picture('no-right')
    verdict('locked, without the microphone right: the row stays off and says that the phone must be unlocked', up and before == 'Hey Autark: Off' and says and (row(now, 'Hey Autark') or {}).get('text') == before,
            before=before, after=(row(now, 'Hey Autark') or {}).get('text'), line=bool(says))


start('<boolean name="hotword" value="true" /><boolean name="hotword_always" value="true" /><string name="lock_screen">send</string>')
way = ears()
if not verdict('the rig: a call reaches the app''s microphone', way, way=way):
    picture('deaf'); sys.exit(2)
rounds = [words] if BUILD == 'old' else [locked, unlocked, words, norights]
for one in rounds:
    note('ROUND ' + one.__name__)
    try:
        one()
    except Exception as problem:  # one round's trouble does not hide the others
        verdict(f'round {one.__name__} ran to its end', False, problem=repr(problem)[:300])
        open(f'{OUT}/{one.__name__}-broken.txt', 'w').write(look()['raw'])
bad = [one['name'] for one in RESULTS if not one['ok']]
note(f'END {len(RESULTS) - len(bad)} right, {len(bad)} not: {bad}')
sys.exit(1 if bad else 0)
