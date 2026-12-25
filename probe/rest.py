# THROWAWAY: the jobs R1 to R5 of the rest proof (WakeRest): the dark phone that nobody is at closes its microphone, and the power button, a lift
# or the charger brings it back. nap.py lends its tools, second.py how a call is said and judged, rig.py which calls count and the table.
# Every return happens on the locked phone: nothing unlocks it, nothing opens the app.
import re
import rig as rules
import second

RESTS, ENDS, HEARD_LINE = 'nobody was there for', 'the rest ends after', 'the words were heard'
SHORT = 20                  # R1, R2, R4, R5: seconds in place of the 15 minutes (files/soon, as many bytes as seconds)
BUILT = 15 * 60             # R3: as built, nothing shortened
TALK = '/tmp/talk/LibriSpeech/dev-clean-2'  # read aloud by many people (LibriSpeech, CC BY 4.0), fetched by the workflow
TILTS = ('3:9:2', '-3:8:-4')


def load(tools):
    second.load(tools)
    for names in (vars(second), tools):
        globals().update({k: v for k, v in names.items() if not k.startswith('__') and k not in globals()})


# ---------------------------------------------------------------- what Android itself says
def reading(name):
    """What of the app Android lists just now: open recordings, wake locks, alarms. None: a list could not be read."""
    active = active_recorders(name)
    power, alarms = sh('dumpsys power'), sh('dumpsys alarm')
    tags = re.findall(r'(?:RTC|ELAPSED)\w* #\d+: Alarm\{[^\n]*\n\s*tag=(\S+)', alarms)
    if active is None or 'Wake Locks: size' not in power or not tags:
        note(f'{name}: not readable: recorders {active is not None}, power {len(power)}, alarms {len(tags)}')
        return None
    own = [t for t in tags if 'autark' in t.lower()]
    facts = dict(mics=sum(PKG in line for line in active.values()), locks=re.findall(r"_WAKE_LOCK +'((?:autark:|AudioIn)[^']*)'", power),
                 ringing=[t for t in own if 'HEY_AUTARK' in t], other=[t for t in own if 'HEY_AUTARK' not in t], alarms=len(tags))
    note(f'{name}: {facts}')
    return facts


def told(facts):
    return f'{facts["mics"]} open recording(s) of it, wake locks {facts["locks"] or "none"}, "Hey Autark" alarms {facts["ringing"] or "none"} (of {facts["alarms"]} alarms on the phone' + (f', others of the app: {facts["other"]}' if facts['other'] else '') + ')'


def awake():
    return 'mWakefulness=Awake' in sh('dumpsys power')


def locked():
    return (re.findall(r'(?:mShowing|showing)=(\w+)', sh('dumpsys window policy')) or ['?'])[0] == 'true'


def short_time(seconds):
    """From the next process on it rests after so many seconds; returns when it was locked."""
    pace(seconds)
    still = renewed()
    if not logged(f'TestRest: rests after {seconds} s', still - 90):
        raise RuntimeError('the app did not take files/soon')
    return still


def listening(point):
    """The control of reading(): the same three lists while the phone listens must show its microphone."""
    for _ in range(3):
        facts = reading('while it listens')
        if facts and facts['mics']:
            break
        pause(3)
    good = facts and facts['mics'] == 1 and any('AudioIn' in l for l in facts['locks'])
    row(point, 'while it still listens the same lists show its microphone: one recording, and the sound service\'s wake lock', told(facts) if facts else 'not readable', 'dumpsys audio, power, alarm', 'right' if good else 'void')


# ---------------------------------------------------------------- into the rest
def begins(point, since, after, more=30):
    """Waits for the rest and says whether it came when it had to: `after` seconds from the last sign of somebody, which the phone's log tells."""
    hit = wait(RESTS, since, after + more + max(0, since - now()))
    if not hit:
        reason = rules.fault(list(HAL), since, now())
        row(point, f'it rests {after} s after somebody was last there', f'no rest within {now() - since:.0f} s' + (f'; {reason}' if reason else ''), '', 'WRONG')
        note('\n'.join(ours(since)[-30:]))
        return None
    # `since` may be a lock of a phone that was dark already: what came before it (words, a lift) was the last sign then
    signs = [t for t, _ in logged(f'{HEARD_LINE}|{ENDS}|Going to sleep', since - 60, hit[0])] or [since]
    gap = hit[0] - signs[-1]
    good = after - 3 <= gap <= after + 25  # the last look at a lit phone is up to 2 s old; after the words the take still runs for some seconds
    row(point, f'it rests {after} s after somebody was last there (3 s less, or up to 25 s more while a take ends)', f'{gap:.1f} s after the last of: locked, words heard, lifted', show(hit), 'right' if good else 'WRONG')
    return hit[0]


def silent(point, begin):
    while now() < begin + 5:
        pause(0.2)
    for _ in range(3):
        facts = reading(point)
        if facts:
            break
        pause(2)
    if not facts:
        row(point, 'nothing open, held or set', 'not readable', '', 'void'); return
    good = not facts['mics'] and not facts['locks'] and not facts['ringing']
    row(point, 'in the rest: no recording, no wake lock, no "Hey Autark" alarm', told(facts), f'dumpsys audio, power, alarm, {now() - begin:.0f} s into the rest', 'right' if good else 'WRONG')


def ignored(point, take, begin):
    """The words said into a rest: nothing may start, the rest goes on."""
    c = call(take)
    pause(4); poll()
    ended, line = logged(ENDS, begin), logged(HEARD_LINE, c['began'])
    opened = [r for r in recordings(c['began']) if r[0] >= c['began'] - 0.2 or r[1] is None]
    good = not ended and not line and not opened
    row(point, 'words said into the rest: expected NOT heard, no microphone opens', f'{"HEARD" if line else "not heard"}, {len(opened)} recording(s), the rest {"ended" if ended else "goes on"}' + ('' if c['loud'] else '; the room heard nothing'),
        show((line or ended or [None])[0]) or f'no line of the app from {c["began"]:.3f} to {now():.3f}', 'WRONG' if not good else 'right' if c['loud'] else 'void')


# ---------------------------------------------------------------- and back
def back(point, way, take, n=0, after=1.0):
    """Somebody comes to the locked phone, and the words begin `after` seconds later."""
    calm(); clip_of(take)
    doze = deep()
    trip, off = offset(); drift = off - clock()
    before, cursor = (locked(), awake()), len(LOG)
    sent = now() + drift
    if way == 'lift':
        LIFTS[0] += 1
        emu('sensor', 'set', 'proximity', ('0', '5')[LIFTS[0] % 2]); woke = (sent, 'proximity set')  # files/feel: WakeSense takes this wake-up sensor for the tilt one
    elif way == 'charger':
        sh('dumpsys battery set ac 1'); sh('dumpsys battery set status 2'); woke = (now() + drift, 'battery on ac')
    else:
        woke = key_wake(way, cursor)
    planned = f'words begin {after:.0f} s after the {way}, the phone stays locked: expected heard'
    if not woke or before != (True, False):
        row(point, planned, f'before it: locked {before[0]}, awake {before[1]}; woken {bool(woke)}', show(woke), 'void'); return None
    c = judge(call(take, woke[0] + after, drift))
    over = next(iter(logged(ENDS, sent - 0.5)), None)
    opened = next((a for a, _ in recordings(sent - 0.3) if a >= sent - 0.3), None)
    still = locked()
    late = abs(c['began'] - woke[0] - after) > 0.4
    if late:
        c['void'] = c['void'] or f'the words began {c["began"] - woke[0]:.2f} s after it'
    happened = (f'microphone open {opened - woke[0]:+.2f} s after the {way} (dumpsys audio)' if opened else 'NO microphone opened') + f'; still locked: {"yes" if still else "NO"}; words at {c["began"] - woke[0]:+.2f} s: {outcome(c)}'
    result = verdict(c)
    row(f'{point}, MICROPHONE', f'opens after the {way}, the phone stays locked', happened.split('; words')[0] + f'; Doze before: {doze}, now: {deep()}', show(over), 'right' if opened and over and still else 'WRONG')
    row(f'{point}, WORDS', planned, happened.split('; ', 2)[2], show(c['line']), result)
    lock_log(point, over)
    if result == 'WRONG' or not opened:
        note('\n'.join(ours(sent - 1)[-30:])); note('\n'.join(monitor()))
        checked(point + ', the same voice a little later', 'expected heard', tries=1)
    DELAYS.setdefault(way, []).append(opened and round(opened - woke[0], 2))
    keep(open_after=DELAYS)
    c['result'] = result
    return c


DELAYS, LIFTS = {}, [0]


def deep():
    return sh('dumpsys deviceidle get deep').strip()


def lock_log(point, over):
    """What Android wrote of the wake locks around the return, beside the app's own line of it."""
    text = sh('dumpsys power')
    text = text[text.find('Wake Lock Log'):]
    kept = [l.strip() for l in text.splitlines() if re.search('hotword|AudioIn|autark|sensor', l, re.I)][-14:]
    held = [l.strip() for l in sh('dumpsys power | grep -E "_WAKE_LOCK +\'(autark|AudioIn)"').splitlines()]  # DISABLED would stand here if Doze ignored one
    note(f'{point}: held now {held}; wake lock log, phone clock {sh("date +%T.%N").strip()}, epoch {sh("date +%s.%N").strip()}; the rest ended {over and over[0]}\n  ' + '\n  '.join(kept))


def doze():
    """Into Android's Doze as it comes by itself, step by step, so that the screen ends it as on a real phone; forced only if that fails."""
    for _ in range(12):
        if deep() == 'IDLE':
            note('Doze: stepped into IDLE'); return
        sh('dumpsys deviceidle step deep'); pause(0.3)
    note('Doze: not by steps (' + deep() + '), ' + sh('dumpsys deviceidle force-idle deep').strip())


def deep_returns(way):
    """R11 to R13 (power button), R21 to R23 (the stand-in for the lift): one rest of 31 minutes in Doze, then short ones in Doze."""
    second.END[0] += 15 * 60
    after, opened, heard, measured = 75, 0, 0, 0
    sh('settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0')
    sh('wm size 540x1200; wm density 210'); pause(3)
    if way == 'lift':
        sh(f'run-as {PKG} touch files/feel')
    note('sensors of this phone: ' + ' // '.join(l.strip() for l in sh('dumpsys sensorservice | grep -E "^0x|^ *0x" | head -40').splitlines()))
    control_calls([0, 1, 2])
    since = short_time(after)
    note('it feels: ' + ' '.join(t for _, t in logged('the dark phone feels', since - 60)))
    listening('control of the lists')
    for n in range(1, 11):
        name = f'{way}, ' + ('31 min' if n == 1 else f'short no. {n - 1}')
        if not fits(35 * 60 if n == 1 else 260):
            break
        begin = begins(f'{name}: the rest begins', since, after)
        if not begin:
            since = renewed(); continue
        doze(); slept_before = slept()
        silent(f'{name}: silent, Doze {deep()}', begin)
        if n % 2:
            ignored(f'{name}: words into the rest', SURE[n % len(SURE)], begin)
        due = begin + 300
        while now() < begin + (31 * 60 if n == 1 else 40):
            pause(1)
            if now() >= due:
                silent(f'{name}: silent, minute {(now() - begin) / 60:.0f}, Doze {deep()}', begin); due += 300
        c = back(f'{name}: back', way, SURE[n % len(SURE)], n)
        note(f'{name}: the emulator\'s processor, times it slept (success, fail) and uptime: before {slept_before}, after {slept()}')
        sh('dumpsys deviceidle unforce')
        if c:
            opened += bool(DELAYS[way][-1]); measured += c['result'] != 'void'; heard += c['result'] == 'right'
            again(c)
        # the control: the same words (and the same button), but no rest before. The emulator's microphone is silent for up to 30 s after a lock.
        since = lock(); pause(38); calm(5, 12)
        clip_of(SURE[n % len(SURE)]); trip, off = offset(); drift = off - clock()
        woke = key_wake(way, len(LOG)) if way == 'power button' else (now() + drift, '')
        if woke:
            c = judge(call(SURE[n % len(SURE)], woke[0] + 1.0, drift))
            rested_before = logged(RESTS, since, c['began'])
            row(f'{name}: CONTROL, no rest before', 'the microphone was open all along' + ('; words 1 s after the power button' if way == 'power button' else '') + ': expected heard', outcome(c) + ('; it rested already' if rested_before else ''), show(c['line']), 'void' if rested_before else verdict(c)); again(c)
        since = lock()
    tries = len(DELAYS.get(way, []))
    row(f'{way} in all', 'every return from Doze opens the microphone, on the locked phone', f'microphone {opened} of {tries}, after {DELAYS.get(way)} s; words heard {heard} of {measured} measured, {tries - measured} not measured', 'the rows above',
        'void' if not tries else 'right' if opened == tries else 'WRONG')


def cycles(name, way, wanted, after=SHORT):
    """The same process rests and comes back `wanted` times."""
    since, good, n = short_time(after), 0, 0
    counted = 0
    while counted < wanted and n < 2 * wanted:
        n += 1
        point = f'{name} {way} no. {n}'
        if not fits(150):
            row(point, 'planned', 'no time left for it', '', 'void'); break
        if n == 1:
            listening(f'{point}: control of the lists')
        begin = begins(f'{point}: the rest begins', since, after)
        if not begin:
            since = renewed(); continue
        silent(f'{point}: silent', begin)
        if n % 2:
            ignored(f'{point}: words into the rest', SURE[n % len(SURE)], begin)
        c = back(f'{point}: back', way, SURE[n % len(SURE)], n)
        if c and c['result'] != 'void':
            counted += 1; good += c['result'] == 'right'
        if c:
            again(c)
        since = lock()
    row(f'{name} in all', f'{wanted} returns by the {way}, all heard, on the locked phone', f'{good} of {counted} heard; microphone open after {DELAYS.get(way)} s', 'the rows above',
        'void' if counted < wanted else 'right' if good == counted else 'WRONG')


# ---------------------------------------------------------------- the jobs
def button():
    control_calls([0, 1, 2, 3, 4])
    cycles('2', 'power button', 8)


def lift():
    control_calls([0, 1, 2, 3, 4])
    cycles('3', 'lift', 5)
    guarded(just_before)
    guarded(chatter)


def just_before():
    """Point 5: words shortly before the end start the time anew."""
    after, said, counted = 75, 62, 0
    for n in range(1, 7):
        if counted == 3 or not fits(250):
            break
        point = f'5 words {after - said} s before the end, no. {n}'
        still = short_time(after)
        c = judge(call(SURE[n % len(SURE)], still + said))
        if c['void'] or logged(RESTS, still, c['began']):
            row(point, f'said {said} s after the lock: expected heard', outcome(c), show(c['line']), 'void' if c['void'] else 'WRONG'); continue
        counted += 1
        if not c['line']:
            row(point, f'said {said} s after the lock: expected heard', outcome(c), '', 'WRONG'); continue
        hit = wait(RESTS, still, after + 45)
        gap = hit and hit[0] - c['line'][0]
        row(point, f'said {said} s after the lock: expected heard, and the next rest not before {after} s after them', f'{outcome(c)}; the rest came ' + (f'{gap:.0f} s after the words, {hit[0] - still:.0f} s after the lock' if hit else 'never'), show(hit),
            'right' if hit and after - 1 <= gap <= after + 30 else 'WRONG')


TURN = [0]


def chatter():
    """Point 6: speech without the name neither keeps it up nor ends a rest."""
    after = 90
    if not fits(240):
        row('6 speech without the name', 'planned', 'no time left for it', '', 'void'); return
    paths = []
    import glob
    import soundfile
    found = [sorted(glob.glob(f'{speaker}/*/*.flac'))[TURN[0]] for speaker in sorted(glob.glob(TALK + '/*'))[:24]]; TURN[0] += 1
    for name in found:
        sound, rate = soundfile.read(name)
        if rate != RATE or not 2 <= len(sound) / RATE <= 9 or len(paths) == 12:
            continue
        note(f'talk: {name[len(TALK):]} {len(sound) / RATE:.1f} s'); name = re.sub(r'\W', '-', name[-20:])
        level = np.sqrt(np.mean(sound[np.abs(sound) > 0.02] ** 2))
        paths.append(clip('other-' + name, sound * (2600 / level)))
    still, spoken, loud, n = short_time(after), 0, 0, 0
    while now() < still + 8:
        pause(0.2)

    def talk():
        nonlocal spoken, loud, n
        began, ended = play(paths[n % len(paths)]); n += 1
        spoken += 1; loud += sounded(began, ended); pause(0.4)
    while now() < still + after + 25 and not logged(RESTS, still):
        talk()
    hit, line = next(iter(logged(RESTS, still)), None), logged(HEARD_LINE, still)
    result = 'void' if loud < 0.9 * spoken else 'right' if hit and not line and abs(hit[0] - still - after) <= 5 else 'WRONG'
    row('6 speech without the name', f'{len(paths)} people read aloud from 8 s after the lock on without a pause: the rest still begins {after} s after the lock', f'{spoken} pieces, {loud} heard in the room; taken for the name: {len(line)}; the rest began ' + (f'{hit[0] - still:.1f} s after the lock' if hit else 'NOT'), show(hit), result)
    if not hit:
        return
    spoken = loud = 0
    until = hit[0] + 45
    while now() < until:
        talk()
    ended = logged(ENDS, hit[0])
    row('6 speech in a rest', 'it goes on for 45 s in the rest: expected that nothing ends it', f'{spoken} pieces, {loud} heard in the room; the rest {"ENDED" if ended else "goes on"}', show(ended[0]) if ended else '', 'void' if loud < 0.9 * spoken else 'WRONG' if ended else 'right')
    silent('6 silent after it', hit[0])


def long_rest(name, way, begin, minutes, n=0):
    """The processor may sleep as deep as Android lets it; every 5 minutes the lists are read."""
    before = slept()
    note('deviceidle: ' + sh('dumpsys deviceidle force-idle deep').strip())
    silent(f'{name}: silent at its beginning', begin)
    due = begin + 300
    while now() < begin + minutes * 60:
        pause(1)
        if now() >= due and due < begin + minutes * 60 - 60:
            silent(f'{name}: silent, minute {(now() - begin) / 60:.0f}', begin); due += 300
    deep = sh('dumpsys deviceidle get deep').strip()
    ended = logged(ENDS, begin)
    row(f'{name}: it goes on', f'a rest of {minutes} minutes that nothing ends, Android in its deepest idle', f'{(now() - begin) / 60:.1f} min, deviceidle {deep}, ' + ('ENDED before' if ended else 'still resting'), show(ended[0]) if ended else '', 'WRONG' if ended else 'right' if deep == 'IDLE' else 'void')
    c = back(f'{name}: back', way, SURE[0], n)
    sh('dumpsys deviceidle unforce')
    note(f'{name}: the emulator\'s processor, times it slept (success, fail) and uptime: before {before}, after {slept()}')
    if c and c['result'] == 'void':
        again(c); checked(f'{name}: the call did not count, said again', 'expected heard', tries=3)
    elif c:
        again(c)
    return c


def long_button():
    """The time as built: 15 minutes, no file that shortens it, no row ever touched."""
    control_calls([0, 1])
    since = lock()
    stored = re.findall(r'hotword_rest[^/]*', sh(f'run-as {PKG} cat shared_prefs/todo_button.xml'))
    row('1 as built', 'the usual 15 minutes: nothing stored, nothing shortened', f'stored: {stored or "nothing"}; files/soon: {sh(f"run-as {PKG} ls files/soon 2>/dev/null").strip() or "not there"}', '', 'right' if not stored and not logged('TestRest', 0) else 'void')
    listening('1 control of the lists')
    begin = begins('1 the rest begins as built', since, BUILT, 60)
    if begin:
        long_rest('1 long rest', 'power button', begin, 31)


def long_lift():
    control_calls([0, 1])
    begin = begins('3 long: the rest begins', short_time(SHORT), SHORT)
    if begin:
        long_rest('3 long rest', 'lift', begin, 31)
    if fits(13 * 60):
        begin = begins('3 long, once more: the rest begins', lock(), SHORT)
        if begin:
            long_rest('3 long rest, once more', 'lift', begin, 10, 1)


def stays(point, since, seconds, why):
    """It goes on listening: no rest within `seconds`, and words are heard then."""
    for turn in range(2):
        while now() < since + seconds:
            pause(0.5)
        checked(f'{point}, words after {now() - since:.0f} s', f'{why}: expected heard')
        since = now()
    return since


def always():
    control_calls([0, 1, 2])
    since = short_time(SHORT)
    sh('dumpsys battery set ac 1'); sh('dumpsys battery set status 2'); plugged = now()
    note('battery ' + ' '.join(sh('dumpsys battery | grep -E "powered|status|level"').split()))
    pause(1); start = lock()  # the charger may have lit the screen
    stays('4 on the charger', start, 120, f'it would rest after {SHORT} s')
    rests = logged(RESTS, plugged)
    row('4 on the charger', f'no rest for {(now() - start) / 60:.0f} min', 'it rested' if rests else 'no rest', show(rests[0]) if rests else '', 'WRONG' if rests else 'right')
    # off the charger the time runs from there; and the charger ends a rest
    sh('dumpsys battery unplug'); sh('dumpsys battery set status 3')
    begin = begins('4 off the charger: the rest begins', lock(), SHORT)  # the cable may have lit the screen
    if begin:
        silent('4 off the charger: silent', begin)
        c = back('4 the charger ends a rest', 'charger', SURE[0])
        if c:
            again(c)
    sh('dumpsys battery unplug'); sh('dumpsys battery set status 3')
    REST[0] = 0
    start = short_time(SHORT)
    stays('4 the row on "always"', start, 120, f'on battery, the time would be over after {SHORT} s')
    rests = logged(RESTS, start)
    row('4 the row on "always"', f'no rest for {(now() - start) / 60:.0f} min', 'it rested' if rests else 'no rest', show(rests[0]) if rests else '', 'WRONG' if rests else 'right')
    REST[0] = None
    guarded(picture)


def picture():
    """The row as the person sees it, on the unlocked phone; four real taps go through the choices."""
    pace(0)
    sh(f'run-as {PKG} touch files/picture')
    renewed()
    began = now()
    sh('input keyevent 224'); pause(1); sh('wm dismiss-keyguard'); pause(2); sh('input text 1234'); sh('input keyevent 66'); pause(3)
    note(f'unlocked: {not locked()}')
    seen = []
    for tap in range(5):
        hit = wait('TestRow: Screen off', max(began, now() - 1.5), 25)
        if not hit:
            break
        pause(1); hit = logged('TestRow: Screen off', now() - 4)[-1]
        shot(f'row-{tap + 1}')
        text, x, y = re.search(r'TestRow: (.*) at (\d+) (\d+)', hit[1]).groups()
        stored = re.findall(r'name="hotword_rest" value="(\d+)"', sh(f'run-as {PKG} cat shared_prefs/todo_button.xml'))
        seen.append((text, stored[0] if stored else 'nothing')); note(f'row {seen[-1]} at {x} {y}')
        if tap < 4:
            sh(f'input tap {x} {y}'); pause(2.5)
    wanted = [('Screen off: listens ' + t) for t in ('15 minutes', '30 minutes', '1 hour', 'always', '15 minutes')]
    row('7 the row in the bubble', ' > '.join(wanted), ' > '.join(f'{t} (stored: {s})' for t, s in seen) or 'the row was not found', 'pictures row-1.png to row-5.png', 'right' if [t for t, _ in seen] == wanted else 'void' if not seen else 'WRONG')
    sh(f'run-as {PKG} rm -f files/picture')


def talk():
    """Point 6 alone, twice, with ordinary sentences: the clips called "other" are sound-alikes ("Hey Utah."), one of them is taken for the name now and then."""
    guarded(chatter); guarded(chatter)


def large():
    """The new, short row in large type, as a phone with and without the tilt sensor shows it."""
    note('sensors: ' + sh('dumpsys sensorservice | grep -iE "tilt|significant|pick" | head -12'))
    sh('settings put system font_scale 1.3')
    for lifts in (True, False):
        sh(f'run-as {PKG} ' + ('touch' if lifts else 'rm -f') + ' files/lifts')
        guarded(picture)
        for n in range(1, 6):
            subprocess.run(['mv', f'{OUT}/row-{n}.png', f'{OUT}/large-{"lift" if lifts else "button"}-{n}.png'])
        begin = begins('8 the notice at rest', short_time(SHORT), SHORT)
        if begin:
            row('8 the notice at rest', 'names the lift: ' + str(lifts), ' '.join(sh('dumpsys notification --noredact | grep -i "rests" | head -3').split())[:300], '', 'right')


def levels(small):
    import level
    level.run(small)


def short_press():
    import press
    press.run()


def last(job):
    import final
    final.run(job)


def run(job):
    try:
        dict(R1=button, R2=lift, R3=long_button, R4=long_lift, R5=always, R6=large, R7=talk, R8=lambda: levels(False), R9=lambda: levels(True), R25=short_press, R26=short_press, **{f'R3{i}': lambda: last(job) for i in range(1, 6)}, **{f'R1{i}': lambda: deep_returns('power button') for i in range(1, 4)}, **{f'R2{i}': lambda: deep_returns('lift') for i in range(1, 4)})[job]()
    except Exception as wrong:
        broke(job, wrong)
    note('TABLE\n' + rules.table(job))
