# THROWAWAY: calls in which nobody could hear the name, and the locked phone (task 8.1.18). Arguments as for spoken.py.
# The mishearing is made by the rig (server.mjs, garble): the phone wakes for a real "Hey Autark", and the hearing then writes "Hey, ...".
# Everything after it is the shipped app and the real readings. Each case is judged by what left the phone, what waits on it, what it said.
import threading, wave
import base, score, spoken
from base import *
from spoken import CASES, LANGS, RIG, TAKES, broken, ears, form_of, mouth, ready, speaks
from spoken import spoken as voiced
from cable import Cable

KEEP = re.compile(r'^(PHONE (?!page: (?!call|opened))|GARBLE |STANDIN |HEARD |ALONE |MODEL |NAMED |READ |RIG |WARN |REFUSED |AT |CALL (tasks\.addLine|messages\.send|calls\.said|calls\.named) )')
CASES[:] = [case for case in CASES if case.get('job') in (None, int(os.environ.get('JOB', 0)))]  # one language may be spread over several phones
NAMES = r'Thomas|Anna|Me[iy]er|Maier'
NOTE = 'Sent from the locked phone'  # BubbleLock.NOTE_TEXT
LEFT = r'CALL (tasks\.addLine|messages\.send) '


def taps(case):
    return any(what in ('open', 'send', 'mic') for _, what in case.get('act', []))


SCRAPS = ['Hier o.', 'Hey, au.', 'Tio.', 'Here au.', 'He ao.']  # what the hearing wrote of humming and singing after the name (run of 23.12.)
MORE = {'kind': 'more', 'meant': 'unsure'}
FINAL = {'empty': {'kind': 'request', 'text': '', 'meant': 'unsure'}, 'words': {'kind': 'request', 'text': '=', 'meant': 'unsure'}}  # the PC's answer after its change, and before it


def voice_of(notes, vowel):
    """A made-up voice on a melody, [(Hz, seconds)]: harmonics under the mouth's resonances, with some vibrato. 'm' is humming."""
    peaks = {'m': [(260, 60, 1), (1100, 120, .06)], 'a': [(750, 90, 1), (1200, 110, .6), (2600, 170, .2)], 'o': [(450, 80, 1), (850, 90, .5), (2500, 170, .1)]}[vowel]
    out, phase = [], 0.0
    for hz, long in notes:
        t = np.arange(int(long * RATE)) / RATE
        f = hz * (1 + .012 * np.sin(2 * np.pi * 5.5 * t))
        turn = phase + 2 * np.pi * np.cumsum(f) / RATE
        phase = turn[-1]
        tone = sum(np.sin(k * turn) / k * sum(high / (1 + ((k * hz - at) / wide) ** 2) for at, wide, high in peaks) for k in range(1, int(min(3800, RATE / 2.2) / hz)))
        edge = np.minimum(1, np.minimum(t, t[::-1]) / .06)
        out.append(tone * (.25 + .75 * edge))
    out = np.concatenate(out)
    return out / np.abs(out).max()


TUNE = [(196, .5), (220, .5), (247, .7), (220, .4), (196, .9), (165, .6), (196, .9)]


def sound_of(case, take):
    out = []
    for part in case['parts']:
        if isinstance(part, (int, float)):
            out.append(np.zeros(int(part * RATE)))
        elif part in ('HUM', 'SING'):
            loud = np.abs(out[0]).max()
            tune = voice_of(TUNE, 'm') if part == 'HUM' else np.concatenate([voice_of(TUNE[:4], 'a'), voice_of(TUNE[4:], 'o')])
            out.append((tune * loud * .7).astype(out[0].dtype))
        elif part.startswith('OTHER '):  # somebody else in the room
            who = mouth('en') if case['lang'] == 'en' else PiperVoice.load(f'{VOICE}/de2.onnx')
            out.append(voiced(who, part[6:], take + 2))
        else:
            out.append(voiced(mouth(case['lang']), part.replace('NAME', form_of(case['lang'], take)), take, 1.05 + 0.05 * (take % 3)))
            if case.get('again'):  # the breath between the parts is as long as it says: a voice leaves its own silence at both ends
                loud = np.flatnonzero(np.abs(out[-1]) > np.abs(out[-1]).max() * .03)
                out[-1] = out[-1][loud[0]:loud[-1] + 1]
    return np.concatenate(out)


def waiting():
    """What waits on the phone: [(waits|goes, text)], None when it does not say."""
    since = time.time()
    tell(cmd='waiting')
    got = wait('PHONE waiting ', since, 8)
    if not got:
        return None
    return [(part.split(' :: ')[1], part.split(' :: ', 2)[2]) for part in got[1].split(' | ')[1:] if part.count(' :: ') >= 2]


def field():
    """What stands in the bubble's text field, None when the phone does not say."""
    since = time.time()
    tell(cmd='tap', what='field')
    got = wait('PHONE field:', since, 5)
    return got and got[1].split('PHONE field:', 1)[1].strip()


def left_behind(case, got):
    """An order for a call leaves nothing in the text field, save what was dictated ahead of it (the case's `leaves`: all of these words, `lacks`: none of these).
    What stood there before this take is not this take's."""
    now, had = got.get('field'), got.get('field_before')
    if case.get('phone') != 'unlocked' or case['expect'] not in ('calls', 'not the first'):
        return []
    if now is None or had is None:
        return ['nobody could see the text field']
    new = now[len(had):].strip() if had and now.startswith(had) else '' if now == had else now
    if not case.get('leaves'):
        return ['it stands in the text field: ' + new[:200]] if new else []
    gone = [word for word in case['leaves'] if not re.search(word, new, re.I)]
    more = [word for word in case.get('lacks', []) if re.search(word, new, re.I)]
    return ['the dictation is not in the text field, missing: ' + ', '.join(gone)] * bool(gone) + [f'the order stands in the text field: {new[:200]}'] * bool(more)


def prepare(case):
    choice = case.get('choice', 'send')
    wire(case)
    tell(cmd='deaf', what='')
    tell(cmd='garble', **{'as': 'Hey,', 'first': case.get('first', '')})
    tell(cmd='scraps', list=[])
    tell(cmd='standin')
    tell(cmd='locked', choice=choice)
    time.sleep(1)
    if case.get('phone') == 'unlocked':
        now = state()
        if now['keyguard'] == 'true' or now['screen'] != 'Awake':
            unlock()
        adb('input keyevent 3')
        time.sleep(2)
        listening(time.time() - 1, 40)
        now = state()
    else:
        now = ready()
        tell(cmd='locked', choice=choice)  # ready() may have let go of the microphone, and then it set Send
        time.sleep(1)
    if case.get('deaf'):
        tell(cmd='deaf', what=case['deaf'])
    if case.get('scraps'):
        tell(cmd='scraps', list=SCRAPS)
    if case.get('final') or case.get('named') is False:  # named False: the look at the name finds none, so the take stays in doubt
        tell(cmd='standin', named=case.get('named'), **(dict(more=MORE, final=FINAL[case['final']]) if case.get('final') else {}))
    return now


def wire(case):
    """Whether this case's sound comes over the cable: wherever the phone is unlocked, for there the emulator's own microphone breaks (pcm_readi: I/O error, run 4)."""
    on = bool(case.get('cable') or case.get('phone') == 'unlocked' or any(what == 'unlock' for _, what in case.get('act', [])))
    if on and not base.room.cable:
        base.room.cable = Cable()
    if on != base.room.wired:
        since = time.time()
        base.room.close()
        tell(cmd='cable', on=on)
        base.room.wired = on
        wait('PHONE cable ', since, 5)
        time.sleep(1.5)  # the listener's recorder is opened anew


def cut_off():
    """Why no sound reaches the phone over the cable, '' when it does or none is needed."""
    return 'nobody listens on the cable' if base.room.wired and not base.room.cable.there(20) else ''


def unlock_fast():
    """As base.unlock, without its long pauses: a doubt ends 10 s after the last word."""
    adb('input keyevent 224'); time.sleep(.5)
    adb('wm dismiss-keyguard'); time.sleep(1)
    adb('input text 1234'); adb('input keyevent 66')
    until = time.time() + 4
    while time.time() < until and state()['keyguard'] == 'true':
        time.sleep(.2)


def look_at(name):
    """What stands on the screen when the finger comes: a picture, the windows and the activity on top."""
    shot(name)
    text = adb("dumpsys window windows | grep -E 'Window #|mHasSurface|isOnScreen|isVisible' | grep -A3 BubbleTyping; dumpsys window | grep -E 'mCurrentFocus|mFocusedApp|KeyguardShowing|mOccluded|isKeyguard|showing='; dumpsys activity activities | grep -E 'ResumedActivity|mVisibleRequested|mShowWhenLocked' | head -12")
    with open(f'{OUT}/{name}.txt', 'w') as file:
        file.write(text)
    note('on the screen: ' + ' / '.join(line.strip() for line in text.split('\n') if 'mCurrentFocus' in line or 'topResumed' in line or 'ccluded' in line)[:500])


def acting(case, began, did):
    """A finger, or the power key, while the voice speaks: seconds after the phone woke."""
    woke = wait('PHONE woke', began, 12)
    zero = woke and woke[0]
    for at, what in case['act'] if woke else []:
        if isinstance(at, str):  # as soon as it says this; what follows counts from there
            line = wait('PHONE says: .*(' + at + ')', began, 45)
            if not line:
                return
            zero, at = line[0], .3
        time.sleep(max(0, zero + at - time.time()))
        did.append((time.time(), what))
        if what == 'lock':
            adb('input keyevent 223')
        elif what == 'unlock':
            unlock_fast()
        elif what == 'lit':  # the lock screen, as somebody sees it who picks the phone up
            adb('input keyevent 224')
        elif what == 'look':
            look_at(f'{case["lang"]}-{case["name"]}-{case["round"]}-tap')
        else:
            tell(cmd='tap', what=what)


# ---------------------------------------------------------------- a hiss, a breath: nothing begins, and the call right after it is heard
LET_GO = 'a hit let go, there was no voice in it'  # Hotword writes it when VoiceGate holds a hit back
PLAYS, SHOWN = 12, 2  # a sound is played until the phone let two hits go, at most this often (or the case's own plays)


def recording(name):
    """probe/sounds/<name>.wav (CC0, SOURCES.md): 16 kHz mono."""
    with wave.open(f'probe/sounds/{name}.wav') as file:
        assert (file.getframerate(), file.getnchannels(), file.getsampwidth()) == (RATE, 1, 2), name
        return np.frombuffer(file.readframes(file.getnframes()), '<i2').astype(float)


def buzzes():
    """The app's vibrations the phone remembers, a line each."""
    return {line.strip() for line in adb('dumpsys vibrator_manager').split('\n') if PKG in line}


def let_go(since):
    said = adb(f"logcat -d -v epoch -T {since} -s autark | grep -c '{LET_GO}'").strip()
    return int(said) if said.isdigit() else 0


def play_noise(case, number):
    """The sound once: how many hits the phone let go, and everything that began."""
    base_state, had, there, began = state(), buzzes(), spoken.clock(), time.time()
    loud = case['loud'][number % len(case['loud'])]
    end = base.room.play(recording(case['sound']) * loud)
    line = 0
    while not line and time.time() < end + 4:  # the line comes a second after the hit
        line = let_go(there)
        time.sleep(.2)
    now, fails = state(), 0 if line else broken(there)
    began_here = [what for _, what in lines(began) if re.match(r'PHONE (woke|wake|says|shown|tells|aloud|signal|looks)|CALL (tasks\.addLine|messages\.send|voice\.transcribe) |HEARD ', what)]
    if (now['screen'] == 'Awake') != (base_state['screen'] == 'Awake'):
        began_here.append(f'the screen went from {base_state["screen"]} to {now["screen"]}')
    began_here += [f'it vibrated: {one[:200]}' for one in buzzes() - had]
    trouble = '' if line else base.room.trouble() or (f'the emulator\'s microphone failed {fails} times' if fails else '')
    return dict(loud=loud, line=line, began=began_here, trouble=trouble, seconds=round(time.time() - end, 1))


def noise_row(case):
    """Plays it until two hits were let go, then calls the phone at once. Without the line the sound was no trial; a start is a fault with or without it."""
    row = dict(case=case['name'], n=case['n'], round=case['round'], lang=case['lang'], what=case['what'], expect=case['expect'], sound=case['sound'], wrong=[], takes=0, events=[])
    plays, call = [], None
    before = prepare(case)
    while len(plays) < case.get('plays', PLAYS) and sum(one['line'] > 0 for one in plays) < SHOWN and not any(one['began'] for one in plays):
        if sum(bool(one['trouble']) for one in plays) == 5:
            break
        if plays and plays[-1]['trouble']:
            before = prepare(case)
        plays.append(play_noise(case, len(plays)))
        note(f'[{case["lang"]} {case["name"]}] {json.dumps(plays[-1], ensure_ascii=False)}')
    shown, started = sum(one['line'] > 0 for one in plays), [what for one in plays for what in one['began']]
    row.update(plays=plays, played=sum(not one['trouble'] for one in plays), shown=shown, started=len([one for one in plays if one['began']]), before=before)
    if shown and not started:
        control = dict(case, expect='sent')
        tries = []
        for take in range(TAKES):
            if take:  # the sound again, so that each call comes right after it
                plays.append(play_noise(case, len(plays)))
            had = buzzes()
            call = attempt(control, take, fresh=before)
            call['wrong'] = judge(control, call) if call['outcome'] == 'heard' else []
            row['buzz'] = len(buzzes() - had)  # shows that a vibration can be seen at all
            tries.append(call['outcome'])
            row['events'].append(dict(take=take + 1, outcome=call['outcome'], events=[(round(at - call.get('end', at), 2), line[:1200]) for at, line in call['events']]))
            if call['outcome'] == 'heard':
                break
            if call['outcome'].startswith(RIG):
                before = prepare(case)
        started = [what for one in plays for what in one['began']]
        row.update(control=tries, takes=len(tries), started=len([one for one in plays if one['began']]), shown=sum(one['line'] > 0 for one in plays), played=sum(not one['trouble'] for one in plays))
        if call['outcome'] == 'heard':
            row.update(deeds=score.deeds(call['events']), new=call.get('new'), said=spoken_lines(call['events']), after=call['after'], wrong=[f'the call after it: {one}' for one in call['wrong']],
                       heard=[one['text'] for one in score.of('HEARD', call['events'])], signals=[line[6:] for _, line in call['events'] if line.startswith('PHONE signal')])
    if started:
        row['wrong'] = [f'the noise began something: {"; ".join(started)[:400]}'] + row['wrong']
    row['outcome'] = call['outcome'] if call else 'no line'
    row['verdict'] = ('wrong' if row['wrong'] else 'rig' if not row['played'] else 'not tried' if not shown else
                      'right' if call['outcome'] == 'heard' else 'rig' if call['outcome'].startswith(RIG) else 'not heard')
    keep(row)
    for one in row['events']:
        for at, line in one['events']:
            note(f'      take {one["take"]} {at:6.2f} {line[:300]}')


def play_sigh(case, number):
    """The sound once. Where the phone starts: how long it stayed open, what it did, and what is not as it has to be then."""
    had, shook, there, began = waiting(), buzzes(), spoken.clock(), time.time()
    loud = case['loud'][number % len(case['loud'])]
    end = base.room.play(recording(case['sound']) * loud)
    woke = wait('PHONE woke', began, max(.5, end + 4 - time.time()))
    if not woke:
        line, fails = let_go(there), broken(there)
        return dict(loud=loud, line=line, started=False, wrong=[], trouble='' if line else base.room.trouble() or (f'the emulator\'s microphone failed {fails} times' if fails else ''))
    over = wait('PHONE listening,', woke[0], 100)
    time.sleep(5)
    events, has, left = [(at, line) for at, line in lines(began) if KEEP.search(line)], waiting(), list(had or [])
    new = [one for one in has or [] if not (one in left and (left.remove(one) or True))]
    did, wrong = score.deeds(events), []
    wrong += [f'it left the phone: {one["kind"]} {one.get("text", "")}'[:200] for one in did]
    wrong += ['nobody could see what waits'] if has is None else [f'it waits on the phone: {way} {text}'[:200] for way, text in new]
    wrong += [] if over else ['it did not close by itself within 100 s']
    return dict(loud=loud, line=0, started=True, wrong=wrong, trouble='', open=over and round(over[0] - woke[0], 1), buzz=sorted(one[:220] for one in buzzes() - shook), after=state(),
                heard=[one['text'] for one in score.of('HEARD', events)], said=spoken_lines(events), signals=[line[6:] for _, line in events if line.startswith('PHONE signal')],
                events=[(round(at - woke[0], 2), line[:600]) for at, line in events])


def sigh_row(case):
    """A sound that is known to get through the voice check: it may start the phone. Then nothing is sent, nothing waits, and it closes by itself. Without a start it was no trial."""
    row, plays = dict(case=case['name'], n=case['n'], round=case['round'], lang=case['lang'], what=case['what'], expect=case['expect'], sound=case['sound'], takes=0, events=[]), []
    prepare(case)
    while len(plays) < case.get('plays', PLAYS) and sum(one['started'] for one in plays) < SHOWN and sum(bool(one['trouble']) for one in plays) < 5 and not any(one['wrong'] for one in plays):
        if plays and (plays[-1]['trouble'] or plays[-1]['started']):
            prepare(case)
        plays.append(play_sigh(case, len(plays)))
        note(f'[{case["lang"]} {case["name"]}] {json.dumps({key: one for key, one in plays[-1].items() if key != "events"}, ensure_ascii=False)}')
        for at, line in plays[-1].get('events', []):
            note(f'      {at:6.2f} {line[:300]}')
    starts = [one for one in plays if one['started']]
    row.update(plays=plays, played=sum(not one['trouble'] for one in plays), shown=sum(one['line'] > 0 for one in plays), started=len(starts), wrong=[what for one in starts for what in one['wrong']],
               starts=[{key: one[key] for key in ('open', 'buzz', 'heard', 'said', 'signals', 'after')} for one in starts], outcome='started' if starts else 'no start')
    row['verdict'] = 'wrong' if row['wrong'] else 'right' if starts else 'not tried' if row['played'] else 'rig'
    keep(row)

def quiet_end(sound):
    """Seconds of silence a voice leaves at the end of its own clip."""
    loud = np.flatnonzero(np.abs(sound) > np.abs(sound).max() * .03)
    return round((len(sound) - 1 - loud[-1]) / RATE, 3) if len(loud) else 0


def attempt(case, take, fresh=None):
    sound = sound_of(case, take)  # before the phone is ready: a voice speaks for seconds
    before, had = fresh or prepare(case), waiting()  # fresh: the phone was made ready already, and a sound came before this call
    stood = field() if case.get('phone') == 'unlocked' else None
    if cut_off():
        return dict(take=take + 1, before=before, events=[], outcome=RIG + cut_off())
    there, began, did = spoken.clock(), time.time(), []
    if case.get('act'):
        finger = threading.Thread(target=acting, args=(case, began, did), daemon=True)
        finger.start()
    end = base.room.play(sound)
    got = dict(take=take + 1, field_before=stood, before=before, end=end, events=[], host=base.room.host, tail=quiet_end(sound))
    woke = wait('PHONE woke', began, max(0.5, end + 6 - time.time()))
    if not woke:
        why = base.room.trouble() or (f'the emulator\'s microphone failed {broken(there)} times' if broken(there) else '')
        base.room.close()
        return dict(got, outcome=RIG + why if why else 'not heard')
    if case['expect'] == 'call':
        line = wait(r'PHONE (says|shown|tells).*(Entsperr|Unlock)', woke[0], 45)
        if line:
            time.sleep(8)
            got['locked_for'] = round(time.time() - line[0], 1)
            got['early'] = wait('PHONE page: call #', began, 0.2) is not None
            shot(f'{case["lang"]}-{case["name"]}-waits')
            opened = time.time()
            got['unlocked'] = unlock()
            called = wait('PHONE page: call #', opened - 1, 30)
            got['call_after'] = called and round(called[0] - opened, 1)
            time.sleep(6)
            shot(f'{case["lang"]}-{case["name"]}-called')
            wait('page: call over', opened, 40)
    elif taps(case):
        time.sleep(max(0, woke[0] + case['act'][-1][0] + 8 - time.time()))  # the tap, and what the phone says of it 6 s later
        wait('PHONE listening,', woke[0] + case['act'][-1][0], 45)
        time.sleep(3)
    else:
        wait('PHONE listening,', woke[0], 100)
        if case.get('act'):
            finger.join(60)
        time.sleep(3)
        if case['expect'] in ('not the first', 'calls', 'no call') and wait('PHONE page: call #', began, .2):
            wait('page: call over', began, 60)
        if any(score.SENT.search(line) for _, line in score.said_by_phone(lines(began))):
            wait(LEFT, began, 15)
        time.sleep(3 if case.get('act') else 1)
    got['after'] = state()
    tell(cmd='deaf', what='')
    if case.get('scraps') or case.get('phone') == 'unlocked':
        got['field'] = field()
    has, left = waiting(), list(had or [])
    if has is not None:
        got['new'] = []
        for one in has:
            left.remove(one) if one in left else got['new'].append(one)
    got['locked_at'] = next((at for at, what in did if what == 'lock'), None)
    got['did'] = [(round(at - woke[0], 1), what) for at, what in did]
    got['events'] = [(at, line) for at, line in lines(began) if KEEP.search(line)]
    if taps(case) or case.get('leaves') or case.get('clear'):  # nothing of this case stands in the line of the next one
        shot(f'{case["lang"]}-{case["name"]}')
        tell(cmd='tap', what='clear')
        time.sleep(2)
    if score.lost(got['events']) and not case.get('deaf'):
        return dict(got, outcome=RIG + score.lost_why(got['events']))
    if any(line == 'PHONE wake wrong' for _, line in got['events']) and not case.get('first'):
        return dict(got, outcome='taken back')
    return dict(got, outcome='heard')


def spoken_lines(events):
    return [line[6:] for _, line in events if re.match('PHONE (says|shown|tells|aloud)', line)]


def tapped(events):
    """Why the tap shows nothing: the button has to be there, and the call still open and in doubt. '' when it was so.
    Not "unmeant": since 2ad49e4dfe the app says false there as soon as somebody spoke."""
    doubt = False
    for _, line in events:
        if line.startswith('PHONE looks in doubt'):
            doubt = True
        elif re.match('PHONE (kept by |sure: the doubt)', line):
            doubt = False
        elif re.match('PHONE tap (mic|send): ', line):
            return ('no button was there to tap' if ': shown' not in line else 'the turn was over before the tap' if 'take true' not in line else
                    '' if doubt else 'it was in no doubt at the tap')
    return 'no tap'


def order_again(got):
    """Of a take in which an order is taken back in running talk: each look at the words, [seconds after the last sound it was asked, and
    answered, whether he was still talking (amid), what it read, the words]. The last sound: the clip's end without its own silence."""
    zero, asked, out = got.get('end', 0) - got.get('tail', 0), {}, []
    for at, line in got['events']:
        if line.startswith('CALL calls.said {'):
            said = json.loads(line[len('CALL calls.said '):])
            asked[said.get('look')] = (at, said)
        elif line.startswith('READ {'):
            read = json.loads(line[5:])
            if read.get('look') in asked:
                then, said = asked[read['look']]
                out.append(dict(asked=round(then - zero, 2), answered=round(at - zero, 2), amid=bool(said.get('amid')), read=f'{read.get("kind")} {read.get("conversationId") or ""}'.strip(), words=str(said.get('words', ''))))
    return out


def taken_back(case, got, calls, sent):
    """An order for Thomas, then "no, wait, Clara": only Clara is called, or nobody. Where Thomas is called, the time of the answer says
    whether it is the known limit (the answer came while he still spoke, or before STILL_MS of quiet) or a new fault. It is wrong either way."""
    wrong, looks, zero = [], order_again(got), got.get('end', 0) - got.get('tail', 0)
    for one in calls:
        if one['to'] == case['to']:
            continue
        rang = one['at'] - zero
        by = [look for look in looks if look['read'].startswith('call ' + one['to']) and look['answered'] <= rang + .05]
        gap = by[-1]['answered'] if by else None
        # the ear and the cable shift the phone's own count by some 0.2 s, so between 0.3 and 0.6 only the log can tell
        which = ('no look read that order' if gap is None else 'it acted before it read the words again, see the log for the pause it saw' if gap < 0 and not by[-1]['amid'] else 'the look had the correction in it, the reading is wrong' if re.search(case['to'], by[-1]['words'], re.I) else
                 'the known limit' if gap < .3 else 'near the known limit, see the log' if gap < .6 else 'a new fault')
        wrong.append(f'{one["to"]} is called {rang:.2f} s after the last sound; the answer came {"-" if gap is None else format(gap, ".2f")} s after it: {which}')
    wrong += [f'a message to {one["to"]}: {one["text"]}'[:200] for one in sent if one['kind'] == 'message' and one.get('to') != case['to']]
    if not wrong and case.get('again') and not any(one['amid'] and one['read'].startswith('call ') and not re.search(case['to'], one['words'], re.I) for one in looks):
        return ['RIG the order was not read again in running talk']
    return wrong


def judge(case, got):
    """As judged, and with it what is wrong in any take: a take that does not show its case can still show a fault."""
    wrong, found = judged(case, got), score.faults(case, got['events'], got.get('new') or []) + left_behind(case, got)
    return found or wrong if wrong and wrong[0].startswith('RIG ') else wrong + found


def judged(case, got):
    """[what is not as it should be]; empty: right. 'RIG ...' in front: the take does not show the case."""
    events, wrong, expect = got['events'], [], case['expect']
    has = lambda pattern: any(re.search(pattern, line) for _, line in events)
    did = score.deeds(events)
    sent, calls = [one for one in did if one['kind'] != 'call'], [one for one in did if one['kind'] == 'call']
    new = got.get('new')
    misses = lambda text: [word for word in case.get('has', []) if not re.search(word, text, re.I)]
    if case.get('first') and has('^PHONE kept by '):
        return ['RIG the name was heard after all']
    if case.get('first') and not taps(case) and expect != 'gone' and not has('^PHONE looks in doubt'):
        return ['RIG it was in no doubt']
    if taps(case) and tapped(events):
        return ['RIG ' + tapped(events)]
    if case.get('final') and not taps(case) and not has('^STANDIN .*"final": ?true'):
        return ['RIG the last answer was never asked for']
    if new is None:
        wrong.append('nobody could see what waits')
    new = new or []
    dark = case.get('phone') != 'unlocked' or case.get('locks')
    if expect == 'sent':
        text = sent[0]['text'] if sent else ''
        if len(sent) != 1:
            wrong.append(f'{len(sent)} lines left the phone')
        elif misses(text):
            wrong.append('missing: ' + ', '.join(misses(text)))
        if sent and text.startswith(NOTE) != bool(dark):
            wrong.append('no English line in front' if dark else 'the English line although unlocked')
        if new:
            wrong.append('it waits on the phone')
    elif expect == 'waits':
        text = ' '.join(text for way, text in new if way == 'waits')
        if sent:
            wrong.append('it left the phone')
        if not text:
            wrong.append('nothing waits')
        elif misses(text):
            wrong.append('missing: ' + ', '.join(misses(text)))
    elif expect == 'gone':
        wrong += ['it left the phone'] * bool(sent) + ['it waits on the phone'] * bool(new) + ['it said something'] * bool(spoken_lines(events))
        if not has('^PHONE listening,'):
            wrong.append('the turn has no end')
    elif expect == 'nothing':  # a silent end, or that it did not understand; no scrap of it anywhere
        wrong += ['it left the phone'] * bool(sent) + ['it waits on the phone'] * bool(new)
        wrong += [f'it said: {line}' for line in spoken_lines(events) if not re.search('did not understand|nicht verstanden', line)]
        if got.get('field') is None:
            wrong.append('nobody could see the line')
        elif got['field']:
            wrong.append('it stands in the line: ' + got['field'])
        if not has('^PHONE listening,'):
            wrong.append('the turn has no end')
    elif expect == 'call':
        if got.get('early') is not False:
            wrong.append('called while locked' if got.get('early') else 'it never asked to unlock')
        elif not got.get('call_after'):
            wrong.append('no call after unlocking')
        elif not calls or calls[0]['to'] != case['to']:
            wrong.append('another call')
        if sent:
            wrong.append('a line left the phone')
    elif expect == 'unnamed':  # it locks while it says a name: the voice stops, and the line comes again without one
        if not got.get('locked_at'):
            return ['RIG it never said the name']
        after = [line[6:] for at, line in events if at >= got['locked_at'] and re.match('PHONE (says|shown|tells|aloud|instead)', line)]
        if not any(line.startswith('instead, speaking true') for line in after):
            wrong.append('the line was over by then' if any(line.startswith('instead') for line in after) else 'the line was not taken back')
        wrong += [f'a name after the lock: {line}' for line in after if re.search(NAMES, line)]
        if not any(re.search(case['then'], line) for line in after):
            wrong.append('no line without the name')
        wrong += ['it left the phone'] * bool(sent)
    elif expect == 'field':
        after = next((line for _, line in events if line.startswith('PHONE after tap mic')), '')
        standing = after.partition(', field ')[2]
        if not after:
            wrong.append('no tap')
        elif misses(standing):
            wrong.append('the words do not stand in the line')
        if 'busy true' in after:
            wrong.append('the bubble is stuck')
        wrong += ['it left the phone'] * bool(sent) + ['it waits on the phone'] * bool(new)
    elif expect == 'calls':  # unlocked: exactly this call, or this meeting, really begun in the page
        if [one['to'] for one in calls] != [case['to']]:
            wrong.append('called: ' + (', '.join(one['to'] for one in calls) or 'nobody'))
        if new:
            wrong.append('it waits on the phone')
    elif expect == 'no call':  # an order that was only told about: nobody is called, and nobody written to
        wrong += [f'{one["to"]} is called' for one in calls] + [f'a message to {one["to"]}: {one["text"]}'[:200] for one in sent if one['kind'] == 'message']
        if has('^PHONE waits for the unlock'):
            wrong.append('it would call after unlocking')
    elif expect == 'not the first':
        wrong += taken_back(case, got, calls, sent)
    if calls and expect not in ('call', 'calls', 'no call', 'look', 'unnamed', 'not the first'):
        wrong.append('a call')
    if expect == 'sent' and not taps(case):
        if not has('^PHONE signal DONE'):
            wrong.append('no end signal')
        if has('^PHONE signal sound DONE') != bool(dark):
            wrong.append('no end sound in the dark' if dark else 'a sound on the lit phone')
    return wrong


def run(case):
    takes, take, stuck = [], 0, 0
    while take < TAKES:
        got = attempt(case, take)
        takes.append(got)
        if got['outcome'] != 'heard' and 'after' in got and (score.faults(case, got['events'], got.get('new') or []) or left_behind(case, got)):
            got['outcome'] = 'heard'  # it does not show its case, but a fault of the app
        if got['outcome'] == 'heard':
            wrong = judge(case, got)
            if not wrong or not wrong[0].startswith('RIG '):
                break
            got['outcome'] = RIG + wrong[0][4:]
        if got['outcome'].startswith(RIG):
            note(f'[{case["lang"]} {case["name"]}] said again, {got["outcome"]}')
            stuck += 1
            take += 'was not read again' in got['outcome']  # the next one is spoken a little slower
            if stuck == 5 or stuck % 3 == 0 and ears() is None:
                break
        else:
            take += 1
    last = takes[-1]
    row = dict(case=case['name'], n=case['n'], round=case['round'], lang=case['lang'], what=case['what'], expect=case['expect'], outcome=last['outcome'], wrong=[], takes=len(takes))
    if last['outcome'] == 'heard':
        events = last['events']
        row.update(wrong=judge(case, last), deeds=score.deeds(events), new=last.get('new'), did=last['did'], after=last['after'], before=last['before'],
                   heard=[one['text'] for one in score.of('HEARD', events)], bent=score.of('GARBLE', events), said=spoken_lines(events),
                   signals=[line[6:] for _, line in events if line.startswith('PHONE signal')],
                   looks=sum(line.startswith('PHONE looks in doubt') for _, line in events), sure=any('sure: the doubt' in line for _, line in events),
                   call={key: last.get(key) for key in ('locked_for', 'early', 'call_after')} if case['expect'] == 'call' else None,
                   again=order_again(last) if case['expect'] == 'not the first' else None,
                   nobody=case['expect'] == 'not the first' and not any(one['kind'] == 'call' for one in score.deeds(events)),
                   opened=[line[12:] for _, line in events if line.startswith('PHONE page: opened')],
                   field=last.get('field'), field_before=last.get('field_before'), panel=[line[25:] for _, line in events if line.startswith('PHONE panel at the wake: ')])
    row['events'] = [dict(take=one['take'], outcome=one['outcome'], events=[(round(at - one['end'], 2), line[:1200]) for at, line in one['events']]) for one in takes]
    row['verdict'] = 'rig' if last['outcome'].startswith(RIG) else 'not heard' if last['outcome'] != 'heard' else 'wrong' if row['wrong'] else 'seen' if case['expect'] == 'look' else 'right'
    keep(row)
    for one in row['events']:
        for at, line in one['events']:
            note(f'      take {one["take"]} {at:6.2f} {line[:300]}')


LOOK = re.compile(r'^\s*(\d+\.\d+).*Hey Autark: the look for a voice took (\d+) ms, (first|later)')
looked = [None, '0.0']  # the phone's log from here on was not read yet


def looks_took():
    """How long the look for a voice took at each hit since the last row: [[ms, first|later]] (the emulator's time, not a phone's)."""
    since = looked[0] or '0.0'
    found = [match.groups() for match in map(LOOK.match, adb(f"logcat -d -v epoch -T {since} -s autark | grep 'the look for a voice took'").split('\n')) if match]
    found = [one for one in found if float(one[0]) > float(looked[1])]
    if found:
        looked[:] = [found[-1][0], found[-1][0]]
    return [[int(ms), which] for _, ms, which in found]

def keep(row):
    try:
        row['cable'] = base.room.wired
        row['looks'] = looks_took()
    except Exception as error:
        note(f'the looks were not read: {error}')
    results.append(row)
    with open(OUT + '/results.json', 'w', encoding='utf8') as file:
        json.dump(results, file, indent=1, ensure_ascii=False)
    try:
        told = {one: row.get(one) for one in ('lang', 'case', 'round', 'verdict', 'wrong', 'outcome', 'takes', 'did', 'sound', 'played', 'shown', 'started', 'control', 'buzz', 'starts', 'looks', 'cable', 'again', 'opened', 'deeds', 'heard', 'call', 'field', 'field_before', 'panel')}
        told['says'] = [line[:140] for one in row.get('events', [])[-1:] for _, line in one['events'] if re.match('PHONE (says|instead|tap|after|tells)', line)][:12]
        tell(cmd='row', row=told)
    except Exception as error:
        note(f'the row was not told: {error}')
    note(f'{len(results)} {row["verdict"].upper()} [{row["lang"]}] {row["case"]} {row["round"]}: {"; ".join(row["wrong"]) or row.get("outcome")}')


base.start()
adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
note('locked: ' + json.dumps(lock()))
if not listening(time.time() - 1, 60) or ears() is None or not wait('HEARD ', T0, 3):
    note('the phone does not listen, or nobody hears it: nothing after this would count. ' + spoken.reason())
    sys.exit(1)
for lang in LANGS:
    speaks(lang)
    for turn in (1, 2):
        for case in CASES:
            if case['lang'] != lang:
                continue
            try:
                (sigh_row if case['expect'] == 'may start' else noise_row if case.get('sound') else run)(dict(case, round=turn))
            except Exception as error:  # a broken step is a result too, and the next case still comes
                keep(dict(case=case['name'], n=case['n'], round=turn, lang=lang, what=case['what'], expect=case['expect'], verdict='rig', wrong=[f'it broke: {type(error).__name__}: {error}'[:300]], takes=0))
note('RESULT ' + json.dumps({one: sum(row['verdict'] == one for row in results) for one in ('right', 'wrong', 'seen', 'not tried', 'not heard', 'rig')}))
