# THROWAWAY: the jobs E1 to E6 of the second nap proof (E5 is E1 on a second phone: its long silence fits into a job only once). nap.py lends its tools (load); rig.py says which calls count and keeps the table.
# A file of its own with the clock lent as well (now, pause), so that second_test.py can run every job on a PC without an emulator.
import json
import re
import rig as rules

LIMIT = 55 * 60    # seconds after the start of nap.py from which on nothing new begins
ANSWER = 2.4       # so long after the words' end the app may still say that it heard them
HAL = []           # (phone time, kind) of each line in which the emulator's microphone fails
SOON = 'files/soon'
END = [1e12]


def load(tools):
    """nap.py's names (or the test's) become ours; the job's time runs from here."""
    globals().update({k: v for k, v in tools.items() if not k.startswith('__') and k not in globals()})


def fits(seconds):
    return now() + seconds < END[0]


def at_(t, zero):
    return f'{t - zero:+.1f} s'


def row(point, planned, happened, line, verdict):
    rules.row(point, planned, happened, line, verdict)
    note(f'ROW {verdict} | {point} | {happened}')
    with open(OUT + '/table.md', 'w', encoding='utf-8') as file:  # after each row: a job cut off keeps what it has
        file.write(rules.table(JOB))


def show(line, chars=170):
    return f'{line[0]:.3f} {line[1][:chars]}' if line else ''


# ---------------------------------------------------------------- one call, and whether it counts
CLIPS = {}


def clip_of(take):
    """The same sound file each time: the one the control call proved is the one that is played later."""
    if take not in CLIPS:
        CLIPS[take] = words(take)
    return CLIPS[take]


def call(take, at=None, drift=0):
    path, long = clip_of(take)
    # play() and the room monitor use the initial offset. Convert only at their boundary.
    began, ended = play(path, None if at is None else at - drift)
    return dict(take=take, began=began + drift, ended=ended + drift, loud=sounded(began, ended), drift=drift)


def judge(*calls):
    """Leaves the phone alone until nothing can change any more, then: heard or not, and does it count?"""
    drift = calls[-1]['drift']
    while now() + drift < calls[-1]['ended'] + rules.AROUND + 0.6:
        pause(0.1)
    poll()
    mic, blocks = rules.opened(lines_of('bridge.txt')), rules.handed(lines_of('handed.txt'), clock() + drift)
    for i, c in enumerate(calls):
        until = calls[i + 1]['began'] if i + 1 < len(calls) else 1e12
        hits = logged('the words were heard', c['began'], min(c['ended'] + ANSWER, until + 0.2))
        c['line'] = hits[0] if hits else None
        c['share'] = rules.share(c['began'], c['ended'], mic, blocks)
        c['void'] = 'the room heard nothing of it' if not c['loud'] else rules.fault(list(HAL), c['began'], c['ended']) or rules.short(*c['share'])
        note(f'call, voice {c["take"]}: {c["began"]:.3f}-{c["ended"]:.3f}, ' + (f'HEARD {c["line"][0] - c["ended"]:+.2f} s after its end' if c['line'] else 'not heard')
             + f', blocks {c["share"][0]} of {c["share"][1]}' + (f', VOID: {c["void"]}' if c['void'] else ''))
    return calls[-1]


def outcome(c):
    text = f'heard {c["line"][0] - c["ended"]:+.2f} s after its end' if c['line'] else 'not heard'
    return f'{text}; does not count: {c["void"]}' if c['void'] else text


def verdict(c):
    return 'void' if c['void'] else 'right' if c['line'] else 'WRONG'


def again(c):
    """After a call that was heard a take runs; the listener is back about 14 s later."""
    if c['line']:
        wait('Hey Autark: listening', c['line'][0] + 1, 60); pause(8)


def calm(seconds=8, limit=60):
    """Waits until the emulator's microphone has not failed for some seconds."""
    end = now() + limit
    while now() < end and any(kind == 'error' and t > now() - seconds for t, kind in list(HAL)):
        pause(0.5)


def control_calls(takes):
    """The voices to a phone that listens all the time; only those heard here are used later. A void call is said again."""
    pause(45)  # the emulator's microphone, closed and opened within half a second at the lock, gives 30 s of silence; then the app opens it anew
    out = {}
    for take in takes:
        for _ in range(3):
            calm(); c = call(take); judge(c); again(c)
            out[take] = 'void' if c['void'] else bool(c['line'])
            if not c['void']:
                break
    keep(control=out)
    SURE.extend(take for take in takes if out[take] is True)
    if not SURE:
        note('\n'.join(ours(0)[-20:])); note('\n'.join(monitor()))
        raise RuntimeError(f'the rig is deaf: a phone that listens all the time heard none of the voices ({out})')


def checked(point, planned, tries=4):
    """A call that has to be heard now, by itself; a void one is said again without anything else being touched."""
    for i in range(tries):
        calm(); c = call(SURE[i % len(SURE)]); judge(c)
        row(point, planned if not i else f'{planned} (again, the one before did not count)', outcome(c), show(c['line']), verdict(c))
        again(c)
        if not c['void']:
            break
    return c


def ready(begin):
    """17 s into the nap; whether it still naps."""
    while now() < begin + 17:
        pause(0.2)
    return not logged('nap over', begin)


def spoiled(t):
    """Why an end of a nap at `t` says nothing about the app."""
    return rules.fault(list(HAL), t - 3, t)


# ---------------------------------------------------------------- E1, point 1: the first nap 30 minutes after the lock; the trial begins with the nap
MORE = 'does not sleep between the looks, so it naps no more'
STARTS = 60           # after the lock the listener opens anew, on an emulator twice (control_calls): the time counts from when it gives sound
LIMIT_SLACK = 2 * 60  # it is one long wait: it may end 2 minutes later than anything else may begin


def course():
    """How long point 1 lies silent."""
    return FIRST + STARTS + TRIAL + 90


def hold_samples(path, since, what='autark:phone-use'):
    """Complete power samples (phone time), from SAMPLER's file."""
    rows, current = [], None
    for text in lines_at(path):
        text = text.strip()
        if text[:2] == 'S ':
            current = [float(text[2:]), False]
        elif current and text[:2] == 'M ':
            rows.append(current); current = None
        elif current and what + "'" in text:
            current[1] = True
    return [r for r in rows if r[0] >= since]


def last_hold(path, since, what='autark:phone-use'):
    rows = hold_samples(path, since, what)
    held_at = [t for t, has in rows if has]
    if not held_at:
        return None, None
    return held_at[-1], next((t for t, _ in rows if t > held_at[-1]), None)


def hold_row(point, planned, samples, still, due):
    """Whether the hold ended when it had to; returns since when it was gone."""
    last, free = last_hold(samples, still)
    row(point, planned, f'autark:phone-use last seen {at_(last, still)}, gone {at_(free, still)} from the lock' if last and free else f'last seen {last}, gone {free}',
        f'dumpsys power, {samples}', 'right' if last and free and due - 30 <= last - still <= due + 60 else 'WRONG')
    return free


def nap_row(point, begin, free, still):
    """Whether a nap that the hold kept back began at the first look after it (nap.py, AFTER_HOLD), and not before its end."""
    since = begin - free if free else None
    good = since is not None and -10 <= since <= AFTER_HOLD + 45  # 10 s: how exactly the samples show the end of the hold
    reason = None if good or since is None or since < 0 else rules.fault(list(HAL), begin - since, begin)
    row(point, f'at the first look after the hold was gone: 0 to {AFTER_HOLD} s later (45 s more at most), never before', f'{at_(begin, free)} from there, {at_(begin, still)} from the lock' if free else f'{at_(begin, still)} from the lock; no end of the hold seen',
        'recordings of 1.3 s every 5 s from then on (events.txt)' + (f'; {reason}' if reason else ''), 'right' if good else 'void' if reason else 'WRONG')


def trial_rule():
    control_calls([0, 1, 2])
    trial_once(renewed(), 'samples1.txt')


def trial_once(still, samples):
    """Whether the course came to its end, right or wrong; False: the rig spoiled it."""
    stop = sampler(samples)
    begin = rested('nap', still, FIRST + STARTS + 120)
    if not begin:
        stop(); reason = rules.fault(list(HAL), still, now())
        row('1 first nap and trial', f'a nap begins {FIRST / 60:.0f} min after the lock', f'none within {(now() - still) / 60:.1f} min{"; " + reason if reason else ""}', show(next(iter(logged('nap over', still)), None)), 'void' if reason else 'WRONG')
        return not reason
    over = None
    while now() < still + course():
        over = over or next(iter(logged('nap over', begin)), None)
        if over and MORE not in over[1]:
            break
        pause(1)
    stop(); poll()
    if over and MORE not in over[1]:
        reason = spoiled(over[0])
        row('1 first nap and trial', 'the nap goes on undisturbed until the phone gives it up', f'it ended {at_(over[0], still)} from the lock{"; " + reason if reason else ""}', show(over), 'void' if reason else 'WRONG')
        return False
    free = hold_row('1a Autark lets the processor go', f'{HOLD} s after the lock (30 s less to 60 s more)', samples, still, HOLD)
    keep(lock=still, nap=begin, hold_gone=free, over=over)
    reason = rules.fault(list(HAL), still, begin)  # a microphone that fails is opened anew, and the time counts from there
    good = -5 <= begin - still - FIRST <= STARTS
    row('1b the first nap begins', f'{FIRST} s after the lock (5 s less to {STARTS} s more)', f'{at_(begin, still)} from the lock' + ('' if good or not reason else f'; {reason}'), 'recordings of 1.3 s every 5 s from then on (events.txt)',
        'right' if good else 'void' if reason and begin > still + FIRST else 'WRONG')
    planned = f'{TRIAL} s after the nap began (10 s less to 20 s more): the emulator never sleeps'
    if not over:
        row('1c it gives the nap up', planned, f'no such line within {course() / 60:.0f} min', '', 'WRONG')
    else:
        row('1c it gives the nap up', planned, f'{over[0] - begin:.0f} s after the nap began, {(over[0] - still) / 60:.1f} min after the lock', show(over), 'right' if TRIAL - 10 <= over[0] - begin <= TRIAL + 20 else 'WRONG')
        since = recordings(over[0] + 5)
        whole = len(since) == 1 and since[0][1] is None and since[0][0] <= over[0] + 5 and len(logged('nap over', begin)) == 1
        reason = None if whole else rules.fault(list(HAL), over[0], now())
        row('1d full listening from then on', f'one recording, open without a break until minute {course() / 60:.0f}', f'{len(since)} recording(s) after it, open now: {bool(since) and since[-1][1] is None}{"; " + reason if reason else ""}', json.dumps(since[:4]),
            'right' if whole else 'void' if reason else 'WRONG')
    for take in list(SURE)[:3]:
        for _ in range(3):
            calm(); c = call(take); judge(c)
            row('1e words after it', f'voice {take}, said in full listening: heard', outcome(c), show(c['line']), verdict(c)); again(c)
            if not c['void']:
                break
    return True


# ---------------------------------------------------------------- E2, point 7: the hold renewed by steps of the PC
STEPS_AT = (180, 360, 540)  # after the lock; each begins the hold anew
STAYS = 120                 # so long the nap after it is watched


def renewal():
    """Only this request's begins/done pair. The host clock estimate can be later than both."""
    cursor = len(LOG)
    step(dict(op='ui_tree', args={}, job='probe'))
    end = now() + 15
    start = None
    while now() < end:
        for at, tag, text in LOG[cursor:]:
            cursor += 1
            if tag != 'autark' or not text.startswith('TestStep ui_tree: '):
                continue
            if text == 'TestStep ui_tree: begins' and start is None:
                start = at
            elif start is not None and at >= start and text.split()[2:3] == ['done']:
                return start, (at, text)
            else:
                return None, (at, text)
        pause(0.05)
    return None, None


def renewed_hold():
    point = '7 a hold renewed'
    whole = STEPS_AT[-1] + HOLD + AFTER_HOLD + STAYS
    if not fits(whole + 60):
        row(point, 'planned', 'no time left for it', '', 'void'); return True
    linked(); pace(MIDDLE, holds=True)  # without the hold it would nap two minutes after the lock and after each step
    began = now(); still = renewed()
    if not wait('TestLink: the PC is there', began, 30):
        row(point, 'the stand-in for the PC is there', 'the app did not reach it', '', 'void'); return False
    stop = sampler('samples7.txt'); told = []
    for due in STEPS_AT:
        while now() < still + due:
            pause(0.5)
        at, line = renewal()
        step(dict(op='done', job='probe', args=dict(over=True)))
        told.append((at, line))
        if at is None:
            stop()
            row(point, f'three successful steps, {STEPS_AT} s after the lock', 'missing begins/done pair',
                '; '.join(show(l, 60) or 'nothing' for _, l in told), 'void'); return False
    begin = rested('nap after the renewed hold', still, whole - (now() - still) + 60)
    if begin:
        while now() < max(begin + STAYS, told[-1][0] + HOLD + 30):  # a nap that came too early: the end of the hold is still to be seen
            pause(1)
    stop(); poll(); note('\n'.join(ours(still)))
    samples = hold_samples('samples7.txt', still)
    # A late last sample alone cannot prove the lock stayed held.
    if (not samples or samples[0][0] > still + 15 or samples[-1][0] < told[-1][0] + HOLD + 15
            or any(not 0 < b[0] - a[0] <= 3 for a, b in zip(samples, samples[1:]))):
        row(point, 'continuous sampling through the expected release', 'missing power samples', 'samples7.txt', 'void'); return False
    if any(not held and t < told[-1][0] + HOLD - 30 for t, held in samples):
        row('7a the hold goes on', 'held without a break', 'released early', 'samples7.txt', 'WRONG'); return True
    free = hold_row('7a the hold goes on', f'steps {", ".join(at_(a, still) for a, _ in told)} from the lock: held until {HOLD} s after the last one', 'samples7.txt', still, told[-1][0] - still + HOLD)
    if not begin:
        reason = rules.fault(list(HAL), still, now())
        row('7b then it naps', f'0 to {AFTER_HOLD} s after the hold was gone', f'no nap within {(now() - still) / 60:.1f} min{"; " + reason if reason else ""}', show(next(iter(logged('nap over', still)), None)), 'void' if reason else 'WRONG'); return not reason
    nap_row('7b no nap before, one after the last hold', begin, free, still)
    over = logged('nap over', still)
    early = [o for o in over if o[0] < begin]
    reason = spoiled(over[0][0]) if over and MORE not in over[0][1] else None
    row('7c no trial ran meanwhile', f'no nap ended before, and the nap still goes on after {STAYS} s', f'{len(early)} ended before it; ' + (f'the nap ended {over[-1][0] - begin:.0f} s after it began' if len(over) > len(early) else f'still napping after {now() - begin:.0f} s'),
        show(over[0]) if over else f'no "nap over" from {still:.3f} to {now():.3f}', 'right' if not over else 'void' if reason else 'WRONG')
    return True


# ---------------------------------------------------------------- E2, points 3, 6 and 5: they ask what a nap does, so it begins soon (pace)
def active_recorders(stage):
    """Android pairs riid/active with a separate session line. monitor() cuts off silenced.
    A broken dump is not evidence that the recorder is gone."""
    text = poll()
    body = re.search(r'RecordActivityMonitor[^\n]*\n(.*?)\n\s*Events log: recording activity', text, re.S)
    if not body:
        return None
    note(f'{stage} {now():.3f} RecordActivityMonitor: {body[1].strip() or "empty"}')
    active, pending = {}, None
    for line in body[1].splitlines():
        if not line.strip():
            continue
        header = re.fullmatch(r'\s*riid (\d+); active\? (true|false)\s*', line)
        if header:
            if pending and pending[2] == 'true':
                return None
            pending = header
            continue
        session = re.match(r'\s*session:(\d+) ', line)
        if not pending or not session:
            return None
        if pending[2] == 'true':
            active[(pending[1], session[1])] = line
        pending = None
    return None if pending and pending[2] == 'true' else active


def scrcpy_ids(active, root):
    return {key for key, line in active.items()
            if 'source client=VOICE_COMMUNICATION,' in line and ' -- silenced:false --' in line
            and (' -- uid:2000 --' in line and ' -- pack:com.android.shell --' in line
                 or root and ' -- uid:0 --' in line and re.search(r' -- pack:(?:com.android.shell)? --', line))}


def other_app():
    point = '3 another app has the microphone'
    identity = sh('id -u; getprop ro.boot.qemu; getprop ro.kernel.qemu').split()
    root = identity[:1] == ['0'] and '1' in identity[1:]
    note(f'rooted emulator: {root}')
    begin = rested('nap before the other app', renewed())
    if not begin or not ready(begin):
        return missing(point, begin)
    before = active_recorders('before')
    if before is None or logged('nap over', begin):
        row(point, 'recorders known before start, still napping', 'baseline missing or nap ended', '', 'void'); return False
    at = now()
    stop, runs = recorder()
    try:
        pause(5)
        first = active_recorders('during')
        pause(max(0, at + 25 - now()))
        last = active_recorders('before stop')
        alive = runs()
    finally:
        stop()
    goal = 'new unsilenced scrcpy session at 5 and 25 s, then released'
    matches = scrcpy_ids(first or {}, root) - before.keys()
    if not alive or len(matches) != 1 or matches != scrcpy_ids(last or {}, root) - before.keys():
        row(point, goal, f'no unique live session (running: {alive})', 'drive.txt', 'void'); return False
    key, = matches
    deadline = now() + 8
    while now() < deadline:
        after = active_recorders('after stop')
        if after is not None and key not in after and not (scrcpy_ids(after, root) - before.keys()) and not runs():
            break
        pause(0.25)
    else:
        row(point, goal, f'no confirmed release of {key}', 'drive.txt', 'void'); return False
    gone = now()
    over = logged('nap over', begin)
    row(point, goal, f'riid/session {key}, gone {at_(gone, at)} from start; ' +
        ('nap ended ' + at_(over[0][0], at) if over else 'nap went on'), show(over[0]) if over else 'drive.txt', 'right')
    # A later retry is not evidence about the first eight seconds. Repeat the whole setup on a void call.
    c = judge(call(SURE[0], gone + 8))
    if abs(c['began'] - gone - 8) > 0.5:
        c['void'] = 'missed the 8 s window'
    row(point, 'called 8 s after confirmed release: heard', f'{at_(c["began"], gone)}: {outcome(c)}', show(c['line']), verdict(c))
    again(c)
    control = checked(point + ', control call', 'same clip said once more: heard', tries=1)
    note('\n'.join(ours(at)[-40:])); deaf_or_not('after the other app', gone)
    return not c['void'] and not control['void']


def missing(point, begin):
    over = logged('nap over', begin)[:1] if begin else []
    row(point, 'the phone naps for 17 s', f'the nap ended before: {spoiled(over[0][0]) or "no failure of the rig near it"}' if over else 'no nap began', show(over[0]) if over else '', 'void')
    return False


def refused():
    point = '6 refused microphone'
    begin = rested('nap before the refusal', renewed())
    if not begin or not ready(begin):
        return missing(point, begin)

    def mode():
        text = sh(f'appops get {PKG} RECORD_AUDIO'); note('appops: ' + ' '.join(text.split()))
        uid = [l for l in text.splitlines() if 'Uid mode' in l]
        return uid[0].split('RECORD_AUDIO:')[-1].strip(' ;') if uid else 'default'
    before, at = mode(), now()
    note('set: ' + sh(f'appops set --uid {PKG} RECORD_AUDIO ignore 2>&1').strip())
    took = mode()
    if took != 'ignore':
        sh(f'appops set --uid {PKG} RECORD_AUDIO {before}')
        row(point, 'Android refuses it (appops ignore)', f'this Android did not take it: the mode is "{took}". A microphone that cannot be had was shown in the first proof (D1, a flag in the app)', '', 'void')
        return True  # another try would end the same way
    pause(12)
    said = logged('Hey Autark', at)
    sh(f'appops set --uid {PKG} RECORD_AUDIO {before}'); back = now()
    after = mode()
    row(point, 'Android refuses it for 12 s in the nap (appops ignore)', f'refused, then "{after}" again as before', show(said[0]) if said else 'the app said nothing meanwhile', 'right' if after == before else 'void')
    while now() < back + 60:
        poll(); live = [r for r in recordings(back) if r[1] is None and r[0] > back and now() - r[0] > 3]
        if live:
            break
        pause(1)
    if logged('nap over', begin):
        waited = f'{now() - back:.0f} s after it was allowed again: heard'
        c = checked(point, waited)
    else:  # it still naps: only a call into a look can be heard
        for _ in range(4):
            calm(); look, _p = next_look(); c = call(SURE[0], look + 0.2); judge(c)
            row(point, 'still in the nap, said as a look begins: heard', outcome(c), show(c['line']), verdict(c)); again(c)
            if not c['void']:
                break
    if not c['void']:
        checked(point + ', control call', 'said once more: heard')
    note('\n'.join(ours(at)[-40:]))
    return not c['void']


def agent():
    point = '5 an agent takes hold of the phone'
    sh(f'run-as {PKG} rm -rf files/bubble-take')  # the control calls' kept words: nothing to hand to the stand-in
    linked()
    began = now(); still = renewed()
    link = wait('TestLink: the PC is there', began, 30)
    begin = rested('nap before the agent', still) if link else None
    if not begin or not ready(begin):
        return missing(point, begin) if link else bool(row(point, 'the stand-in for the PC is there', 'the app did not reach it', '', 'void'))
    look, _ = next_look()
    while now() < look + 2.5:
        pause(0.05)
    at = now()
    step(dict(op='key', args=dict(key='wake'), job='probe'))
    over = wait('nap over', at, 12); done = wait('TestStep key: (done|refused|no link)', at, 10)
    held_on = sh('dumpsys power | grep mWakefulness=').strip()
    step(dict(op='done', job='probe', args=dict(over=True)))
    pause(3); note('\n'.join(ours(at)))
    planned = 'its step begins between two looks: "the phone is not alone" within about 5 s'
    if not done or ': done' not in done[1]:
        row(point, planned, 'the app did not take the stand-in\'s step', show(done), 'void'); return False
    good = over and 'the phone is not alone' in over[1] and over[0] - at <= 6.5
    row(point, planned, f'the nap ended {over[0] - at:.2f} s after the step was sent ({held_on})' if over else 'the nap went on for 12 s', show(over), 'right' if good else 'WRONG')
    return True


PC = []


def linked():
    if not PC:
        pc(); PC.append(True)


def three_points():
    control_calls([0, 1, 2])
    left = [other_app, refused, agent, renewed_hold]
    for attempt in range(3):
        for one in list(left):
            if one is not renewed_hold and SOON_NOW != [MIDDLE]:
                soon(MIDDLE)
            if not fits(330):
                row({'other_app': '3', 'refused': '6', 'agent': '5', 'renewed_hold': '7'}[one.__name__], 'once more' if attempt else 'planned', 'no time left for it', '', 'void'); left.remove(one)
            elif guarded(one):
                left.remove(one)


def guarded(one):
    try:
        return one()
    except Exception as wrong:
        broke(one.__name__, wrong); return False


def broke(name, wrong):
    import traceback
    note(traceback.format_exc())
    row(name, '', f'the rig broke: {wrong!r}', '', 'void')


# ---------------------------------------------------------------- naps that begin soon (files/soon, as many bytes as seconds): Autark's hold ends after 7 s,
# while the looks after the lock still go on (WakeLook.SETTLE, 10 s): the last of them then knows when the nap is due
SHORT = 20    # E3 and E4: the next nap may come at once
MIDDLE = 120  # E2: long enough that the calls after a nap that something ended do not fall into the next one
SOON_NOW = []


def pace(seconds, holds=False):
    """After how many quiet seconds the next process naps; 0: as built. `holds`: Autark's own hold stays as built."""
    sh(f'run-as {PKG} ' + ('touch files/holds' if holds else 'rm -f files/holds'))
    sh(f"printf '%{seconds}s' '' | run-as {PKG} sh -c 'cat > {SOON}'" if seconds else f'run-as {PKG} rm -f {SOON}'); SOON_NOW[:] = [] if holds else [seconds]


def soon(seconds=SHORT):
    """From the next process on a nap begins soon: these points ask what a nap does, not when it begins."""
    pace(seconds)
    still = renewed()
    if not logged(f'TestNap: naps after {seconds} s', still - 40):
        raise RuntimeError('the app did not take files/soon')
    return still


def in_nap(name, since, tries=3):
    """Since when the phone of a nap that is 17 s old lay still: `since`, or later where a new process was needed."""
    for _ in range(tries):
        begin = rested(name, since, 150)
        if begin and ready(begin):
            return since
        since = renewed()
    raise RuntimeError('no nap within 150 s, three times')


def repeats():
    control_calls([0, 1, 2, 3, 4])
    # The first call has to end before the next look. Choose once from the proven clips;
    # six gaps and three voices in lockstep used to give every gap the same voice three times.
    # The indices match run 51640201493; the recordings are different. Each is its own control.
    takes = [t for t in (0, 3, 4, 1, 2) if t in SURE and clip_of(t)[1] <= 1.25][:3]
    keep(repeat_voices=takes)
    if not takes:
        row('4 controls', 'three short voices heard in full listening', 'none short enough', 'control calls', 'void')
        return
    todo = [(gap, takes[(i + n) % len(takes)], 1)
            for n in range(len(takes)) for i, gap in enumerate((2, 5, 3, 6, 4, 7))]
    firsts, initial, count = ({gap: [0, 0] for gap in range(2, 8)} for _ in range(3))
    wrong = False
    since = locked = soon()
    while todo:
        gap, take, tries = todo.pop(0)
        point, planned = f'4 repeat {gap} s later, voice {take}, try {tries}', f'first call 2.5 s after a look began, again {gap} s after the first began'
        if not fits(130):
            row(point, planned, 'no time left for it', '', 'void'); continue
        if now() - locked > TRIAL - 130:  # its trial (point 1) would end the nap
            since = locked = renewed()
        kept_since = in_nap(f'nap, gap {gap}', since)
        if kept_since != since:
            since = locked = kept_since
        calm(); look, _ = next_look()
        first = call(take, look + 2.5); second = call(take, first['began'] + gap)
        judge(first, second)
        looks = [r for r in recordings(first['began'] - 9)]
        told = next((r for r in looks if r[0] < first['ended'] and (r[1] is None or r[1] > first['began'])), None)
        near = max((r[0] for r in looks if r[0] <= first['began']), default=first['began'])
        likely, why = rules.expected(second['began'], second['ended'], looks)
        real = second['began'] - first['began']
        void = first['void'] or second['void'] or ('the first call was not between two looks' if told or first['line'] else None) or (f'said {real:.2f} s later, not {gap}' if abs(real - gap) > 0.25 else None)
        happened = f'first {first["began"] - near:.2f} s after a look began: {"heard" if first["line"] else "not heard"}; again {real:.2f} s later: {"HEARD" if second["line"] else "not heard"}. The repeat {why}; by that: {dict(heard="heard", missed="not heard", either="either way")[likely]}'
        over = logged('nap over', first['began'])
        heard = bool(second['line'])
        result = 'void' if void else 'right' if likely == 'either' or heard == (likely == 'heard') else 'WRONG'
        row(point, planned, happened + (f'; does not count: {void}' if void else ''), show(first['line']) or show(second['line']) or show(over[0] if over else None) or f'no line of the app from {first["began"]:.3f} to {now():.3f}', result)
        # A spoiled repeat cannot erase a clean first call. Rig retries never change either first-pass total.
        if tries == 1 and not first['void']:
            firsts[gap][0] += bool(first['line']); firsts[gap][1] += 1
        if not void:
            wrong |= result == 'WRONG'
            count[gap][0] += heard; count[gap][1] += 1
            if tries == 1:
                initial[gap][0] += heard; initial[gap][1] += 1
        elif tries < 3:
            todo.append((gap, take, tries + 1))
        keep(first_calls=firsts, repeats_before_retries=initial, repeats=count)
        if first['line'] or second['line']:
            since = locked = renewed()
        else:
            since = over[-1][0] if over else locked
    known = [f'{gap} s: {a} of {b}' for gap, (a, b) in count.items()]

    def total(calls):
        return f'{sum(a for a, _ in calls.values())} of {sum(b for _, b in calls.values())}'

    summary = f'first calls heard: {total(firsts)}; repeats before rig retries: {total(initial)}; repeats after retries: {total(count)} (' + ', '.join(known) + ')'
    row('4 in all', 'three voices at each gap, first calls between looks', summary, 'the rows above',
        'WRONG' if wrong else 'right' if all(b == 3 for _, b in count.values()) else 'void')


def key_wake(way, cursor):
    """Only a new Android wake of the requested kind. Its clock can be behind even a fresh host estimate."""
    key, reason = (224, 'WAKE_REASON_WAKE_KEY') if way == 'screen key' else (26, 'WAKE_REASON_POWER_BUTTON')
    press(key)
    end = now() + 5
    while now() < end:
        for at, tag, text in LOG[cursor:]:
            cursor += 1
            if tag == 'PowerManagerService' and text.startswith('Waking up ') and re.search(rf'\breason={reason}\b', text):
                return at, text
        pause(0.004)
    return None


def after_waking():
    control_calls([0, 1, 2, 3, 4])
    cells = [(way, shift) for shift in (0.3, 1.0) for way in ('screen key', 'power button', 'tilt')]
    todo = [(way, shift, i // len(cells), SURE[i % len(SURE)], 1)
            for i, (way, shift) in enumerate(cells * 3)]
    count = {f'{way} {shift} s': [0, 0] for way, shift in cells}
    timing = {k: [0, 0] for k in ('early', 'within 50 ms', 'late')}
    tilts = 0
    since = soon()
    fresh_one = True
    while todo:
        way, shift, n, take, tries = todo.pop(0)
        point = f'2 {way}, {shift} s, no. {n + 1}, voice {take}, try {tries}'
        planned = f'words begin {shift} s after the {way}, between two looks: heard'
        if not fits(130):
            row(point, planned, 'no time left for it', '', 'void'); continue
        if not fresh_one:
            since = renewed()
        fresh_one = False
        in_nap(f'nap before {way}', since)
        calm(); clip_of(take)
        trip, off = offset()
        drift = off - clock()
        look, _ = next_look()
        # 'input' needs some tenths of a second itself: sent early enough, it still falls between two looks
        while now() + drift < look + 1.9:
            pause(0.02)
        sent, cursor = now() + drift, len(LOG)
        if way == 'tilt':
            emu('sensor', 'set', 'acceleration', ('3:9:2', '-3:8:-4')[tilts % 2]); tilts += 1
            woke = (now() + drift, 'acceleration command returned')
        else:
            woke = key_wake(way, cursor)
        stamp = f'{point}: sent estimate {sent:.3f}, drift {drift:+.3f} s, trip {trip:.3f} s'
        if not woke:
            note(f'{stamp}, no matching wake: {[text for _, tag, text in LOG[cursor:] if tag == "PowerManagerService"]}')
            row(point, planned, 'no matching Android wake logged within 5 s; not played', stamp, 'void')
            if tries < 3:
                todo.append((way, shift, n, take, tries + 1))
            continue
        at = woke[0]
        c = call(take, at + shift, drift); judge(c)
        over = next(((t, text) for t, tag, text in LOG[cursor:] if tag == 'autark' and t >= at and 'nap over' in text), None)
        recs = recordings(at)
        opened = next((a for a, _ in recs if a >= at), None)
        note(f'{stamp}, trigger {show(woke)}, nap over {show(over)}, recording {opened}')
        real = c['began'] - at
        band = 'early' if real < shift - 0.05 else 'late' if real > shift + 0.05 else 'within 50 ms'
        asleep = not any(a <= at <= (b or 1e12) for a, b in recs)
        void = c['void'] or (f'the words began {real:.2f} s after it, not {shift}' if abs(real - shift) > 0.25 else None) or (None if asleep else 'a look was running just then')
        happened = f'said {real:.3f} s after it ({band}), ' + (f'the microphone open {opened - at:+.3f} s after it: ' if opened else 'no recording began: ')
        happened += outcome(c) if c['void'] or not void else f'{outcome(c)}; does not count: {void}'
        result = 'void' if void else 'right' if c['line'] else 'WRONG'
        if result == 'WRONG':
            calm(); proof = call(take, drift=drift); judge(proof); happened += f'. The same voice a little later: {outcome(proof)}'
        row(point, planned, happened, show(c['line']) or show(over) or show(woke), result)
        if result != 'void':
            for one in (count[f'{way} {shift} s'], timing[band]):
                one[0] += bool(c['line']); one[1] += 1
            keep(after_waking=count, wake_timing=timing)
        elif tries < 3:
            todo.append((way, shift, n, take, tries + 1))
    summary = 'heard after ' + ', '.join(f'{k}: {a} of {b}' for k, (a, b) in count.items())
    summary += '; by actual timing: ' + ', '.join(f'{k}: {a} of {b}' for k, (a, b) in timing.items())
    row('2 in all', 'three calls per action and delay, every call heard', summary, 'the rows above',
        'WRONG' if any(a < b for a, b in count.values()) else 'right' if all(b == 3 for _, b in count.values()) else 'void')


# ---------------------------------------------------------------- E6, point 8: a sound or a small movement keeps it fully awake for 10 minutes, not 30
def shake():
    emu('sensor', 'set', 'acceleration', '0.9:9.7:0.8')  # it lay at 0:9.8:0.8: a turn by some 5 degrees (WakeLay.MOVED)


def passing():
    begin = rested('the first nap', renewed(), FIRST + STARTS + 120)
    if not begin or not ready(begin):
        return missing('8 what passes', begin)
    for point, happens, why in (('8a it is moved a little', shake, 'it was moved'), ('8b a sound', hum, 'a sound')):
        calm(); at = now(); happens()
        over = wait('nap over', at, 15)
        reason = spoiled(over[0]) if over else None
        good = over and why in over[1]
        row(point, f'the nap ends at the next look: "{why}"', f'it ended {over[0] - at:.1f} s after it' + (f'; {reason}' if reason and not good else '') if over else 'the nap went on for 15 s', show(over), 'right' if good else 'void' if reason else 'WRONG')
        if not over:
            return
        begin = rested(f'nap after {why}', over[0], PASSING + STARTS + 60)
        reason = rules.fault(list(HAL), over[0], begin or now())
        planned = f'full listening without a break, then the nap goes on {PASSING} s later (5 s less to {STARTS} s more)'
        if not begin:
            row(point + ', then', planned, f'no nap within {now() - over[0]:.0f} s' + (f'; {reason}' if reason else ''), '', 'void' if reason else 'WRONG'); return
        opened = max(r[0] for r in recordings(over[0] - 8) if r[1] == begin)
        good = -5 <= begin - over[0] - PASSING <= STARTS and opened <= over[0] + 3
        row(point + ', then', planned, f'one recording from {at_(opened, over[0])} to {at_(begin, over[0])}' + (f'; {reason}' if reason and not good else ''), 'recordings (events.txt)', 'right' if good else 'void' if reason else 'WRONG')
        ready(begin)


JOBS = {'E1': trial_rule, 'E2': three_points, 'E3': repeats, 'E4': after_waking, 'E5': trial_rule, 'E6': passing}


def run(job):
    try:
        JOBS[job]()
    except Exception as wrong:
        broke(job, wrong)
    note('TABLE\n' + rules.table(job))
