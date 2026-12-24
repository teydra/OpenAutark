# THROWAWAY: does the driver (spoken.py) say a sentence again for the right reason? A made-up phone, microphone and clock stand in for
# base.py: python probe/drive_check.py – needs neither an emulator nor numpy.
import atexit, io, json, os, re, shutil, sys, tempfile, types

folder = tempfile.mkdtemp(prefix='vb-drive-')
atexit.register(shutil.rmtree, folder, True)
clock = [1000.0]
events, played, asked = [], [], []
plan = []  # what comes of each clip but the control's: 'hears', 'deaf', 'stuck', 'fails', 'back', 'lost'
health = dict(control=True, fails=0, broken=0, out=True)  # out: the bubble is; put away, the phone does not listen (Hotword, 23.12.2026)


def now():
    return clock[0]


def later(seconds):
    clock[0] += max(seconds, 0.001)


def add(after, *some):
    events.extend((now() + after + n / 100, line) for n, line in enumerate(some))


class Room:
    host, fault = False, ''

    def play(self, sound):
        self.fault = ''
        control = sound.endswith(' Stopp.')
        what = ('hears' if health['control'] else 'deaf') if control else plan.pop(0)
        if not control:
            played.append((what, sound))
        later(3)
        if not health['out']:
            what = 'deaf'
        if what == 'stuck':
            self.fault = 'the sound stuck in the emulator'
        elif what == 'fails':
            health['fails'] = 90
        elif what == 'back':
            add(1, 'PHONE woke, dark true', 'HEARD ' + json.dumps(dict(text='Hallo zusammen', hint='es', ms=500)), 'PHONE wake wrong', 'PHONE listening, dark true')
        elif what == 'lost':
            add(1, 'PHONE woke, dark true', 'RIG /read 530 from the tunnel', 'PHONE says: I did not understand that.', 'PHONE listening, dark true')
        elif what == 'hears' and control:
            add(0.2, 'PHONE woke, dark true', 'HEARD ' + json.dumps(dict(text='Hey Autark, stopp.', hint='de', ms=500)), 'READ {"kind":"stop"}', 'PHONE says: Stopped.', 'PHONE listening, dark true')
        elif what == 'hears':
            add(1, 'PHONE woke, dark true', 'SOUND {"fileId":"f","seconds":2}', 'CALL voice.transcribe {"fileId":"f"}', 'HEARD ' + json.dumps(dict(text='Hey Autark. Llama a Thomas.', hint='es', ms=500)),
                'CALL calls.said {"words":"Llama a Thomas."}', 'MODEL ' + json.dumps(dict(want='call', place='thomas', sure=0.9, ms=900)), 'READ {"kind":"call"}', 'PHONE page: call #/chat/thomas?call=1', 'PHONE listening, dark true')
        return now() - 0.6

    def trouble(self, seconds=3):
        return self.fault

    def late(self):
        return None if self.fault else 0.5

    def close(self):
        pass


def lines(since):
    return [(at, line) for at, line in sorted(events) if since <= at <= now()]


def wait(pattern, since, seconds):
    until = now() + seconds
    while now() < until:
        for at, line in lines(since):
            if re.search(pattern, line):
                return at, line
        later(0.15)
    return None


def listening(since, seconds=30):
    at = [line for _, line in lines(0) if re.search('PHONE (listening|listener stopped|woke)', line)]
    return bool(at and 'listening' in at[-1]) or wait('PHONE listening', since, seconds) is not None


def adb(*args, timeout=60):
    if args[0].startswith('date'):
        return f'{now():.6f}\n'
    if args[0].startswith('logcat') and '-T' in args[0]:
        since = float(re.search(r'-T (\S+)', args[0])[1])
        assert since > 999, 'the phone\'s time was not read'
        n = health['fails'] or health['broken']
        health['fails'] = 0
        return f'{n}\n'
    return ''


def tell(**what):
    asked.append(what)
    if what['cmd'] == 'locked':
        if health['out'] or not what['on']:
            add(0.1, 'PHONE listening, dark true' if what['on'] else 'PHONE listener stopped')
        if what['on'] and health['broken']:
            health['broken'] -= 45
    if what['cmd'] == 'bubble':
        health['out'] = what['on']
        add(0.1, *(['CALL todos.speechLanguage {}', 'PHONE listening, dark true'] if what['on'] else ['PHONE listener stopped']))


base = types.ModuleType('base')
said = io.StringIO()
state = lambda: dict(screen='Asleep', keyguard='true', front='x', doze='ACTIVE')
base.__dict__.update(json=json, os=os, re=re, sys=sys, time=types.SimpleNamespace(time=now, sleep=later), HEY=['Hey', 'Hey2', 'Hey3'], RATE=16000, VOICE='', OUT=folder, T0=0.0, voice='kerstin', results=[],
                     room=Room(), lines=lines, wait=wait, listening=listening, adb=adb, tell=tell, state=state, lock=state, unlock=state, start=lambda: add(0, 'PHONE listening, dark true'),
                     note=lambda line: said.write(line + '\n'), PiperVoice=None, np=None, resample_poly=None, SynthesisConfig=None)
sys.modules['base'] = base
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
sets = folder + '/set.json'
json.dump([dict(lang='es', words='Llama a Thomas.', want='call', to='thomas')], open(sets, 'w', encoding='utf8'))
source = open(here + '/spoken.py', encoding='utf8').read()
first, second = source.split('\nbase.start()\n')


class Sound(str):
    def __len__(self):
        return 32000


bad = 0


def run(name, steps, want, says=None, **how):
    """want: (verdict, what became of every take)"""
    global bad
    events.clear(); played.clear(); asked.clear(); base.results.clear(); said.truncate(0); said.seek(0)
    plan[:] = steps
    health.update(dict(control=True, fails=0, broken=0, out=True), **how)
    base.room.host = False
    sys.argv = ['spoken.py', 'de', '', folder, sets, 'es']
    world = {'__name__': 'spoken'}
    exec(compile(first, 'spoken.py', 'exec'), world)
    world.update(spoken=lambda who, text, *more: Sound(text), mouth=lambda lang: 'davefx')
    world['clip'] = lambda case, take: (f'form {take + 1}', Sound(f'{take + 1}'))
    try:
        exec(compile('base.start()\n' + second, 'spoken.py', 'exec'), world)
    except SystemExit:
        pass
    row = base.results[0] if base.results else dict(verdict='no row', takes=[])
    got = (row['verdict'], [one['outcome'].removeprefix('the rig: ') for one in row['takes']])
    right = got == want and not plan and (says is None or says(row))
    bad += not right
    print(('ok   ' if right else 'BAD  ') + name + ('' if right else f': {got}, left {plan}\n{said.getvalue()}'))


takes = lambda row: [one[1] for one in played]
run('heard at once', ['hears'], ('right', ['heard']), lambda row: row['parts'] is not None and row['takes'][0]['heard'] == ['Hey Autark. Llama a Thomas.'] and row['takes'][0]['late'] == 0.5)
run('a stuck sound is said again and uses up no take', ['stuck', 'stuck', 'hears'], ('right', ['the sound stuck in the emulator'] * 2 + ['heard']), lambda row: takes(row) == ['1', '1', '1'])
run('so is a sound device that failed', ['fails', 'deaf', 'hears'], ('right', ['the emulator\'s microphone failed 90 times', 'not heard', 'heard']), lambda row: takes(row) == ['1', '1', '2'])
run('never once in: the rig, not the phone', ['stuck'] * 6, ('rig', ['the sound stuck in the emulator'] * 6))
run('five times unheard, and the microphone lives: not heard', ['deaf'] * 5, ('not heard', ['not heard'] * 5), lambda row: takes(row) == list('12345'))
run('taken back, then heard; its words are kept', ['back', 'hears'], ('right', ['taken back', 'heard']), lambda row: row['takes'][0]['heard'] == ['Hallo zusammen'])
run('a request the tunnel lost is said again', ['lost', 'hears'], ('right', ['it lost a request', 'heard']), lambda row: takes(row) == ['1', '1'])
run('lost three times: the rig', ['lost'] * 3, ('rig', ['it lost a request'] * 2 + ['heard']))
run('a device that fails before the take is let go of first', ['hears'], ('right', ['heard']), lambda row: [one['on'] for one in asked if one['cmd'] == 'locked'][:2] == [False, True], broken=90)
print(f'{bad} BAD' if bad else 'the driver stands')
sys.exit(1 if bad else 0)
