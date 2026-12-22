# THROWAWAY (task 2.1.171): what "Hey Autark" costs while the screen is off. dark.py <de|en> <voice folder> <out>
# ORDER: the states, one window each – A switch off, B on in a silent room, C on beside steady talk without the words, D on with the
# app's page and its bubble closed. MINUTES a window lasts, SETTLE seconds before it. The numbers: dark_report.py.
import base, random
from base import *
import dark_report as report

ORDER = os.environ.get('ORDER', 'A B C B D').split()
MINUTES, SETTLE, READINGS = float(os.environ.get('MINUTES', '12')), int(os.environ.get('SETTLE', '200')), 5
APP = PKG + '/com.teydralab.autark.android.MainActivity'
NOTE = 'notiere dir, dass wir am Freitag Milch brauchen.' if DE else 'note that we need milk on Friday.'
# talk as beside a phone on a table: nothing in it begins like the words
TALK = [
    'Gestern sind wir mit dem Zug nach Salzburg gefahren, und unterwegs hat es die ganze Zeit geregnet.', 'Die Kinder wollten danach noch ein Eis, obwohl es eigentlich viel zu kalt war.',
    'Im Büro steht seit Montag eine neue Kaffeemaschine, die leider ziemlich laut ist.', 'Meine Schwester sucht gerade eine Wohnung mit Balkon und findet einfach nichts.',
    'Wenn du den Kuchen backst, dann nimm bitte weniger Zucker als beim letzten Mal.', 'Der Film gestern war ganz gut, nur das Ende habe ich nicht verstanden.',
    'Wir müssen noch die Rechnung vom Elektriker bezahlen, sie liegt auf dem Tisch.', 'Am Samstag kommen die Nachbarn zum Essen, vielleicht koche ich eine Suppe.',
    'Das Fahrrad braucht neue Bremsen, sonst wird es im Winter gefährlich.', 'Er hat drei Stunden telefoniert und danach alles wieder vergessen.',
    'In der Zeitung stand, dass die Brücke noch bis zum Sommer gesperrt bleibt.', 'Ich lese im Moment ein Buch über Schiffe, das ist spannender, als es klingt.',
    'Kannst du morgen bitte die Blumen gießen, bevor du zur Schule gehst?', 'Der Zahnarzt hatte erst im Februar wieder einen Termin frei.',
] if DE else [
    'Yesterday we took the train to the coast, and it rained the whole way there.', 'The children still wanted ice cream, although it was really much too cold.',
    'There is a new coffee machine in the office since Monday, and it is rather loud.', 'My sister is looking for a flat with a balcony and simply cannot find one.',
    'If you bake the cake, please use less sugar than last time.', 'The film was quite good, only I did not understand the ending.',
    'We still have to pay the electrician, his bill is on the table.', 'On Saturday the neighbours come for dinner, perhaps I will cook some soup.',
    'The bicycle needs new brakes, or it will be dangerous in winter.', 'He was on the phone for three hours and then forgot everything again.',
    'The paper says that the bridge stays closed until the summer.', 'I am reading a book about ships, which is more exciting than it sounds.',
    'Could you please water the flowers tomorrow before you go to school?', 'The dentist had no free appointment before February.',
]


class Live:
    """One stream that never ends: the quiet noise of a room, and into it what is said. Without it the emulator's microphone is digitally
    silent between two clips, and the app rightly closes it after half a minute and tries again (run 51163493262)."""
    host = False

    def __init__(self):
        self.noise, self.queue, self.talk, self.on, self.run = np.random.default_rng(3), [], [], False, 0
        self.said, self.skipped, self.breaks, self.lock = [], 0.0, 0, threading.Lock()
        self.bed = self.noise.normal(0, 12, RATE * 60)  # Builder's room: too quiet to be a voice, never digital silence
        threading.Thread(target=self.keep, daemon=True).start()

    def take(self, at):
        """The next 20 ms."""
        with self.lock:
            if not self.queue and self.talk:
                index = self.talk.pop(0); self.talk.append(index)
                self.queue.append([np.concatenate([speech_of(index), np.zeros(int(0.45 * RATE))]), 0, None])
                self.said = self.said[-40:] + [(time.time(), index)]
            some = np.zeros(STEP)
            if self.queue:
                clip = self.queue[0]
                part = clip[0][clip[1]:clip[1] + STEP]
                some[:len(part)] += part
                clip[1] += STEP
                if clip[1] >= len(clip[0]):
                    self.queue.pop(0)
                    if clip[2]:
                        clip[2].set()
        begin = (at * STEP) % (len(self.bed) - STEP)
        return np.clip(some + self.bed[begin:begin + STEP], -32768, 32767).astype('<i2').tobytes()

    def packets(self, run):
        fmt = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16)
        due, count = time.time(), 0
        while self.on and run == self.run:
            behind = time.time() - due
            if behind > 1:  # nobody recorded: what they missed is gone, as in a room, not queued
                self.skipped += behind; due = time.time()
            yield pb.AudioPacket(format=fmt, audio=self.take(count))
            count += 1; due += STEP / RATE
            ahead = due - time.time() - 0.1
            if ahead > 0:
                time.sleep(ahead)

    def keep(self):
        while True:
            if not self.on:
                time.sleep(0.2); continue
            self.run += 1
            stream = rpc.EmulatorControllerStub(channel).injectAudio.future(self.packets(self.run))
            while self.on and not stream.done():
                time.sleep(0.1)
            if self.on:
                self.breaks += 1
                note(f'room: the stream ended by itself: {str(stream.exception())[:160]}')
                time.sleep(0.5)

    def play(self, sound):
        done = threading.Event()
        with self.lock:
            self.queue.append([np.concatenate([np.zeros(int(0.3 * RATE)), sound]), 0, done])
        if not done.wait(len(sound) / RATE + 20):
            note('room: nobody took the sound')
            with self.lock:
                self.queue.clear()
        return time.time()

    def chatter(self, on):
        with self.lock:
            self.talk = [index for index in range(len(TALK)) if index not in BAD] if on else []
            if not on:
                self.queue.clear()


BAD = set()  # sentences the net took for the words while the state settled: they are left out, and that is reported


def speech_of(index):
    return words(TALK[index], take=0)


def root(command, timeout=120):
    return adb('su 0 ' + command, timeout=timeout)


def save(folder, name, text):
    with open(f'{folder}/{name}', 'w', encoding='utf8') as file:
        file.write(text)


def app_uid():
    return int(re.search(r'userId=(\d+)|appId=(\d+)', adb('dumpsys package ' + PKG)).group(0).split('=')[1])


def recording():
    """The app has a microphone open right now, and Android does not silence it."""
    text = adb('dumpsys audio')
    part = text[text.find('RecordActivityMonitor'):][:30000]
    return bool(re.search(r'active\? true\s*\n[^\n]*pack:' + re.escape(PKG) + r'[^\n]*silenced:false', part))


def prepare(state_name):
    """Unlocked and in front everything is set, then the phone is locked and dark."""
    unlock()
    adb('am start -W -n ' + APP); time.sleep(5)
    since = time.time()
    tell(cmd='hotword', on=state_name != 'A')
    if not wait('PHONE main switch', since, 10):
        note('the switch did not answer')
    base.room.on = state_name != 'A'
    base.room.chatter(False)
    tell(cmd='bubble', on=state_name != 'D'); time.sleep(3)
    if state_name == 'D':
        tell(cmd='finish'); time.sleep(3)
    adb('input keyevent 3'); time.sleep(2)
    now = lock()
    note(f'{state_name}: page alive {"MainActivity" in adb("dumpsys activity activities | grep " + PKG)}, {json.dumps(now)}')
    if state_name != 'A' and not wait('PHONE listening, dark true', since, 60):
        note('nothing listens in the dark')
    if state_name == 'C':
        base.room.chatter(True)


def settle(state_name):
    """The time before a window. In C it is also the rehearsal: a sentence the net takes for the words goes, and it settles anew."""
    for _ in range(4):
        since = time.time()
        while time.time() < since + SETTLE:
            time.sleep(1)
            woke = state_name == 'C' and wait('PHONE woke', since, 0.1)
            if woke:
                heard = [index for at, index in base.room.said if at < woke[0]][-2:]  # the one being said and the one before it
                BAD.update(heard)
                note(f'C: woke by talk {[TALK[index] for index in heard]}, left out now {sorted(BAD)}')
                base.room.chatter(False); time.sleep(40); base.room.chatter(True)
                break
        else:
            return True
    return False


def proof():
    """The words after the window: how many times they had to be said until the listener that was measured heard them."""
    for take in range(4):
        began, _ = say(HEY[take % len(HEY)] + ' ' + NOTE, take=take)
        woke = wait('PHONE woke', began, 6)
        if woke:
            wait('PHONE listens again', woke[0], 60)
            return f'{woke[1][6:]}, said {take + 1} time(s)'
        time.sleep(3)
    return None


def flame(folder):
    """Best effort: where the listener's CPU goes, one minute, after a window."""
    pid = adb('pidof ' + PKG).split()[0]
    root(f'simpleperf record -p {pid} -e cpu-clock -f 400 --duration 60 -o /data/local/tmp/perf.data', timeout=120)
    save(folder, 'simpleperf.txt', root('simpleperf report -i /data/local/tmp/perf.data --sort comm,dso,symbol 2>&1 | head -90'))


number = 0


def measure(state_name, minutes, uid, perf=False):
    global number
    number += 1
    folder = f'{OUT}/w-{number:02d}-{state_name}'
    os.makedirs(folder)
    prepare(state_name)
    settled = settle(state_name)
    before = dict(state(), recording=recording())
    adb('dumpsys battery unplug'); adb('dumpsys batterystats --reset')
    save(folder, 'traffic-0.txt', adb('dumpsys connectivity trafficcontroller'))
    skipped, breaks = base.room.skipped, base.room.breaks
    time.sleep(5)
    began = time.time()
    for reading in range(READINGS + 1):
        time.sleep(max(0, began + reading * minutes * 60 / READINGS - time.time()))
        save(folder, f'snap-{reading:02d}.txt', root(f'sh /data/local/tmp/snap.sh {uid}'))
    ended = time.time()
    save(folder, 'traffic-1.txt', adb('dumpsys connectivity trafficcontroller'))
    save(folder, 'power.txt', adb('dumpsys power'))
    save(folder, 'batterystats.txt', adb('dumpsys batterystats'))
    after = dict(state(), recording=recording())
    for pid, name in re.findall(r'^\s*(\d+)\s+(\S+)', adb(f"ps -A -o PID,UID,NAME | awk '$2 == {uid} {{ print $1, $3 }}'"), re.M):
        save(folder, f'meminfo-{name.split(":")[-1].split(".")[-1]}-{pid}.txt', adb('dumpsys meminfo ' + pid))
    save(folder, 'audio.txt', adb('dumpsys audio')); save(folder, 'services.txt', adb('dumpsys activity services ' + PKG))
    save(folder, 'netstats.txt', adb('dumpsys netstats detail')); save(folder, 'log.txt', adb('logcat -d -v epoch -s autark heytest'))
    inside = [line for at, line in lines(began - 5) if at <= ended and re.search('PHONE (woke|listener stopped|listening|gone|connected)', line)]
    why = []
    on = state_name != 'A'
    last = [line for at, line in lines(0) if at < began and re.search('PHONE (woke|listener stopped|listening)', line)]
    if on and not (last and 'listening, dark true' in last[-1]):
        why.append('was not listening in the dark at the start: ' + str(last[-1:]))
    if inside:
        why.append('inside the window: ' + str(inside[:4]))
    if before['recording'] != on or after['recording'] != on:
        why.append(f'microphone open at the start {before["recording"]}, at the end {after["recording"]}')
    if any(one['screen'] == 'Awake' or one['keyguard'] != 'true' for one in (before, after)):
        why.append('the screen was on or the phone open')
    if not settled:
        why.append('never settled')
    base.room.chatter(False)
    if on:
        time.sleep(3)
    heard = proof() if on else None
    if on and not (heard and 'dark true' in heard):
        why.append(f'did not hear the words after it: {heard}')
    facts = dict(state=state_name, uid=uid, minutes=minutes, began=began, ended=ended, valid=not why, why='; '.join(why), proof=heard, before=before, after=after,
                 room=dict(skipped=round(base.room.skipped - skipped, 1), breaks=base.room.breaks - breaks, left_out=[TALK[index] for index in sorted(BAD)]))
    save(folder, 'window.json', json.dumps(facts, ensure_ascii=False, indent=1))
    note(f'WINDOW {folder[-6:]}: ' + json.dumps(facts, ensure_ascii=False))
    try:
        got = report.window(folder)
        note(f'WINDOW {folder[-6:]}: app {got["groups"]["app"]["cpu"]:.1f} CPU s/h, {got["groups"]["app"]["wakes"]:.1f} wake-ups/s, parts {[round(one, 1) for one in got["parts"]]}')
    except Exception as broken:
        note(f'the report cannot read {folder}: {type(broken).__name__}: {broken}')
    if perf:
        time.sleep(5); flame(folder)
    return not why


base.start()
subprocess.run(['adb', 'push', 'probe/snap.sh', '/data/local/tmp/snap.sh'], check=True)
if 'uid=0' not in root('id'):
    note('no root on this image: nothing can be read'); sys.exit(1)
base.room = Live()
for index in range(len(TALK)):
    speech_of(index)
for take in range(4):
    words(HEY[take % len(HEY)] + ' ' + NOTE, take=take)
base.room.on = True
time.sleep(6)
note('before the first window, the phone open: ' + str(proof()))  # the stream reaches the app at all?
if not wait('PHONE woke', 0, 1):
    note('the microphone brings no sound to the app: nothing after this would count')
    sys.exit(1)
adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
uid = app_uid()
note(f'uid {uid}, order {ORDER}, {MINUTES} min each, {SETTLE} s before')
seen_b = 0
for state_name in ORDER:
    seen_b += state_name == 'B'
    if not measure(state_name, MINUTES, uid, perf=state_name == 'B' and seen_b == 2):
        note(f'{state_name}: does not count, once more')
        measure(state_name, MINUTES, uid)
got, far = report.spread(report.load(OUT))
note(f'B {got} apart {far}')
if far is None or far > 0.15:
    note('B apart by more than 15 %: twice more, twice as long')
    for _ in range(2):
        measure('B', MINUTES * 2, uid)
adb('dumpsys battery reset')
