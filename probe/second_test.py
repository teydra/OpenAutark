# THROWAWAY: runs every job of second.py against a pretended phone with a pretended clock: does each nap have time to begin before its
# call, how long does a job take, and does the table say WRONG for a phone that fails and void for a rig that does? python -I second_test.py
import importlib.util, os, re, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
OUT = tempfile.mkdtemp()
TICK = 0.02
EXPECTED = {k: int(v) for k, v in re.findall(r'^(HOLD|FIRST|PASSING|AFTER_HOLD|TRIAL) = (\d+)', open(HERE + '/nap.py', encoding='utf-8').read(), re.M)}
CHECK, SETTLE = 2, 5  # WakeLook.CHECK_MS and SETTLE
HOLD, FIRST, PASSING, AFTER_HOLD, TRIAL = (EXPECTED[k] for k in ('HOLD', 'FIRST', 'PASSING', 'AFTER_HOLD', 'TRIAL'))
FULL, NAP, TAKE, GONE = 'full', 'nap', 'take', 'gone'


class Phone:
    """As the first proof measured it: looks of 1.27 s every 5 s, a heard call 0.5 s after its end, 14 s until it listens again."""

    def __init__(self, **ill):
        self.t, self.log, self.recs, self.sounds, self.later, self.ill = 1000.0, [], [], [], [], ill
        self.state, self.soon, self.other, self.op, self.wakes, self.faults, self.pc = GONE, False, False, 'foreground', True, [], False
        self.lock, self.somebody, self.passed, self.poor, self.holds, self.built = 1000.0, 1000.0, 1000.0, False, [], False
        self.settle, self.check = SETTLE, 1000.0

    def say(self, text):
        self.log.append((self.t, 'autark', text))

    def shut(self):
        if self.recs and self.recs[-1][1] is None:
            self.recs[-1][1] = self.t

    def open(self):
        self.shut(); self.recs.append([self.t, None])

    def listen(self):
        self.state, self.somebody = FULL, self.t; self.open(); self.event()

    def event(self):
        """Something the app is told of: it looks at once and SETTLE times more (WakeLook)."""
        self.settle, self.check = SETTLE, self.t

    def looks(self):
        """TodoButton.followWake while it listens: a nap, or when it looks again. While the hold runs no nap is due, so the still phone's rare look finds its end."""
        if self.wakes or self.other:
            self.somebody = self.t
        kept = self.held(self.t) and not self.ill.get('old_nap')
        due = 1e12 if self.wakes or self.other or self.poor or kept else max(self.somebody + (self.soon or self.ill.get('first', FIRST)), self.passed + (self.soon or self.ill.get('passing', PASSING)))
        if self.t >= due:
            self.state, self.free, self.next = NAP, self.lock if self.ill.get('old_trial') else self.t, self.t + 5; self.shut()
        elif self.settle:
            self.settle -= 1; self.check = self.t + CHECK
        else:
            self.check = min(due, self.t + AFTER_HOLD)

    def then(self, after, what):
        self.later.append((self.t + after, what))

    def over(self, why):
        if self.state == NAP:
            self.say(f'Hey Autark: nap over ({why}): n looks'); self.state = FULL; self.event()
            self.passed = self.t if why in ('a sound', 'it was moved') else self.passed
            self.somebody = self.t if self.ill.get('all_somebody') else self.somebody
            if self.recs[-1][1] is not None:  # a look that hears something stays open
                self.open()

    def held(self, t):
        return any(a <= t < b for a, b in self.holds)

    def hold(self):
        self.holds.append((self.t, self.t + (self.ill.get('soon_hold', 7) if self.soon and not self.built else HOLD)))

    def locked(self):
        self.holds = [(a, min(b, self.t)) for a, b in self.holds]; self.hold()
        self.shut(); self.lock, self.poor, self.wakes = self.t, False, False; self.listen(); self.somebody += self.ill.get('opens', 0)

    def tick(self):
        self.t = round(self.t + TICK, 3)
        due = [w for w in self.later if w[0] <= self.t]
        self.later = [w for w in self.later if w[0] > self.t]
        for _, what in due:
            what()
        if self.state != GONE and int(self.t * 50) % 25 == 0 and any(a <= self.t <= b for a, b in self.ill.get('faults', ())):
            self.faults.append((self.t, 'error'))
        if self.state == FULL:
            if self.t >= self.check:
                self.looks()
        elif self.state == NAP:
            if self.t >= self.next:
                self.next += 5
                if self.other or self.held(self.t) and not self.ill.get('old_nap'):
                    return self.over('the phone is not alone')
                if self.t - self.free >= TRIAL:
                    self.poor = True
                    return self.over('this phone does not sleep between the looks, so it naps no more')
                if self.recs[-1][1] is not None:
                    self.open(); self.look = self.t + 1.27
            if self.recs[-1][1] is None and self.t >= self.look:
                if any(a < self.t and b > self.recs[-1][0] + 0.2 for a, b, _ in self.sounds[-3:]):
                    self.over('a sound')
                else:
                    self.shut()
        for one in self.sounds[-3:]:
            if one[2] == 'new' and self.t >= one[1]:
                one[2] = 'judged'
                mic = self.recs[-1]
                if mic[1] is None and mic[0] <= one[0] + 0.05 and self.state in (FULL, NAP) and self.op == 'foreground' and not self.other and not self.ill.get('deaf', lambda p: False)(self):
                    self.then(0.5, self.heard)

    def heard(self):
        self.say('Hey Autark: the words were heard; the net ran'); self.state = TAKE
        self.then(2, self.shut)

        def back():
            self.listen(); self.say('Hey Autark: listening, and what is said is kept')
        self.then(14, back)


def run(job, result=None, played=None, **ill):
    sys.modules.pop('rig', None)  # its table begins empty
    spec = importlib.util.spec_from_file_location('second_' + job, HERE + '/second.py')
    s = importlib.util.module_from_spec(spec); spec.loader.exec_module(s)
    p = Phone(**ill); s.HAL = p.faults

    def pause(seconds):
        end = p.t + max(seconds, TICK)
        while p.t < end - 1e-6:
            p.tick()

    def logged(pattern, since, until=1e12):
        return [(a, x) for a, _, x in p.log if since <= a <= until and re.search(pattern, x)]

    def wait(pattern, since, seconds, nap=0.05):
        end = p.t + seconds
        while True:
            hits = logged(pattern, since)
            if hits or p.t > end:
                return hits[0] if hits else None
            pause(nap)

    def renewed():
        p.shut(); p.state = GONE; p.later.clear(); pause(12)
        if p.soon:
            p.say(f'TestNap: naps after {p.soon} s')
        if p.pc:
            p.say('TestLink: the PC is there')
            p.say('TestStep ui_tree: begins'); p.say('TestStep ui_tree: done {}')  # stale pair before the cursor
        pause(4); p.locked(); at = p.t; pause(2.5)
        return at

    def recordings(since=0):
        return [list(r) for r in p.recs[-400:] if r[1] is None or r[1] >= since]

    def rested(name, since, seconds=450):
        end = p.t + seconds
        while p.t < end:  # nap.py's nap(): two looks have to be over
            rows = recordings(since)
            for i in range(len(rows) - 2):
                f = rows[i + 1:i + 3]
                if all(r[1] for r in rows[i:i + 3]) and all(r[1] - r[0] < 3.5 for r in f) and all(3 < b[0] - a[1] < 9 for a, b in zip(rows[i:], f)) and not logged('nap over', rows[i][1]):
                    return rows[i][1]
            pause(3)
        return None

    def next_look():
        if ill.get('stale_wake'):
            # Already in the buffer, even with a stamp later than the next trigger.
            p.log.append((p.t + 12, 'PowerManagerService', 'Waking up from Asleep (reason=WAKE_REASON_WAKE_KEY)'))
        at = [r[0] for r in recordings(p.t - 45) if (r[1] or p.t) - r[0] < 8][-1]
        while at < p.t + 3:
            at += 5
        return at, 5

    def skew():
        return ill.get('skew', 0) if p.soon else 0

    def play(path, at=None):
        if at is not None:
            delay = ill.get('delays', {}).get(len(played) + 1, 0) if played is not None else 0
            pause(max(0, at - skew() + delay - 0.1 - p.t))
        pause(0.1); began = p.t; p.sounds.append([began, began + 1.0, 'new']); pause(1.3)
        if job == 'E2' and played is not None and 'stopped' in p.ill:
            played.append((path, began - p.ill['stopped']))
        if job != 'E2' and played is not None and at is not None:
            played.append((path, began))
            if len(played) == p.ill.get('spoil'):
                p.faults.append((began, 'error'))
        return began + skew(), began + 1.0 + skew()

    def lines_of(name):
        if name == 'bridge.txt':
            return [f'x phone {t:.3f} {word}' for a, b in p.recs for t, word in ((a, 'OPEN'), (b, 'SHUT')) if t]
        if name == 'handed.txt':
            return [] if p.ill.get('starved') else [f'blocks 1 {a + skew() + i * 0.02 + 0.01:.3f}' for a, b, _ in p.sounds for i in range(-5, 60)]
        if p.ill.get('no_samples'):
            return []
        out, t = [], p.lock
        while t < p.t:
            out += [f'S {t:.3f}'] + (["PARTIAL_WAKE_LOCK 'autark:phone-use'"] if p.held(t) else []) + [f'M {t:.3f}', f'E {t:.3f}']; t += 0.6
        return out

    def sh(command):
        if command.startswith('id -u;'):
            return p.ill.get('identity', '0\n1\n')
        if '> files/soon' in command:
            p.soon = int(re.search(r"printf '%(\d+)s'", command)[1])
        if 'files/holds' in command:
            p.built = 'touch' in command
        if 'rm -f files/soon' in command:
            p.soon = False
        if 'appops get' in command:
            return f'Uid mode: RECORD_AUDIO: {p.op}\nRECORD_AUDIO: allow'
        if 'appops set' in command and not p.ill.get('no_appops'):
            p.op = command.split('RECORD_AUDIO ')[1].split()[0]
            if p.op == 'ignore':
                p.then(6, lambda: p.over('a sound'))
        pause(0.1)
        return ''

    def woken(way):
        if not p.ill.get('sleeps_on'):
            p.wakes = True; p.then(ill.get('opens_after', 0.1) if way != 'tilt' else 0.3, lambda: p.over('the phone is not alone'))

    screen = 0

    def press(key):
        nonlocal screen
        screen += key == 224
        reason = 'WAKE_REASON_WAKE_KEY' if key == 224 else 'WAKE_REASON_POWER_BUTTON'
        line = f'Waking up from Asleep (uid=1000, reason={reason}, details=android.policy:KEY)...'
        if key == 224 and screen in ill.get('missing', ()):
            p.say(line)  # right words, wrong tag
            p.log.append((p.t, 'PowerManagerService', line.replace(reason, 'WAKE_REASON_POWER_BUTTON')))
            return

        def wake():
            p.log.append((p.t, 'PowerManagerService', line))
            woken('key')
        if ill.get('fast_key'):
            wake()
        else:
            p.then(0.5, wake)

    def emu(*args):
        pause(0.1)
        if args[-1].startswith('0.9'):
            p.ill.get('unmoved') or p.then(0.3, lambda: p.over('it was moved'))
        else:
            woken('tilt')
        return 'OK'

    def hum():
        p.sounds.append([p.t + 0.1, p.t + 7.1, 'judged']); pause(7.3)
        return p.t - 7.2, p.t - 0.2

    def poll():
        pause(0.1)
        if p.ill.get('bad_after') and 'stopped' in p.ill:
            return ''
        rows = ['RecordActivityMonitor dump time: 6:22:15 AM']
        if p.other or p.ill.get('stale') or p.ill.get('lingers') and 'stopped' in p.ill:
            swapped = p.ill.get('switch') and p.t > p.ill['started'] + 10
            session = 961 if swapped or (p.ill.get('new_id') and 'stopped' in p.ill) else 457
            uid, package = ('2000', 'com.android.shell') if p.ill.get('shell') else ('0', '')
            rows.extend([f'riid 887; active? {p.ill.get("active", "true")}',
                         f'  session:{session} -- source client={p.ill.get("source", "VOICE_COMMUNICATION")}, dev=2ch 48000Hz ENCODING_PCM_16BIT'
                         f' -- uid:{uid} -- patch:256 -- pack:{package} -- format client=2ch 48000Hz ENCODING_PCM_16BIT, dev=2ch 48000Hz ENCODING_PCM_16BIT'
                         f' -- silenced:{p.ill.get("silenced", "false")} -- effects client=, dev='])
        if p.recs and p.recs[-1][1] is None:
            rows.extend(['riid 895; active? true', '  session:985 -- source client=VOICE_RECOGNITION, dev=1ch -- uid:10216 -- pack:app -- silenced:false --'])
        return '\n'.join(rows + ['', '', 'Events log: recording activity received by AudioService'])

    def recorder():
        p.other = True; p.ill['started'] = p.t

        def stop():
            def released():
                p.other = False; p.ill['stopped'] = p.t; p.event()
            p.then(p.ill.get('stop_delay', 0), released)
        return stop, lambda: p.other and not p.ill.get('exited')

    def step(what):
        if what['op'] == 'ui_tree':
            p.hold() if not p.ill.get('no_renewal') else None
            p.ill.get('silent') or p.event()
            when = p.t - 0.025  # both lines can precede the host's estimate of send time
            if p.ill.get('renewal') != 'orphan':
                p.log.append((when, 'autark', 'TestStep ui_tree: begins'))
            if p.ill.get('renewal') != 'missing':
                status = 'refused' if p.ill.get('renewal') == 'refused' else 'done'
                p.log.append((when + 0.012, 'autark', f'TestStep ui_tree: {status} {{}}'))
        if what['op'] == 'key':
            p.say('TestStep key: begins'); p.then(1, lambda: p.say('TestStep key: done {}')); p.then(p.ill.get('agent_after', 2), lambda: p.over('the phone is not alone'))

    said = []
    tools = dict(now=lambda: p.t + skew(), pause=pause, note=lambda x: said.append(f'{p.t - 1000:7.1f} {x}'), keep=(result if result is not None else {}).update, sh=sh, emu=emu, poll=poll, LOG=p.log,
                 recordings=recordings, logged=logged, wait=wait, ours=lambda *a: [], monitor=lambda: ['com.android.shell records'], rested=rested, renewed=renewed,
                 words=lambda take: (take, ill.get('lengths', {}).get(take, 1.0)), play=play, next_look=next_look, deaf_or_not=lambda *a: None, pc=lambda: setattr(p, 'pc', True), PKG='app', OUT=OUT, JOB=job, SURE=[], **EXPECTED,
                 sounded=lambda a, b: True, lines_of=lines_of, lines_at=lines_of, clock=lambda: 0.0, sampler=lambda name: lambda: None, recorder=recorder, step=step,
                 hum=hum, press=press, offset=lambda: (0.008, -skew() + ill.get('residual', 0)))
    s.load(tools); s.END[0] = 1000 + s.LIMIT
    pause(4); renewed(); pause(6); s.run(job)
    rows = s.rules.ROWS
    return rows, {w: sum(r[4] == w for r in rows) for w in ('right', 'WRONG', 'void')}, (p.t - 1000) / 60, said


FAILED = 0


def check(name, good, rows, said):
    global FAILED
    print('ok    ' if good else 'FAILED', name, flush=True)
    FAILED += not good
    if not good or '-v' in sys.argv:
        print('\n'.join('        ' + ' | '.join(str(c)[:170] for c in r) for r in rows))
    if not good:
        print('\n'.join(said[-12:]))


def of(rows, point, word):
    return any(r[0].startswith(point) and r[4] == word for r in rows)


for job in ('E1', 'E2', 'E3', 'E4', 'E5', 'E6'):
    rows, n, minutes, said = run(job)
    check(f'{job}, a phone and a rig without fault: {n}, {minutes:.1f} min', not n['WRONG'] and not n['void'] and minutes < 55, rows, said)
    rows, n, minutes, said = run(job, faults=[(a, a + 12) for a in range(1300, 5000, 407)])
    check(f'{job}, the microphone fails for 12 s about every 7 min: {n}, {minutes:.1f} min', not n['WRONG'] and minutes < 61, rows, said)
rows, n, m, said = run('E6', all_somebody=True)
check(f'E6, a small movement counts as somebody: {n}', of(rows, '8a it is moved a little, then', 'WRONG'), rows, said)
rows, n, m, said = run('E6', passing=120)
check(f'E6, after two minutes it naps again: {n}', of(rows, '8a it is moved a little, then', 'WRONG') and of(rows, '8b a sound, then', 'WRONG'), rows, said)
rows, n, m, said = run('E6', unmoved=True)
check(f'E6, a small movement ends no nap: {n}', of(rows, '8a', 'WRONG'), rows, said)
rows, n, m, said = run('E1', opens=40)
check(f'E1, the microphone gives sound only 40 s after the lock: {n}', not n['WRONG'] and not n['void'], rows, said)
rows, n, m, said = run('E1', first=900)
check(f'E1, it naps after 15 minutes: {n}', of(rows, '1b', 'WRONG'), rows, said)
rows, n, m, said = run('E1', first=2400)
check(f'E1, it naps only after 40 minutes: {n}', of(rows, '1 ', 'WRONG'), rows, said)
rows, n, m, said = run('E1', old_trial=True)
check(f'E1, a trial that runs from the lock on: {n}', of(rows, '1', 'WRONG'), rows, said)
played = []
rows, n, m, said = run('E2', played=played, stop_delay=2)
check('E2, rooted emulator: voice 8 s from actual release and same control, three fast renewals despite drift',
      len(played) >= 2 and 8 <= played[0][1] <= 8.5 and played[0][0] == played[1][0]
      and of(rows, '3 another app has the microphone, control', 'right') and of(rows, '7a', 'right'), rows, said)
rows, n, m, said = run('E2', shell=True, identity='2000 1')
check('E2, Android shell recorder', of(rows, '3 another app has the microphone, control', 'right'), rows, said)
for ill in [dict(stale=True), dict(silenced='true'), dict(active='false'), dict(identity='0 0'), dict(identity='2000 1'),
            dict(source='MIC'), dict(exited=True), dict(lingers=True), dict(lingers=True, new_id=True), dict(bad_after=True), dict(switch=True)]:
    rows, n, m, said = run('E2', **ill)
    check(f'E2, no proof of recording and release: {ill}', of(rows, '3 ', 'void') and not of(rows, '3 ', 'right'), rows, said)
rows, n, m, said = run('E2', deaf=lambda p: p.t < p.ill.get('stopped', 0) + 12)
check('E2, missed recovery cannot be replaced by a later passing control',
      of(rows, '3 ', 'WRONG') and of(rows, '3 another app has the microphone, control', 'right'), rows, said)
for ill in [dict(renewal='refused'), dict(renewal='missing'), dict(renewal='orphan'), dict(no_samples=True)]:
    rows, n, m, said = run('E2', **ill)
    check(f'E2, stale step or invalid evidence: {ill}', of(rows, '7', 'void') and not of(rows, '7a', 'right'), rows, said)
rows, n, m, said = run('E2', no_renewal=True)
check('E2, successful steps but no renewal', of(rows, '7a', 'WRONG'), rows, said)
rows, n, m, said = run('E2', old_nap=True)
check(f'E2, the old rule: {n}', of(rows, '7b', 'WRONG'), rows, said)
rows, n, m, said = run('E2', old_trial=True)
check(f'E2, a trial that runs under the renewed hold: {n}', of(rows, '7', 'WRONG'), rows, said)
rows, n, m, said = run('E2', silent=True)
check(f'E2, the looks are not told of a step: {n}', not n['WRONG'] and not n['void'], rows, said)
rows, n, m, said = run('E3', soon_hold=15)
check(f'E3, sped up with a hold longer than the looks after the lock: {n}', n['void'] and not n['right'], rows, said)
rows, n, m, said = run('E2', no_renewal=True)
check(f'E2, a step does not renew the hold: {n}', of(rows, '7a', 'WRONG'), rows, said)
rows, n, m, said = run('E2', deaf=lambda p: 'stopped' in p.ill and p.t < p.ill['stopped'] + 60)
check(f'E2, deaf after the other app: {n}', of(rows, '3', 'WRONG'), rows, said)
rows, n, m, said = run('E2', agent_after=9)
check(f'E2, the nap goes on for 9 s under an agent: {n}', of(rows, '5', 'WRONG'), rows, said)
rows, n, m, said = run('E2', no_appops=True)
check(f'E2, Android does not take the refusal: {n}', of(rows, '6', 'void') and not n['WRONG'], rows, said)
rows, n, m, said = run('E4', sleeps_on=True)
check(f'E4, the nap goes on although somebody woke the phone: {n}, {m:.1f} min', n['WRONG'] > 6, rows, said)
result, played = {}, []
rows, n, m, said = run('E4', result=result, played=played, stale_wake=True, fast_key=True, skew=0.132, residual=0.032, opens_after=0.02)
check('E4, fresh key precedes even corrected send time; nap over and recording also precede it',
      len(played) == 18 and n['right'] == 19 and result['wake_timing']['within 50 ms'] == [18, 18]
      and sum('trigger ' in x and 'Waking up' in x and 'Hey Autark: nap over' in x for x in said) == 12
      and sum('the microphone open +0.020 s' in r[2] for r in rows) == 12, rows, said)
result, played = {}, []
rows, n, m, said = run('E4', result=result, played=played, stale_wake=True, missing=(1, 7, 8))
check('E4, stale, wrong-tag and wrong-reason wakes never prompt a play; six partial cells do not pass',
      len(played) == 17 and result['after_waking']['screen key 0.3 s'] == [2, 2]
      and of(rows, '2 in all', 'void'), rows, said)
played = []
rows, n, m, said = run('E4', played=played, missing=range(1, 20), deaf=lambda p: p.soon)
check('E4, an entire missing action cannot hide a valid miss',
      len(played) == 12 and of(rows, '2 power button', 'WRONG') and of(rows, '2 in all', 'WRONG'), rows, said)
result, played = {}, []
rows, n, m, said = run('E4', result=result, played=played, delays={1: -0.14, 2: 0.14}, spoil=3, deaf=lambda p: p.soon and len(p.sounds) == 6)
check('E4, early miss stays wrong, late hit distinct, HAL veto retried with same voice',
      result['wake_timing'] == {'early': [0, 1], 'within 50 ms': [16, 16], 'late': [1, 1]}
      and of(rows, '2 in all', 'WRONG') and len(played) == 19 and played[2][0] == played[-1][0]
      and n['void'] == 1, rows, said)
# E3: the same three short control clips as run 51640201493. Inspect actual plays, not just row labels.
result, played = {}, []
rows, n, m, said = run('E3', result=result, played=played, lengths={1: 1.4, 2: 1.5})
pairs = [(a, b, round(end - start)) for (a, start), (b, end) in zip(played[::2], played[1::2])]
check('E3, each voice at every gap, same clip both times',
      sorted(pairs) == [(t, t, gap) for t in (0, 3, 4) for gap in range(2, 8)] and len(played) == 36, rows, said)
check('E3, first calls between looks separate from the repeats',
      result['first_calls'] == {gap: [0, 3] for gap in range(2, 8)}
      and result['repeats'] == {gap: [3 if gap == 3 else 0, 3] for gap in range(2, 8)}, rows, said)

result, played = {}, []
rows, n, m, said = run('E3', result=result, played=played, spoil=12)  # first 7 s repeat, beyond the first call's fault window
check('E3, only the spoiled pair retried; neither first-pass count is rewritten',
      len(played) == 38 and played[-1][0] == played[11][0] and n['void'] == 1
      and result['first_calls'][7] == [0, 3] and result['repeats_before_retries'][7] == [0, 2]
      and result['repeats'][7] == [0, 3] and of(rows, '4 in all', 'right'), rows, said)
result = {}
rows, n, m, said = run('E3', result=result, deaf=lambda p: not p.soon and len(p.sounds) <= 3)
check('E3, two passing controls cannot stand in for three',
      result['repeat_voices'] == [3, 4] and of(rows, '4 in all', 'void'), rows, said)
rows, n, m, said = run('E3', deaf=lambda p: p.soon)
check('E3, three fully covered repeats missed cannot make a right summary',
      of(rows, '4 repeat 3 s', 'WRONG') and of(rows, '4 in all', 'WRONG'), rows, said)
rows, n, m, said = run('E3', starved=True)
check(f'E3, the bridge hands in nothing: {n}', not n['WRONG'] and n['void'], rows, said)
print('failed:', FAILED)
sys.exit(bool(FAILED))
