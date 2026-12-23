# THROWAWAY (task 2.1.171): what "Hey Autark" costs while the screen is off. dark.py <de|en> <voice folder> <out>
# ORDER: the states, one window each – A switch off, B on in a silent room, C on beside steady talk without the words, D on with the
# app's page and its bubble closed; behind the letter the build, the first or the second of NAMES (<name>.apk): both on this one phone, by turns. MINUTES a
# window lasts, SETTLE seconds before it, no window begins later than LAST minutes. The numbers: dark_report.py.
import base, random
from base import *
import dark_report as report

ORDER = os.environ.get('ORDER', 'A1 B1 B2 C1 C2 B2 B1 D1 D2').split()
LAST = float(os.environ.get('LAST', '225'))
BUILDS = dict(zip('12', os.environ.get('NAMES', 'tiny-ear quiet-dark').split()))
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
        self.stream = None
        self.first = 0.0  # when the first sample of the last played sound was due in the room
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
                if clip[2] and not clip[1]:
                    self.first = self.due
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
            self.due = due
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
            stream = self.stream = rpc.EmulatorControllerStub(channel).injectAudio.future(self.packets(self.run))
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

    def renew(self):
        """A new stream: what the emulator still holds of the old one – up to 90 s in run 51231569748 – is gone, so "seconds after the words" means something."""
        began, self.on = time.time(), False
        while self.stream and not self.stream.done() and time.time() < began + 100:
            time.sleep(0.1)  # the emulator takes one stream at a time, and plays out what it holds first
        drained = bool(self.stream and self.stream.done())
        if self.stream and not drained:
            self.stream.cancel()
        note(f'room: a new stream, the old one {"was through" if drained else "was cut off"} after {time.time() - began:.1f} s')
        self.on = True
        time.sleep(4)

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


built = '1'  # what the workflow installed


def use(build):
    """Puts the other build on the phone, over the one there: same key, same data. Compiled whole, as a phone does it by itself overnight."""
    global built
    if build == built:
        return
    unlock()
    since = time.time()
    base.room.on = True
    done = subprocess.run(['adb', 'install', '-r', '-g', BUILDS[build] + '.apk'], capture_output=True, text=True, timeout=300)
    note(f'{BUILDS[build]}: {(done.stdout + done.stderr).strip()[-160:]}, compiled: {compiled()}')
    built = build
    service = PKG + '/com.teydralab.autark.android.phoneuse.UseService'
    adb('settings delete secure enabled_accessibility_services'); time.sleep(2)
    unlock()
    adb('am start -W -n ' + APP); time.sleep(8)
    adb(f'settings put secure enabled_accessibility_services {service}'); adb('settings put secure accessibility_enabled 1')
    if not wait('PHONE linked', since, 40) or not wait('PHONE listening', since, 60):
        note(f'{BUILDS[build]}: does not listen after its install')


def compiled():
    return adb('cmd package compile -m speed -f ' + PKG, timeout=300).strip()[-60:]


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


def proof(enough=9, takes=4, fresh=False):
    """The words after the window, four times (or until heard `enough` times). For each: what the phone said, and how long after the end of
    "Hey Autark" – the end of its last loud sample as it was due in the room – its line reached the runner. The words go on after 0.25 s."""
    got = []
    for take in range(takes):
        if fresh:
            base.room.renew()
        hey = words(HEY[take % len(HEY)], take=take)
        ends = np.nonzero(np.abs(hey) > 0.05 * np.abs(hey).max())[0][-1] / RATE
        began = time.time()
        base.room.play(np.concatenate([hey, np.zeros(RATE // 4), words(NOTE, take=take)]))  # this very rendition: each synthesis has its own length
        woke = wait('PHONE woke', began, 8)
        got.append(dict(woke=woke and woke[1][6:], after=woke and round(woke[0] - (base.room.first + 0.3 + ends), 2)))
        if sum(bool(one['woke']) for one in got) >= enough:
            break
        if woke and not wait('PHONE listening', woke[0] + 0.5, 60):
            note('did not listen again after the words')
        time.sleep(12)
    return got


def flame(folder):
    """Best effort, after a window: where the listener's CPU goes (two minutes), and who wakes which of the app's threads (one minute)."""
    pid = adb('pidof ' + PKG).split()[0]
    root(f'simpleperf record -p {pid} -e cpu-clock -f 1000 --duration 120 -o /data/local/tmp/perf.data', timeout=200)
    save(folder, 'simpleperf.txt', root('simpleperf report -i /data/local/tmp/perf.data --sort comm,dso,symbol 2>&1 | head -140'))
    # the kernel's own record: "<who wakes>-<tid> … sched_waking: comm=<thread> pid=<tid>"; <idle> is a timer or an interrupt
    save(folder, 'wakers.txt', root(f'sh /data/local/tmp/wakers.sh {pid} 60', timeout=150))


number = 0


def measure(token, minutes, uid, perf=False):
    global number
    number += 1
    state_name, build = token
    folder = f'{OUT}/w-{number:02d}-{state_name}-{BUILDS[build]}'
    os.makedirs(folder)
    use(build)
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
    if on and not any('dark true' in (one['woke'] or '') for one in heard):
        why.append(f'did not hear the words after it: {heard}')
    facts = dict(state=state_name, build=BUILDS[build], uid=uid, minutes=minutes, began=began, ended=ended, valid=not why, why='; '.join(why), proof=heard, before=before, after=after,
                 room=dict(skipped=round(base.room.skipped - skipped, 1), breaks=base.room.breaks - breaks, left_out=[TALK[index] for index in sorted(BAD)]))
    save(folder, 'window.json', json.dumps(facts, ensure_ascii=False, indent=1))
    note(f'WINDOW {os.path.basename(folder)}: ' + json.dumps(facts, ensure_ascii=False))
    try:
        got = report.window(folder)
        note(f'WINDOW {os.path.basename(folder)}: app {got["groups"]["app"]["cpu"]:.1f} CPU s/h, {got["groups"]["app"]["wakes"]:.1f} wake-ups/s, parts {[round(one, 1) for one in got["parts"]]}')
    except Exception as broken:
        note(f'the report cannot read {folder}: {type(broken).__name__}: {broken}')
    if perf:
        time.sleep(5); flame(folder)
    return not why


def late():
    return time.time() - T0 > LAST * 60


def rig():
    """The phone is ready: the app linked and listening, the room's sound, a PIN. The app's uid."""
    global built
    base.start()
    for script in ('snap.sh', 'wakers.sh'):
        subprocess.run(['adb', 'push', 'probe/' + script, '/data/local/tmp/' + script], check=True)
    if 'uid=0' not in root('id'):
        note('no root on this image: nothing can be read'); sys.exit(1)
    base.room = Live()
    for index in range(len(TALK)):
        speech_of(index)
    for take in range(4):
        words(HEY[take % len(HEY)], take=take); words(NOTE, take=take)
    base.room.on = True
    time.sleep(6)
    note('before the first window, the phone open: ' + str(proof(1)))  # the stream reaches the app at all?
    if not wait('PHONE woke', 0, 1):
        note('the microphone brings no sound to the app: nothing after this would count')
        sys.exit(1)
    adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
    built = ''  # the first one is installed anew too: both builds come onto the phone the same way
    return app_uid()


def main():
    uid = rig()
    note(f'uid {uid}, order {ORDER}, {MINUTES} min each, {SETTLE} s before')
    looked = set()
    for token in ORDER:
        if late():
            note(f'{token}: no time left, not measured'); continue
        perf = token[0] == 'B' and token not in looked
        looked.add(token) if perf else None
        if not measure(token, MINUTES, uid, perf=perf) and not late():
            note(f'{token}: does not count, once more')
            measure(token, MINUTES, uid)
    far = {build: report.spread(report.load(OUT), 'B', build) for build in BUILDS.values()}
    note(f'B {far}')
    if any(one[1] is None or one[1] > 0.15 for one in far.values()):
        note('B apart by more than 15 %: one more of each while there is time')
        for token in ('B1', 'B2'):
            if not late():
                measure(token, MINUTES, uid)
    adb('dumpsys battery reset')


if __name__ == '__main__':
    main()
