# THROWAWAY: speaks into the emulator's microphone like somebody in the room and looks at what the app does with it.
# base.py (states.py drives) <de|en> <voice folder> <out> – voices the net was never trained on: Kerstin (de), VCTK speakers from 99 on (en).
import glob, json, os, re, subprocess, sys, tempfile, threading, time, urllib.request
import numpy as np
from scipy.signal import resample_poly

LANG, VOICE, OUT = sys.argv[1:4]
PKG = 'com.teydralab.autark.android.preview'
RATE, STEP = 16000, 320
T0 = time.time()

home = os.environ['ANDROID_HOME']
proto = glob.glob(home + '/emulator/lib/**/emulator_controller.proto', recursive=True)[0]
stubs = tempfile.mkdtemp()
subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '-I', os.path.dirname(proto), '--python_out', stubs, '--grpc_python_out', stubs, proto], check=True)
sys.path.insert(0, stubs)
import grpc, emulator_controller_pb2 as pb, emulator_controller_pb2_grpc as rpc
from piper import PiperVoice
from piper.config import SynthesisConfig

voice = PiperVoice.load(VOICE + '/v.onnx')
SPEAKERS = [None] if voice.config.num_speakers < 2 else [99, 101, 103, 105, 107]
HEY = {'de': ['[[ hˈɛɪ ˈaʊtaɾk ]]', '[[ hˈeɪ aʊtˈaɾk ]]', '[[ hˈɛɪ aʊtˈaːɾk ]]'], 'en': ['[[ hˈeɪ ˈɔːtɑːɹk ]]', '[[ hˈeɪ ˈaʊtɑːɹk ]]', '[[ hˈeɪ ɔːtˈɑːɹk ]]']}.get(LANG, [])  # spoken.py has the other languages


# ---------------------------------------------------------------- the room
channel = grpc.insecure_channel('localhost:8554')


class Room:
    """What the microphone hears: silence, and each clip through a stream of its own. One stream for the whole run queued what nobody
    recorded, so a sentence came a minute late; the emulator's real-time mode brought no sound at all (run 51005775898)."""
    def __init__(self):
        self.noise, self.live, self.host = np.random.default_rng(1), None, False

    def play(self, sound):
        """Plays now, returns when its last sample was taken (or nobody recorded for 15 s more than it lasts)."""
        if self.live:
            self.live.cancel()
        done = threading.Event()
        quiet = np.zeros(int(0.3 * RATE))
        whole = np.concatenate([quiet, sound, quiet, quiet])
        whole = np.clip(whole + self.noise.normal(0, 12, len(whole)), -32768, 32767).astype('<i2')
        if self.host:  # the null sink 'room', whose monitor is the emulator's microphone
            subprocess.run(['paplay', '--raw', '--device=room', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=60'], input=whole.tobytes(), timeout=len(whole) / RATE + 20)
            return time.time() - 2 * len(quiet) / RATE
        fmt = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16)

        def packets():
            began = time.time()
            for at in range(0, len(whole), STEP):
                yield pb.AudioPacket(format=fmt, audio=whole[at:at + STEP].tobytes())
                ahead = (at + STEP) / RATE - (time.time() - began) - 0.1
                if ahead > 0:
                    time.sleep(ahead)
            done.set()

        for _ in range(20):
            self.live = rpc.EmulatorControllerStub(channel).injectAudio.future(packets())
            time.sleep(0.2)
            if not self.live.done() or done.is_set():
                break
            note('room: ' + str(self.live.exception())[:200])
        if not done.wait(len(whole) / RATE + 15):
            note('room: nobody took the sound')
        return time.time() - 2 * len(quiet) / RATE


def speech(text, take=0, slow=1.05):
    how = SynthesisConfig(speaker_id=SPEAKERS[take % len(SPEAKERS)], length_scale=slow + 0.05 * (take % 3), noise_scale=0.55, noise_w_scale=0.6)
    sound = np.concatenate([part.audio_float_array for part in voice.synthesize(text, how)])
    sound = resample_poly(sound, RATE, voice.config.sample_rate)
    voiced = sound[np.abs(sound) > 0.02]
    return sound * (2600 / max(1e-4, np.sqrt(np.mean(voiced ** 2))))  # about -22 dBFS while speaking: a phone one metre away


CLIPS = {}


def words(*parts, take=0):
    """Texts and pauses in seconds as one clip."""
    if (parts, take) in CLIPS:  # the same clip in every state: a deaf state and a missed word look different then
        return CLIPS[parts, take]
    out = []
    for part in parts:
        out.append(np.zeros(int(part * RATE)) if isinstance(part, (int, float)) else speech(part, take))
    CLIPS[parts, take] = np.concatenate(out)
    return CLIPS[parts, take]


# ---------------------------------------------------------------- the phone and the server's log
def adb(*args, timeout=60):
    try:
        return subprocess.run(['adb', 'shell', ' '.join(args)], capture_output=True, text=True, timeout=timeout).stdout.replace('\r', '')
    except subprocess.TimeoutExpired:
        return ''


def note(line):
    text = f'{time.time() - T0:8.2f} {line}'
    print(text, flush=True)
    with open(OUT + '/drive.txt', 'a') as file:
        file.write(text + '\n')


def lines(since):
    out = []
    for line in open(OUT + '/calls.txt', encoding='utf8'):
        stamp, _, rest = line.rstrip('\n').partition(' ')
        if stamp.isdigit() and int(stamp) / 1000 >= since:
            out.append((int(stamp) / 1000, rest))
    return out


def wait(pattern, since, seconds):
    until = time.time() + seconds
    while time.time() < until:
        for at, line in lines(since):
            if re.search(pattern, line):
                return at, line
        time.sleep(0.15)
    return None


def tell(**what):
    urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8124/', data=json.dumps(what).encode()), timeout=10).read()


def state():
    power, window, top = adb('dumpsys power'), adb('dumpsys window policy'), adb('dumpsys activity activities')
    wake = re.search(r'mWakefulness=(\w+)', power)
    guard = re.search(r'^\s*showing=(\w+)', window, re.M) or re.search(r'mShowing=(\w+)', window)
    front = re.search(r'(?:mResumedActivity|topResumedActivity|ResumedActivity)[:=]\s*(?:ActivityRecord\{\S+ \S+ )?(\S+)', top)
    idle = adb('dumpsys deviceidle get deep').strip()
    return dict(screen=wake and wake[1], keyguard=guard and guard[1], front=front and front[1], doze=idle)


def recorders():
    text = adb('dumpsys audio')
    part = text[text.find('RecordActivityMonitor'):][:30000]
    live = [line.strip() for line in part.split('\n') if 'session:' in line and 'src:' in line]
    return live[-4:]


def lock():
    adb('input keyevent 223')
    time.sleep(3)
    now = state()
    if now['keyguard'] != 'true':
        adb('input keyevent 224'); time.sleep(1); adb('input keyevent 26'); time.sleep(3)
        now = state()
    return now


def unlock():
    adb('input keyevent 224'); time.sleep(1)
    adb('wm dismiss-keyguard'); time.sleep(1.5)
    adb('input text 1234'); adb('input keyevent 66'); time.sleep(3)
    return state()


def shot(name):
    with open(f'{OUT}/{name}.png', 'wb') as file:
        file.write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True, timeout=60).stdout)


def listening(since, seconds=30):
    """The listener is up (again), or was all along."""
    at = [(when, line) for when, line in lines(0) if re.search('PHONE (listening|listener stopped|woke)', line)]
    if at and 'listening' in at[-1][1]:
        return True
    return wait('PHONE listening', since, seconds) is not None


# ---------------------------------------------------------------- the phases
results = []


ONLY = os.environ.get('ONLY', '')


def phase(name, act, tries=3):
    """`act(take)` says something and returns (ok, facts). `tries` times, each another take of the voice: every one counts."""
    if ONLY and results and not re.search(ONLY, name):
        return 0
    runs = []
    for take in range(tries):
        began = time.time()
        if not listening(began - 1, 40):
            note(f'{name}: nothing listens')
        time.sleep(5)  # a phone that has been lying there: an ear just opened misses more
        try:
            ok, facts = act(take)
        except Exception as error:  # a broken step is a result too
            ok, facts = False, dict(error=f'{type(error).__name__}: {error}')
        facts['events'] = [f'{at - began:.1f} {line}' for at, line in lines(began) if not re.search(r'CALL (ui\.state|chats\.|tasks\.now|messages\.list|todos\.|voice\.planLogin|agents\.get|phone\.log)|REFUSED voice.planLogin', line)]
        runs.append(dict(take=take, ok=ok, **facts))
        note(f'{name} take {take}: {"OK" if ok else "no"} ' + json.dumps({k: v for k, v in facts.items() if k != 'events'}, ensure_ascii=False))
        for line in facts['events']:
            note('      ' + line[:400])
        wait('page: call over', began, 25 if any('page: call /' in e or 'page: call #' in e for e in facts['events']) else 1)
        time.sleep(3)
    good = sum(run['ok'] for run in runs)
    results.append(dict(name=name, ok=good == len(runs), good=good, tries=len(runs), runs=runs))
    json.dump(results, open(OUT + '/results.json', 'w'), indent=1, ensure_ascii=False)
    return good


def say(*parts, take=0):
    """Speaks now; returns (when it began, when it ended)."""
    sound = words(*parts, take=take)
    began = time.time()
    return began, room.play(sound)


def say_beside_fan(*parts, take=0, before=2.0, after=14.0, level=650):
    """The same with a fan running from before the words until long after them (12 dB under the voice): loudness has no pause then."""
    sound = words(*parts, take=take)
    whole = np.concatenate([np.zeros(int(before * RATE)), sound, np.zeros(int(after * RATE))])
    white = np.random.default_rng(7 + take).normal(0, 1, len(whole) + 64)
    fan = np.convolve(white, np.hanning(9), 'valid')[:len(whole)]  # a dull rush, like moving air
    whole = whole + fan * (level / np.sqrt(np.mean(fan ** 2)))
    began = time.time()
    return began, room.play(whole) - after


DE = LANG == 'de'
END = re.search(r"END_WORD = '(.+?)'", open('apps/desktop/src/shared/model/call-spoken.ts', encoding='utf8').read())[1].capitalize() + '.'  # the one end word, as the app has it
T = dict(
    thomas='ruf Thomas an.' if DE else 'call Thomas.',
    room='tritt der Montagsrunde bei.' if DE else 'join the blue room.',
    anna='ruf bitte Anna an.' if DE else 'call Anna.',
    second='Anna Berger.',
    stop='Stopp.' if DE else 'Stop.',
    long1='ich brauche bis morgen eine Übersicht über alle offenen Rechnungen' if DE else 'I need an overview of all open invoices by tomorrow',
    long2='und schreib dazu, wer noch nicht bezahlt hat.' if DE else 'and add who has not paid yet.',
    send=END,
    once='Schick das an Autark.' if DE else 'Send to Autark.',  # ended a dictation before, is only a sentence now
    halves=('rechnung', 'bezahlt') if DE else ('invoice', 'paid'),
    note1='notiere dir, dass die Kellertür klemmt' if DE else 'note that the cellar door is stuck',
    note2='und ein neues Schloss braucht.' if DE else 'and needs a new lock.',
    notes=('keller', 'schloss') if DE else ('cellar|seller', 'lock'),
    stop1='schreib dem Team, dass ich morgen später komme.' if DE else 'write to the team that I will be late tomorrow.',
    stop2='Abbrechen.' if DE else 'Cancel.',
)
CHATTER = (['Ich komme heute etwas später nach Hause, wartet nicht mit dem Essen auf mich.', 'Hast du schon gehört, was gestern im Büro passiert ist?', 'Wir sollten am Wochenende endlich den Keller aufräumen.',
            'Das Wetter wird morgen besser, sagt der Bericht.', 'Hey Leute, kommt ihr mal kurz rüber?', 'Der Zug nach Wien hatte schon wieder eine halbe Stunde Verspätung.', 'Ruf bitte später noch deine Mutter an.',
            'Ich habe die Unterlagen auf den Tisch gelegt.', 'Heute Abend dann auch im Park, wenn es nicht regnet.', 'Kannst du mir bitte das Salz geben?']
           if DE else
           ['I will be home a bit later today, do not wait for me with dinner.', 'Did you hear what happened at the office yesterday?', 'We should finally clean up the cellar this weekend.',
            'The weather will be better tomorrow, the report says.', 'Hey guys, could you come over for a moment?', 'The train to London was late again by half an hour.', 'Please call your mother later.',
            'I put the papers on the table.', 'It is quite dark outside already.', 'Can you pass me the salt, please?'])


def called(chat, began, end, seconds=45):
    stands = wait(r'page: call (stands|failed)', began, seconds)
    route = wait(r'page: call #', began, 0.3)
    now = state()
    ok = bool(stands and 'stands: connected' in stands[1] and route and chat in route[1])
    facts = dict(call=route and route[1], stands=stands and stands[1], after_words=stands and round(stands[0] - end, 1), state=now)
    held = wait(r'page: call (held|hung up|failed|over)', began, 30)
    facts['held'] = held and held[1]
    return ok, facts


def unlocked_call(take):
    before = state()
    began, end = say(HEY[take % len(HEY)] + " " + T['thomas'], take=take)
    fronts = []
    stop = time.time() + 12
    while time.time() < stop:
        fronts.append(state()['front'])
    ok, facts = called('c-thomas', began, end)
    facts.update(before=before, fronts=sorted({str(f) for f in fronts}))
    shot('unlocked-call')
    return ok and not any('MainActivity' in f for f in facts['fronts']), facts


def told(began):
    """The quiet line that says who may be calling, sent before the call began."""
    line = wait(r'CALL messages\.send .*locked phone', began, 0.3)
    call = wait(r'page: call #', began, 0.3)
    return bool(line and call and line[0] <= call[0])


def locked_call(take, chat='c-thomas', text=None):
    before, live = state(), recorders()
    began, end = say(HEY[take % len(HEY)] + " " + (text or T['thomas']), take=take)
    ok, facts = called(chat, began, end)
    facts.update(before=before, recorders=live, told_first=told(began), dark=wait('woke, dark true', began, 0.3) is not None)
    return ok and facts['told_first'] and facts['dark'] and facts['state']['keyguard'] == 'true' and facts['state']['screen'] != 'Awake', facts


def sent(began, seconds):
    return wait(r'CALL (tasks\.addLine|messages\.send)', began, seconds)


def locked_request(take, before=0.5):
    began, end = say(HEY[take % len(HEY)] + " " + T['long1'], 3.5, T['long2'], before, T['send'], take=take)
    line = sent(began, 45)
    done = wait(r'says: ', end - 1, 20)
    text = line[1] if line else ''
    facts = dict(sent=text, after_words=line and round(line[0] - end, 1), says=done and done[1], state=state())
    low = text.lower()
    return all(half in low for half in T['halves']) and 'lock screen' in low and (line[0] >= end - 1), facts


def a_note(take, pause=0.0, locked=True):
    """His own sentence: "Hey Autark, notiere dir das und das", and then he just stops speaking. Nothing ends it but the quiet."""
    parts = [HEY[take % len(HEY)] + " " + T['note1'] + ' ' + T['note2']] if not pause else [HEY[take % len(HEY)] + " " + T['note1'] + '.', pause, T['note2']]
    before = state()
    began, end = say(*parts, take=take)
    line = sent(began, 45)
    done = wait(r'says: ', end - 1, 12) if locked else None
    time.sleep(3)
    all_sent = [l for _, l in lines(began) if re.search(r'CALL (tasks\.addLine|messages\.send)', l)]
    text = line[1] if line else ''
    facts = dict(sent=text, times=len(all_sent), after_words=line and round(line[0] - end, 1), says=done and done[1], before=before, state=state())
    low = text.lower()
    ok = all(re.search(half, low) for half in T['notes']) and len(all_sent) == 1 and line[0] >= end + 3
    return ok and (not locked or ('lock screen' in low and bool(done and re.search('Gesendet|Sent', done[1])))), facts


def locked_once(take):
    """The words that sent before are only words now: nothing leaves until the end word."""
    began, end = say(HEY[take % len(HEY)] + " " + T['long1'], 2.0, T['once'], 5.0, T['send'], take=take)
    line = sent(began, 45)
    text = line[1] if line else ''
    return T['halves'][0] in text.lower() and line[0] >= end - 1, dict(sent=text, after_words=line and round(line[0] - end, 1), state=state())


def locked_alike(take):
    began, _ = say(HEY[take % len(HEY)] + " " + T['anna'], take=take)
    asks = wait(r'says: .*(ganzen Namen|full name)', began, 30)
    if not asks:
        return False, dict(asks=None)
    again = wait('listens again', asks[0], 20)
    time.sleep(0.8)
    began2, end = say(T['second'], take=take)
    ok, facts = called('c-berger', began2, end)
    ok = ok and not re.search('Anna|Meyer|Berger|Hanna', asks[1])
    facts.update(asks=asks[1], voice_seconds=again and round(again[0] - asks[0], 1), told_first=told(began))
    return ok and facts['told_first'], facts


def locked_stop(take):
    began, end = say(HEY[take % len(HEY)] + " " + T['stop1'], 1.6, T['stop2'], take=take)
    done = wait(r'says: ', end - 1, 25)
    time.sleep(6)
    return bool(done and re.search('Abgebrochen|Stopped', done[1])) and not sent(began, 0.3), dict(says=done and done[1], sent=sent(began, 0.3))


def fan_call(take):
    """'Call Thomas' beside a running fan."""
    began, end = say_beside_fan(HEY[take % len(HEY)] + " " + T['thomas'], take=take)
    ok, facts = called('c-thomas', began, end)
    return ok, facts


def stop_call(take, deaf=''):
    """The call has begun and is being announced, and "Stopp" follows at once: it is hung up. `deaf`: what the PC cannot do from the
    announcement on – then nobody hears "Stopp", and the call goes on."""
    began, _ = say(HEY[take % len(HEY)] + " " + T['thomas'], take=take)
    line = wait('PHONE woke', began, 6) and wait(r'says: .*Thomas', began, 30)
    if not line:
        return False, dict(announced=None)
    if deaf:
        tell(cmd='deaf', what=deaf)
    again = wait('listens again', line[0], 12)
    _, end = say(T['stop'], 0.3, T['stop'], take=take)
    done = wait(r'says: ', line[0] + 0.05, 12)
    stood = wait(r'page: call stands', began, 8)
    over = wait(r'page: call over', began, 12)
    if deaf:
        tell(cmd='deaf', what='')
    began_call = wait(r'page: call #', began, 0.3)
    hung = wait(r'page: call hung up', began, 0.3)  # by the phone's word, not by the page's own twelve seconds
    facts = dict(hung=hung and hung[1], hung_after_said=hung and done and round(hung[0] - done[0], 1), deaf=deaf, announced=line[1], voice_seconds=again and round(again[0] - line[0], 1), says=done and done[1], call=began_call and began_call[1], call_after_line=began_call and round(began_call[0] - line[0], 1),
                 stood=stood and round(stood[0] - end, 1), over=over and round(over[0] - end, 1), state=state())
    if deaf:
        return bool(stood) and not over and not done, facts
    return bool(done and re.search('Abgebrochen|Stopped', done[1])) and (bool(hung and over) or not began_call), facts


def stop_unheard(take):
    return stop_call(take, ['said', 'transcribe', 'late'][take % 3])


def stop_shown(take):
    """Do not disturb: the line only stands on the lock screen, and "Stopp" after it hangs up all the same."""
    since = time.time()
    adb('cmd notification set_dnd priority'); time.sleep(1.5)
    ok, facts = stop_call(take)
    shown, aloud = wait('shown, not said', since, 0.3), wait('PHONE aloud', since, 0.3)
    adb('cmd notification set_dnd off'); time.sleep(1)
    facts.update(shown=shown and shown[1], aloud=aloud and aloud[1])
    return ok and bool(shown) and not aloud, facts


def silent(take):
    """Do not disturb: the same call, and nothing is said aloud; the line stands on the lock screen."""
    since = time.time()  # not the take before: its line was aloud
    adb('cmd notification set_dnd priority'); time.sleep(1.5)
    zen = adb('settings get global zen_mode').strip()
    ok, facts = locked_call(take)
    shown, aloud = wait('shown, not said', since, 0.3), wait('PHONE aloud', since, 0.3)
    note_there = [l.strip()[:200] for l in adb('dumpsys notification --noredact').split('\n') if re.search(r'android\.(text|title)=.*(Thomas|Hey Autark)', l)][:4]
    buzz = [l.strip()[:200] for l in adb('dumpsys vibrator_manager').split('\n') if PKG in l][-3:]
    adb('input keyevent 224'); time.sleep(1.5); shot(f'silent-{take}'); adb('input keyevent 223')
    adb('cmd notification set_dnd off'); time.sleep(1)
    facts.update(zen=zen, shown=shown and shown[1], aloud=aloud and aloud[1], notification=note_there, vibrated=buzz)
    return ok and zen != '0' and bool(shown) and not aloud and bool(note_there), facts


def pc_away(take):
    """Without the PC the dark phone does not listen; with it back it does again."""
    adb('logcat -c')
    since = time.time()
    tell(cmd='away', seconds=25)
    time.sleep(16)
    live, log = recorders(), adb('logcat -d -s heytest').strip().split('\n')
    log = [l for l in log if 'link: ' not in l][-4:]
    stopped = any('listener stopped' in l for l in log)
    ours = [l for l in live if PKG in l]
    closed = not ours or 'rec stop' in ours[-1]
    back = wait('listening, dark true', since, 60)
    return stopped and closed and bool(back), dict(recorders=live, phone=log, back=back and round(back[0] - since, 1), state=state())


def quiet(seconds):
    """People talk beside the locked phone: nothing wakes, nothing leaves the phone."""
    began, first = time.time(), state()
    at = 0
    while time.time() - began < seconds:
        say(CHATTER[at % len(CHATTER)], take=at)
        time.sleep(1.5)
        at += 1
    heard = [line for _, line in lines(began) if re.search('woke|HEARD|voice.transcribe|calls.said|messages.send|addLine', line)]
    now = state()
    ok = not heard and now['keyguard'] == 'true'
    facts = dict(seconds=round(time.time() - began), sentences=at, before=first, after=now, recorders=recorders(), heard=heard)
    results.append(dict(name='locked, people talk', ok=ok, good=int(ok), tries=1, runs=[facts]))
    note('locked, people talk: ' + ('OK ' if ok else 'no ') + json.dumps(facts, ensure_ascii=False))


def switched_off(take):
    since = time.time()
    tell(cmd='locked', on=False)
    wait('locked switch false', since, 5)
    time.sleep(5)
    live = recorders()
    began, end = say(HEY[take % len(HEY)] + " " + T['thomas'], take=take)
    woke = wait('woke|page: call', began, 12)
    return not woke, dict(recorders=live, woke=woke and woke[1])


def window_gone(take):
    began, end = say(HEY[take % len(HEY)] + " " + T['thomas'], take=take)
    line = wait(r'PHONE tells: |page: call', end - 1, 40)
    if line and 'tells' in line[1]:
        wait('could not start|nicht geklappt', end, 30)  # nobody unlocks: the waiting call ends by itself
    wrote = wait('CALL messages.send', began, 0.3)
    return bool(line and 'tells' in line[1]) and not wrote, dict(tells=line and line[1], wrote=wrote and wrote[1], state=state())


def cpu():
    pid = adb('pidof ' + PKG).strip()
    if not pid:
        return None
    parts = adb(f'cat /proc/{pid}/stat').rsplit(')', 1)[-1].split()
    return (int(parts[11]) + int(parts[12])) / 100


room = None


def start():
    """The app is up, linked and listens on the home screen."""
    global room
    note('phone: ' + adb('getprop ro.build.fingerprint').strip())
    note('state: ' + json.dumps(state()))
    # the page's first line can come before the link to the PC stands; then only the phone's own log has it
    if not (wait('page: page up', 0, 5) or 'page: page up' in adb('logcat -d -s heytest') or wait('page: page up', 0, 60)) or not wait('PHONE linked', 0, 30):
        shot('no-page')
        note('the app did not come up')
        sys.exit(1)
    room = Room()
    time.sleep(3)
    adb('input keyevent 3')
    time.sleep(4)
    shot('home')
    note('home: ' + json.dumps(state()) + ' recorders ' + json.dumps(recorders()))

    if not listening(T0, 60):
        shot('deaf')
        note('nothing listens: ' + adb('dumpsys accessibility | grep -iE "bound|crash|enabled serv" | head -5'))
        sys.exit(1)
