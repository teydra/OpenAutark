# THROWAWAY: a locked phone, a voice says "Hey Autark" and one sentence, and the rig looks at what the phone then DOES (task 2.1.169).
#   python probe/spoken.py de <voice folder> <out> <set.json> <language> [<language> …]      – from the repository's root
# The voice folder holds v.onnx (Kerstin, who also says the name where another accent is not heard) and <language>.onnx for the others.
# Hearing the name is not what is measured here: it is said up to five times and counted apart. Everything after it is.
# A take whose sound never got into the phone is the rig's own fault: it is said again and counted for nothing.
import base, score
from base import *

SET, LANGS = sys.argv[4], sys.argv[5:]
ALL = json.load(open(SET, encoding='utf8'))
CASES = [dict(case, n=n) for n, case in enumerate(ALL) if case['lang'] in LANGS] if isinstance(ALL, list) else []  # ear.py's set is sorted by language and read there
KEEP = re.compile(r'^(PHONE (woke|wake wrong|says|shown|aloud|listen|tells|ready|kept|name in|turn over|page: call)|AT |SOUND |HEARD |ALONE |MODEL |NAMED |AFTER |READ |RIG |WARN |REFUSED |CALL (tasks\.\w+|messages\.send|chats\.thread|voice\.transcribe|voice\.planLogin|calls\.said|calls\.named) )')
DEED = r'CALL (tasks\.addLine|messages\.send) |PHONE page: call #'
RIG = 'the rig: '  # begins the outcome of a take that counts for nothing
TAKES = 5

GERMAN = HEY  # base's three forms for Kerstin
NAME = dict(  # as somebody of that language would say it; a form is another spelling, because the voices read what is written
    de=GERMAN, mixed=GERMAN, en=['[[ hˈeɪ ˈɔːtɑːɹk ]]', '[[ hˈeɪ ˈaʊtɑːɹk ]]', '[[ hˈeɪ ɔːtˈɑːɹk ]]'],
    es=['Jey Autark,', 'Hei Áutark,'], fr=['Hé Autark,', 'Hé Aoutark,'], tr=['Hey Autark,', 'Hey Autark,'], it=['Ehi Autark,', 'Hei Autark,'],
    pl=['Hej Autark,', 'Hej Ałtark,'], pt=['Ei Autark,', 'Rei Autark,'], nl=['Hé Autark,', 'Hey Autark,'])
PROFILE = dict(mixed='de')  # who mixes has a German profile
VOICES = {}


def mouth(lang):
    own = f'{VOICE}/{lang}.onnx'
    if lang not in VOICES:
        VOICES[lang] = PiperVoice.load(own) if os.path.exists(own) else voice
        assert lang in ('de', 'mixed') or VOICES[lang] is not voice, f'no voice for {lang}'
    return VOICES[lang]


def spoken(who, text, turn=0, slow=1.05):
    """base.speech for any voice, cut where the voice begins and ends: the seconds count from the last sound."""
    people = [None] if who.config.num_speakers < 2 else SPEAKERS_EN
    how = SynthesisConfig(speaker_id=people[turn % len(people)], length_scale=slow, noise_scale=0.55, noise_w_scale=0.6)
    sound = np.concatenate([part.audio_float_array for part in who.synthesize(text, how)])
    sound = resample_poly(sound, RATE, who.config.sample_rate)
    loud = np.flatnonzero(np.abs(sound) > 0.02)
    sound = sound[max(0, loud[0] - 320):loud[-1] + 480]
    voiced = sound[np.abs(sound) > 0.02]
    return sound * (2600 / max(1e-4, np.sqrt(np.mean(voiced ** 2))))


SPEAKERS_EN = [99, 101, 103, 105, 107]  # the wake net never heard them


# ---------------------------------------------------------------- after "I did not understand that." (C27, task 8.1.12)
UNCLEAR = {}  # name: a sound without words, from unclear.mjs
NO_LINE, ENDED = 'no line', 'the line, and the turn was over'  # the second: a locked phone that was not sure of the name gives no second try
GAP = 0.8  # seconds after the phone listens again until somebody speaks


def unclear(n):
    if not UNCLEAR:
        where = tempfile.mkdtemp()
        for name in subprocess.run(['node', 'probe/unclear.mjs', where], capture_output=True, text=True, check=True).stdout.split():
            UNCLEAR[name] = np.fromfile(f'{where}/{name}.raw', '<i2').astype(float)
    name = list(UNCLEAR)[n % len(UNCLEAR)]
    return name, UNCLEAR[name]


def second_voice(case):
    """(who, the sound) of what comes after the line: several voices in turn, by the row's number."""
    if case['kind'] == 'silence':
        return '', None
    if case['kind'] == 'miss':
        return unclear(case['n'] + 1)
    who, n = case['lang'], case['n']
    if who == 'de':
        some = ['v'] + [name for name in ('de2', 'de3') if os.path.exists(f'{VOICE}/{name}.onnx')]
        name = some[n % len(some)]
        if name not in VOICES:
            VOICES[name] = voice if name == 'v' else PiperVoice.load(f'{VOICE}/{name}.onnx')
        return name, spoken(VOICES[name], case['words'], n)
    return f'{who} {SPEAKERS_EN[n % len(SPEAKERS_EN)]}', spoken(mouth(who), case['words'], n)


def attempt_again(case, take):
    """Kerstin says the name and then a sound without words; what follows is said only after the phone's line and without the name."""
    form = GERMAN[take % len(GERMAN)]
    sound_name, sound = unclear(case['n'] + take)
    whole = np.concatenate([spoken(voice, form), np.zeros(int(0.35 * RATE)), sound])
    who, then = second_voice(case)
    before = ready()
    there, began = clock(), time.time()
    end = base.room.play(whole)
    got = dict(take=take + 1, name=form, first=sound_name, second=who, before=before, host=base.room.host, end=end, events=[])
    fault = lambda: base.room.trouble() or (f'the emulator\'s microphone failed {broken(there)} times' if broken(there) else '')
    woke = wait('PHONE woke', began, max(0.5, end + 6 - time.time()))
    if not woke:
        why = fault() or ('the phone\'s listener had stopped' if any('listener stopped' in line for _, line in lines(began)) else '')
        base.room.close()
        return dict(got, late=base.room.late(), outcome=RIG + why if why else 'not heard')
    said = wait(r'PHONE (says: (I did not understand|Das habe ich nicht verstanden)|listening,|wake wrong)', woke[0], 45)
    again = wait('PHONE listens again', said[0], 20) if said and 'says' in said[1] else None
    if again:
        got['end'] = again[0]
        if then is not None:
            time.sleep(max(0, again[0] + GAP - time.time()))
            got['end'] = base.room.play(then)
            why = fault()
            if why:  # what was said after the line never got in
                wait('PHONE listening,', again[0], 60)
                return dict(got, late=None, outcome=RIG + why)
    got['late'] = base.room.late() if not base.room.trouble() else None
    if not wait('PHONE listening,', woke[0], 100):
        note('100 s later it still does not listen again')
    time.sleep(2.5)
    if again and any(score.SENT.search(line) for _, line in score.said_by_phone(lines(again[0]))):
        wait(DEED, again[0], 15)
        time.sleep(1)
    events = [(at, line) for at, line in lines(began) if KEEP.search(line)]
    way, text = score.kept_by(events)
    back = any(line == 'PHONE wake wrong' for _, line in events)
    return dict(got, events=events, kept=way, in_text=text, outcome='taken back' if back else 'heard' if again else ENDED if said and 'says' in said[1] else NO_LINE)


def on_the_phone(case, row):
    """Files of the app that hold what was just heard: after talk to somebody else there must be none."""
    words = re.sub(r"[^\w ].*", '', (row['heard'] or [''])[-1]).strip()
    if len(words) < 8 or not adb(f'run-as {PKG} id -u').strip().isdigit():
        return None  # not looked at
    return [name for name in adb(f"run-as {PKG} grep -rlF '{words}' . 2>/dev/null").split('\n') if name.strip()]


def clip(case, take):
    """(how the name was said, the sound): two forms in the sentence's own voice, then Kerstin says the name before it, in her three."""
    lang, own = case['lang'], mouth(case['lang'])
    if take < 2 or lang in ('de', 'mixed', 'en'):
        form = NAME[lang][take % 3]
        return form, spoken(own, f'{form} {case["words"]}', case['n'] + take, 1.05 + 0.05 * (take % 3))
    form = GERMAN[take - 2]
    return 'Kerstin: ' + form, np.concatenate([spoken(voice, form), np.zeros(int(0.15 * RATE)), spoken(own, case['words'], case['n'])])


# ---------------------------------------------------------------- the phone before a sentence
def clock():
    """The phone's own time, for its log."""
    said = adb('date +%s.%N').strip()
    return said if re.fullmatch(r'\d+\.\d+', said) else '0.0'


def broken(since):
    """How often the emulator's own sound device failed since then (pcm_readi: I/O error). While it does, nothing said reaches the phone:
    so in the first run at Italian 1 and 2 and at Polish 1 to 3, for 45 and 32 seconds, until the phone let go of the microphone."""
    said = adb(f"logcat -d -v epoch -T {since} | grep -c 'pcmRead.*failure'").strip()
    return int(said) if said.isdigit() else 0


def reason():
    """Why it does not listen, in the phone's own words (WakeWhen)."""
    return adb("logcat -d -s autark | grep 'Hey Autark: ' | tail -1").strip()[-160:]


def ready():
    """Locked, dark, quiet for five seconds, and listening all that time through a microphone that works."""
    for pause in (3, 8, 16, 0):
        if not listening(time.time() - 1, 40):
            note('nothing listens: ' + reason())
        now = state()
        if now['keyguard'] != 'true' or now['screen'] == 'Awake':
            now = lock()
            listening(time.time() - 1, 20)
        began = clock()
        time.sleep(5)
        fails, up = broken(began), listening(time.time(), 0)
        if (not fails and up) or not pause:
            return dict(now, microphone=f'failed {fails} times' if fails else 'works')
        note(f'the microphone failed {fails} times, {"listening" if up else "not listening"}: the phone lets go of it for {pause} s')
        since = time.time()
        tell(cmd='locked', on=False)
        wait('PHONE listener stopped', since, 5)
        time.sleep(pause)
        since = time.time()
        tell(cmd='locked', on=True)
        wait('PHONE listening', since, 20)


def control():
    """Kerstin's "Hey Autark, stopp.", which wakes every phone whose microphone gives sound. Not counted."""
    ready()
    began = time.time()
    base.room.play(spoken(voice, GERMAN[0] + ' Stopp.'))
    woke = wait('PHONE woke', began, 5)
    if woke:
        wait('PHONE listening,', woke[0], 60)
    return began if woke else None


def ears():
    """'' when the phone hears, 'switched' when it does through the other way into its microphone, None when through neither."""
    for path in ('', 'switched'):
        if path:
            base.room.host = not base.room.host
            note(f'no sound came in, now {"through the host microphone" if base.room.host else "through gRPC"}')
        for _ in range(3):
            if control():
                return path
    base.room.host = not base.room.host
    return None


def speaks(lang):
    """The profile's language on the PC, which the phone asks for when its bubble comes out: it is the hint for the hearing and decides
    whether the phone answers in German or in English."""
    lang = PROFILE.get(lang, lang)
    if state()['keyguard'] == 'true':
        unlock()
    tell(cmd='lang', lang=lang)
    for turn in range(3):
        since = time.time()
        tell(cmd='bubble', on=False); time.sleep(2)
        tell(cmd='bubble', on=True)
        if wait('CALL todos.speechLanguage', since, 15):
            break
        note(f'the phone did not ask for the language, turn {turn + 1}')
    else:
        sys.exit('the phone never asked for the language')
    time.sleep(3)  # the bubble stays out: put away, the phone does not listen (Hotword, 23.12.2026)
    note(f'the profile speaks {lang}: ' + json.dumps(lock()))
    # the plan login is asked for once in every language, with the first whole piece; the name alone is heard only with one at hand
    if not control():
        note(f'no take before the first sentence in {lang}: that one has no login at hand')


# ---------------------------------------------------------------- a sentence
def attempt(case, take):
    """Says it once. Without 'woke' or with 'wake wrong' the name was not heard, else the events until the phone listens again."""
    form, sound = clip(case, take)  # before ready(): a voice loads and speaks for seconds
    before = ready()
    there, began = clock(), time.time()
    end = base.room.play(sound)
    got = dict(take=take + 1, name=form, seconds=round(len(sound) / RATE, 1), before=before, host=base.room.host, end=end, events=[])
    woke = wait('PHONE woke', began, max(0.5, end + 6 - time.time()))
    if not woke:
        fails = broken(there)
        fault = base.room.trouble() or (f'the emulator\'s microphone failed {fails} times' if fails else 'the phone\'s listener had stopped' if any('listener stopped' in line for _, line in lines(began)) else '')
        base.room.close()
        return dict(got, late=base.room.late(), outcome=RIG + fault if fault else 'not heard')
    got['late'] = base.room.late() if not base.room.trouble() else None
    if not wait('PHONE listening,', woke[0], 100):  # the turn is over, a call that opened too
        note('100 s later it still does not listen again')
    time.sleep(2.5)
    if any(score.SENT.search(line) for _, line in score.said_by_phone(lines(began))):
        wait(DEED, began, 15)  # the phone keeps a line first and sends it then
        time.sleep(1)
    got['events'] = [(at, line) for at, line in lines(began) if KEEP.search(line)]
    way, text = score.kept_by(got['events'])
    return dict(got, kept=way, in_text=text, outcome='taken back' if any(line == 'PHONE wake wrong' for _, line in got['events']) else 'heard')


def sentence(case):
    takes, take, again, stuck, other = [], 0, 0, 0, False
    while take < TAKES:
        got = attempt_again(case, take) if case.get('kind') else attempt(case, take)
        takes.append(got)
        if got['outcome'].startswith(RIG):  # it never got in: said again, and no take is used up
            note(f'[{case["lang"]}] said again, {got["outcome"]}')
            stuck += 1
            if stuck % 3 == 0 and (stuck == 6 or ears() is None):
                break
            continue
        if got['outcome'] != 'heard':
            take += 1
            if take == TAKES and not other and got['outcome'] == 'not heard':  # is it the accent, or did the microphone die?
                way = ears()
                other = True
                if way == 'switched':  # then none of them counted
                    take = 0
                    for one in takes:
                        one['outcome'] = RIG + 'this way into the microphone brings no sound' if one['outcome'] == 'not heard' else one['outcome']
                elif way is None:
                    got['outcome'] = RIG + 'the microphone is dead'
            continue
        if score.lost(got['events']) and again < 2:  # the tunnel's fault, not the phone's: once more
            again += 1
            got['outcome'] = RIG + score.lost_why(got['events'])
            if 'refused' in got['outcome']:
                time.sleep(30 * again)  # the server wants fewer requests
            continue
        break
    last = takes[-1]
    row = dict(case, profile=PROFILE.get(case['lang'], case['lang']), again=again)
    if last['outcome'] != 'heard':
        rig = last['outcome'].startswith(RIG)
        row.update(verdict='rig' if rig else NO_LINE if last['outcome'] in (NO_LINE, ENDED) else 'not heard', why=last['outcome'].removeprefix(RIG), cause='', did='')
    elif case.get('kind'):
        row.update(score.again_row(case, last['events'], last['end']), after=state(), first=last['first'], second=last['second'])
        row['files'] = on_the_phone(case, row) if case['kind'] == 'others' else None
        if row['files'] and row['verdict'] == 'right':
            row.update(verdict='wrong', why='the words stand in a file of the app')
    else:
        events, end = last['events'], last['end']
        verdict, why, at = score.judge(case, events)
        heard, model, way = score.of('HEARD', events), score.of('MODEL', events), score.lead(events, at)
        did = score.deeds(events)
        stands = next((when for when, line in events if line.startswith('PHONE page: call stands: connected')), None)
        row.update(verdict=verdict, why=why, cause=score.cause(case, verdict, events, at, end), did=score.in_short(events),
                   seconds=round(at - end, 1) if at else None, parts=score.parts(events, end, at) if at else None, deed=did[0]['kind'] if did else '', stands=round(stands - end, 1) if stands else None,
                   heard=[one['text'] for one in heard], hint=sorted({str(one['hint']) for one in heard}), like=score.arrived(case, events, at), looks=score.looks(events, at),
                   model=model, model_fits=score.model_fits(case, way['models'][-1] if way['models'] else None), read=way['read'][1] if way['read'] else None, words_read=way['ask'][1].get('words') if way['ask'] else None, after=state())
    row['refused'] = score.refusals(last['events'])  # its seconds then hold the rig's waiting
    row['takes'] = [dict(one, heard=[what['text'] for what in score.of('HEARD', one['events'])], events=[(round(at - one['end'], 2), line[:1500]) for at, line in one['events']], end=round(one['end'], 2)) for one in takes]
    results.append(row)
    with open(OUT + '/results.json', 'w', encoding='utf8') as file:
        json.dump(results, file, indent=1, ensure_ascii=False)
    note(f'{len(results)}/{len(CASES)} {row["verdict"].upper()} [{case["lang"]}] {case.get("kind", "")} "{case["words"]}" -> {row["did"]} | {row.get("seconds")} s | {row["why"]} {row["cause"]} | heard {row.get("heard")}')
    if row['verdict'] != 'right':
        for one in row['takes']:
            note(f'      take {one["take"]} {one["outcome"]}, {one["name"]}')
            for at, line in one['events']:
                note(f'      take {one["take"]} {at:6.2f} {line[:300]}')


def form_of(lang, take):
    return NAME[lang][take % 3]


if __name__ == '__main__':
    base.start()
    adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
    note('locked: ' + json.dumps(lock()))
    if not listening(time.time() - 1, 60):
        note('the locked phone does not listen at all: ' + reason())
        sys.exit(1)
    if ears() is None:
        note('the microphone brings no sound to the app: nothing after this would count')
        sys.exit(1)
    if not wait('HEARD ', T0, 3):
        note('the reader does not hear: ' + ' | '.join(line for _, line in lines(0) if line.startswith('RIG ')))
        sys.exit(1)
    for lang in LANGS:
        mine = [case for case in CASES if case['lang'] == lang]
        if not mine:
            note(f'no sentence in {lang}')
            continue
        speaks(lang)
        for case in mine:
            try:
                sentence(case)
            except Exception as error:  # a broken step is a result too, and the next sentence still comes
                results.append(dict(case, verdict='rig', why=f'it broke: {type(error).__name__}: {error}'[:300], cause='', did='', takes=[], again=0))
                note(f'the rig broke: {type(error).__name__}: {error}')
    with open(OUT + '/results.json', 'w', encoding='utf8') as file:
        json.dump(results, file, indent=1, ensure_ascii=False)
    note('RESULT ' + json.dumps({one: sum(row['verdict'] == one for row in results) for one in score.VERDICTS + ['not heard', 'no line', 'rig']}))
