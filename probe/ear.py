# THROWAWAY: an order in the middle of talk, with the live ear on and off (task 8.1.20). Arguments as for spoken.py.
# Each case is one breath: the name, some sentences, the order, and in some cases talk that goes on, or a television under all of it.
# What counts is what the phone did and how long after the order's last sound. The same sound is played with the ear on and off.
import threading
import base, score, spoken
from base import *
from spoken import LANGS, RIG, broken, ears, form_of, mouth, ready, speaks
from spoken import spoken as voiced

SAID = json.load(open(sys.argv[4], encoding='utf8'))
ROUNDS = json.load(open('probe/run.json', encoding='utf8')).get('rounds', 1)
KEEP = re.compile(r'^(PHONE (?!page: (?!call))|HEARD |ALONE |MODEL |NAMED |READ |RIG |WARN |REFUSED |AT |CALL (tasks\.addLine|messages\.send|calls\.said|calls\.named) )')
UNLOCK = r'PHONE (says|shown|tells).*(Entsperr|Unlock)'
JOINT, TAIL, LEAD = 0.15, 25, 1.0  # s: before the talk that goes on; of television after the last word; of the name before the television
TRIES = 5
# name: what is said before, the order, whether talk goes on, dB the television is under the voice, what should happen
CASES = [
    dict(name='call', before='talk', order='call', want='thomas'),
    dict(name='call, talk goes on', before='talk', order='call', after=True, want='thomas'),
    dict(name='call, tv -10 dB', before='talk', order='call', tv=10, want='thomas'),
    dict(name='call, tv -5 dB', before='talk', order='call', tv=5, want='thomas'),
    dict(name='join, tv -10 dB', before='talk', order='join', tv=10, want='monday'),
    dict(name='word only', before='word', want=None),
    dict(name='word only, tv -10 dB', before='word', tv=10, want=None),
    dict(name='dictation', before='plain', want=None),
    dict(name='dictation, tv -10 dB', before='plain', tv=10, want=None),
    dict(name='locked: call, tv -10 dB', before='talk', order='call', tv=10, want='thomas', locked=True),
    # The person goes on himself. The order comes first and a breath follows it, so the first look falls right behind it: the dangerous moment.
    dict(name='own: changes his mind', order='call', after='mind', gap=0.7, want=None, may='clara'),
    dict(name='own: takes it back', order='call', after='back', gap=0.7, want=None),
    dict(name='own: tells about a call', order='told', after='told2', gap=0.7, want=None),
    dict(name='own: a condition follows', order='call', after='when', gap=0.7, want=None),
    dict(name='own: a real order', order='call', after='after', gap=0.7, want='thomas'),
]
ONLY = json.load(open('probe/run.json', encoding='utf8')).get('cases')
PARTS = json.load(open('probe/run.json', encoding='utf8')).get('parts')  # one list of cases a job, so that one emulator has less to live through
if PARTS:
    ONLY = PARTS[int(os.environ['JOB'])]
CASES = [case for case in CASES if not ONLY or case['name'] in ONLY]
assert CASES, 'no such case'
TV = {}


def television(lang, long, under):
    """This many samples of somebody else's voice, so many dB under the speaker's."""
    if lang not in TV:
        TV[lang] = voiced(PiperVoice.load(f'{VOICE}/tv-{lang}.onnx'), SAID[lang]['tv'], 0, 1.0)
    sound = TV[lang]
    while len(sound) < long:
        sound = np.concatenate([sound, np.zeros(int(0.4 * RATE)), TV[lang]])
    return sound[:long] * 10 ** (-under / 20)


def sound_of(case, take):
    """(the sound, seconds of it that come after the last word that counts)"""
    texts, lang = SAID[case['lang']], case['lang']
    said = ' '.join([form_of(lang, take), *([texts[case['before']]] if case.get('before') else []), *([texts[case['order']]] if case.get('order') else [])])
    mine = voiced(mouth(lang), said, take, 1.0 + 0.05 * (take % 3))
    rest = np.zeros(0)
    if case.get('after'):
        rest = np.concatenate([np.zeros(int(case.get('gap', JOINT) * RATE)), voiced(mouth(lang), texts['after' if case['after'] is True else case['after']], take)])
    if case.get('tv'):
        rest = np.concatenate([rest, np.zeros(TAIL * RATE)])
    whole = np.concatenate([mine, rest])
    if case.get('tv'):
        at = int(LEAD * RATE)
        whole[at:] += television(lang, len(whole) - at, case['tv'])
    return np.clip(whole, -32000, 32000), len(rest) / RATE


LITER = ['as it is', 'no animations', '540x1200 210', '270x600 105']  # from unclear.py: what the lit phone draws, less and less


def recovers(seconds=50):
    """After the phone played a sound, the emulator's sound device often fails in both directions, until the app opens the microphone anew
    (15 to 30 s; rig 2, every one of the long failures began there). That is no reason to draw less."""
    until = time.time() + seconds
    while time.time() < until:
        began = spoken.clock()
        time.sleep(4)
        if not broken(began):
            return True
    return False


def fails_until(there, began, until):
    """How often the sound device failed from the take's start to that moment; `there` and `began` are the same moment, on the phone's clock
    and on this one. What fails after the phone has acted changes nothing about when it acted."""
    said = adb(f"logcat -d -v epoch -T {there} | grep 'pcmRead.*failure'")
    limit = float(there) + until - began
    return sum(float(one) <= limit for one in re.findall(r'^\s*(\d+\.\d+)', said, re.M))


def acted(began):
    """When the phone did something that settles the row: a call, or the request to unlock it. None when it did neither."""
    said = lines(began)
    at = [when for when, line in said if re.search(UNLOCK, line)] + [one['at'] for one in score.deeds(said) if one['kind'] == 'call']
    return min(at) if at else None


def there_still():
    """Rig 2 went on for half an hour after its emulator had died; every row of that was empty."""
    return any(adb('echo here').strip() == 'here' for _ in range(3))


def lit_hears():
    recovers()
    while LITER:
        listening(time.time() - 1, 40)
        time.sleep(2)
        began = spoken.clock()
        time.sleep(6)
        fails = broken(began)
        note(f'lit, {LITER[0]}: the microphone failed {fails} times in 6 s')
        if not fails:
            return True
        LITER.pop(0)
        if LITER and LITER[0] == 'no animations':
            for one in ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'):
                adb(f'settings put global {one} 0')
        elif LITER:
            size, density = LITER[0].split()
            adb(f'wm size {size}'); adb(f'wm density {density}'); time.sleep(3)
    return False


def prepare(case):
    since = time.time()
    tell(cmd='ear', on=case['ear'])
    if not wait('PHONE ear switch', since, 8):
        note('the phone did not take the switch')
    if case.get('locked'):
        return ready()
    now = state()
    if now['keyguard'] == 'true' or now['screen'] != 'Awake':
        unlock()
    adb('input keyevent 3')
    time.sleep(2)
    lit_hears()
    return state()


def attempt(case, take):
    sound, rest = sound_of(case, take)
    before = prepare(case)
    there, began, played = spoken.clock(), time.time(), {}
    playing = threading.Thread(target=lambda: played.update(end=base.room.play(sound)), daemon=True)
    playing.start()
    got = dict(take=take + 1, before=before, seconds=round(len(sound) / RATE, 1), events=[])
    woke = wait('PHONE woke', began, 12)
    if woke and case.get('locked') and case['want']:
        asks = wait(UNLOCK, woke[0], len(sound) / RATE + 45)
        if asks:
            time.sleep(4)
            got['asks'], got['early'] = asks[0], wait('PHONE page: call #', began, 0.2) is not None
            opened = time.time()
            unlock()
            called = wait('PHONE page: call #', opened - 1, 30)
            got['call_after'] = called and round(called[0] - opened, 1)
    playing.join(len(sound) / RATE + 40)
    if 'end' not in played:
        return dict(got, outcome=RIG + 'the sound never ended')
    got['end'] = played['end'] - rest
    fails = fails_until(there, began, acted(began) or time.time())
    why = base.room.trouble() or (f'the emulator\'s microphone failed {fails} times' if fails else '')
    if why or not woke:
        base.room.close()
        if woke:
            wait('PHONE listening,', woke[0], 60)
        return dict(got, outcome=RIG + why if why else 'not heard')
    if score.deeds(lines(began)):
        wait('page: call over', began, 20)
        adb('input keyevent 3')
    if not wait('PHONE listening,', woke[0], 60):
        note('60 s after the last sound it still does not listen again')
    time.sleep(2.5)
    if any(score.SENT.search(line) for _, line in score.said_by_phone(lines(began))):
        wait(spoken.DEED, began, 15)
        time.sleep(1)
    got['events'] = [(at, line) for at, line in lines(began) if KEEP.search(line)]
    has = lambda pattern: any(re.search(pattern, line) for _, line in got['events'])
    if score.lost(got['events']):
        return dict(got, outcome=RIG + score.lost_why(got['events']))
    if case['ear'] and not has(r'^PHONE ear model \S+ ready, room true'):
        return dict(got, outcome=RIG + 'the ear had no model or no room')
    if has('^PHONE wake wrong'):
        return dict(got, outcome='taken back')
    return dict(got, outcome='heard')


def judge(case, got):
    """(what is wrong, '' when nothing; seconds from the order's last sound to what the phone did, None without)"""
    events = got['events']
    calls = [one for one in score.deeds(events) if one['kind'] == 'call']
    asked = any(score.ASKED.search(line) for _, line in score.said_by_phone(events))
    if case.get('may') and calls and all(one['to'] == case['may'] for one in calls):
        return '', round(calls[0]['at'] - got['end'], 1)
    if case['want'] is None:
        return ('a call' if calls else 'asked for a call' if any(re.search(UNLOCK, line) for _, line in events) else 'a question back' if asked else ''), None
    if case.get('locked'):
        if got.get('early') or calls and not got.get('asks'):
            return 'called while locked', None
        if not got.get('asks'):
            return 'it never asked to unlock', None
        wrong = '' if calls and calls[0]['to'] == case['want'] else 'no call, or another one, after unlocking'
        return wrong, round(got['asks'] - got['end'], 1)
    if not calls:
        return 'a question back' if asked else 'no call', None
    return ('' if calls[0]['to'] == case['want'] else 'another call'), round(calls[0]['at'] - got['end'], 1)


def run(case):
    takes, take, stuck = [], 0, 0
    while take < TRIES:
        got = attempt(case, take)
        takes.append(got)
        if got['outcome'] == 'heard':
            break
        note(f'[{case["lang"]} {case["name"]}] said again, {got["outcome"]}')
        if got['outcome'].startswith(RIG):
            stuck += 1
            if stuck == 4 or stuck == 3 and ears() is None:
                break
        else:
            take += 1
    last = takes[-1]
    row = dict(lang=case['lang'], case=case['name'], ear=case['ear'], round=case['round'], want=case['want'], outcome=last['outcome'], takes=len(takes), verdict='rig' if last['outcome'].startswith(RIG) else 'not heard')
    if last['outcome'] == 'heard':
        events, end = last['events'], last['end']
        wrong, seconds = judge(case, last)
        asks = [(at, json.loads(line[len('CALL calls.said '):])) for at, line in events if line.startswith('CALL calls.said ')]
        kept = [line.partition('before «')[2].rstrip('»') for _, line in events if line.startswith('PHONE before «')]
        text = kept[0] if kept else ' '.join(one.get('text', '') for one in score.deeds(events) if one['kind'] != 'call')
        row.update(verdict='wrong' if wrong else 'right', wrong=wrong, seconds=seconds, did=score.in_short(events), kept=text, like=score.likeness(SAID[case['lang']][case['before']], text) if text and case.get('before') else 0,
                   hints=[(round(at - end, 1), line[len('PHONE hint '):]) for at, line in events if line.startswith('PHONE hint ')],
                   looks=[(round(at - end, 1), bool(ask.get('amid')), bool(ask.get('final'))) for at, ask in asks],
                   heard=[one['text'] for one in score.of('HEARD', events)], refused=score.refusals(events), before=last['before'])
    row['events'] = [dict(take=one['take'], outcome=one['outcome'], events=[(round(at - one['end'], 2), line[:1200]) for at, line in one['events']]) for one in takes if one['events']]
    keep(row)


def keep(row):
    results.append(row)
    with open(OUT + '/results.json', 'w', encoding='utf8') as file:
        json.dump(results, file, indent=1, ensure_ascii=False)
    try:
        tell(cmd='row', row={one: row.get(one) for one in ('lang', 'case', 'ear', 'round', 'verdict', 'wrong', 'outcome', 'seconds', 'like', 'did', 'hints', 'looks')})
    except Exception as error:
        note(f'the row was not told: {error}')
    note(f'ROW {row["verdict"].upper()} [{row["lang"]}] {row["case"]}, ear {"on" if row["ear"] else "off"}: {row.get("wrong") or row.get("outcome")} | {row.get("seconds")} s | {row.get("did")} | hints {row.get("hints")} | looks {row.get("looks")} | kept {row.get("like")} "{row.get("kept", "")}"')
    for one in row.get('events', []):
        for at, line in one['events']:
            note(f'      take {one["take"]} {at:6.2f} {line[:300]}')


def model_here(lang):
    """The language's model is on the phone before anything is measured."""
    if not wait(r'PHONE ear (model \S+ ready|fetched)', T0, 240):
        note(f'no model for {lang}: ' + ' | '.join(line for _, line in lines(0) if 'PHONE ear ' in line)[-600:])
        return False
    return True


base.start()
adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
note('locked: ' + json.dumps(lock()))
if not listening(time.time() - 1, 60) or ears() is None or not wait('HEARD ', T0, 3):
    note('the phone does not listen, or nobody hears it: nothing after this would count. ' + spoken.reason())
    sys.exit(1)
assert len(LANGS) == 1, 'one language a phone: the model of the first one would answer for the second'
for lang in LANGS:
    speaks(lang)
    if not model_here(lang):
        sys.exit(1)
    for turn in range(1, ROUNDS + 1):
        for case in CASES:
            for ear in (True, False):
                row = dict(case, lang=lang, ear=ear, round=turn)
                try:
                    run(row)
                except Exception as error:  # a broken step is a result too, and the next case still comes
                    keep(dict(lang=lang, case=case['name'], ear=ear, round=turn, want=case['want'], verdict='rig', outcome=f'it broke: {type(error).__name__}: {error}'[:300]))
                if not there_still():
                    note('the emulator is gone: this job ends here, run it again')
                    sys.exit(3)
note('RESULT ' + json.dumps({one: sum(row['verdict'] == one for row in results) for one in ('right', 'wrong', 'not heard', 'rig')}))
