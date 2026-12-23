# THROWAWAY (task 2.1.171): does the dark listener come back by what it is told, and how fast? events.py <de|en> <voice folder> <out>
# The second of NAMES first (quiet-dark: it has no timer in the dark), then a few of the same with the first (tiny-ear), as far as LAST allows.
# Every result is one line "EVENT {…}" in drive.txt and one entry in events.json; the phone's log of each step lies in out/log-<step>.txt.
import socket
import dark, base
from dark import *

STILL = float(os.environ.get('STILL', '35'))
RARE = 'only the rare look found'
SOONEST, LONGEST = 330, 700  # the rare look comes after 5 minutes, the alarm after 10: whoever comes back only then is seen too
found, offset = [], 0.0


def relay(words):
    """The driver's word to the stand-in for the meeting server; when it was done."""
    with socket.create_connection(('127.0.0.1', 8127), timeout=20) as line:
        line.sendall((words + '\n').encode())
        said = line.makefile().readline().strip()
    if said != 'ok':
        raise RuntimeError(f'relay {words}: {said}')
    return time.time()


def clock():
    """How far the phone's clock is ahead of the runner's."""
    global offset
    before = time.time(); there = float(adb('date +%s.%N')); after = time.time()
    offset = there - (before + after) / 2


def phone(since, until=None):
    """The phone's own log lines with the runner's time, the app's tags only."""
    out = []
    for line in adb('logcat -d -v epoch -s autark heytest AutarkRelay').split('\n'):
        at = re.match(r'\s*(\d+\.\d+)\s+\d+\s+\d+\s+(\w)\s+(.*)', line)
        if at and since <= float(at[1]) - offset <= (until or 9e12):
            out.append((float(at[1]) - offset, at[3]))
    return out


def ours(since, pattern='Hey Autark: '):
    return [(at, line) for at, line in phone(since) if re.search(pattern, line)]


def locks():
    return [one for one in report.held(adb('dumpsys power')) if re.search(r'autark|AudioIn|hotword', one, re.I)]


def alarms():
    return [line.strip()[:200] for line in adb('dumpsys alarm').split('\n') if 'HEY_AUTARK_TRY' in line]


def keep(name, began, facts):
    log = phone(began - 1)
    save(OUT, f'log-{len(found):02d}-{re.sub("[^a-z0-9]+", "-", name.lower())}.txt', '\n'.join(f'{at - began:9.2f} {line}' for at, line in log))
    rare = [at for at, line in log if RARE in line]
    facts = dict(step=name, build=BUILDS[dark.built], rare=[round(at - began, 1) for at in rare], **facts)
    for at in rare:
        whole = phone(began - 1200, at + 0.01)[-31:]
        with open(OUT + '/rare.txt', 'a', encoding='utf8') as file:
            file.write(f'=== {name}, {at - began:.1f} s after it began\n' + '\n'.join(f'{one - began:9.2f} {line}' for one, line in whole) + '\n')
    found.append(facts)
    save(OUT, 'events.json', json.dumps(found, ensure_ascii=False, indent=1))
    note('EVENT ' + json.dumps(facts, ensure_ascii=False))


def ready():
    """Dark, locked and listening for ten seconds, or everything is set anew."""
    for _ in range(2):
        last = [line for _, line in lines(0) if re.search('PHONE (woke|listener stopped|listening)', line)]
        now = state()
        if last and 'listening, dark true' in last[-1] and now['screen'] != 'Awake' and now['keyguard'] == 'true':
            time.sleep(10)
            return True
        note(f'not ready: {last[-1:]}, {json.dumps(now)}')
        if not wait('PHONE listening, dark true', time.time(), 20):
            prepare('B')
    return False


def step(name, act, takes=1, said=True):
    for take in range(takes):
        if late():
            note(f'{name}: no time left'); return
        began = time.time()
        try:
            began = time.time() if ready() else began
            facts = act(take)
            if said:
                heard = proof(1)
                facts['words'] = [one['after'] for one in heard]
        except Exception as error:  # a broken step is a result too
            facts = dict(error=f'{type(error).__name__}: {error}')
        keep(name, began, dict(take=take, **facts))


def gone_and_back(leave, come, away=20):
    """Something takes the listener's reason away and gives it back: seconds until it let go, seconds until it listens again."""
    def act(take):
        left = leave()
        time.sleep(away)
        stopped = wait('PHONE listener stopped', left - 0.5, 0.1)
        live, held_now = recorders(), locks()
        # an event that ends it early is a result as well: it listened again while the reason still stood
        early = stopped and wait('PHONE listening', stopped[0], 0.1)
        # beside another app's recording it keeps its microphone open and only says that it hears nothing: its own line tells then
        deaf = ours(left - 0.5, 'Hey Autark: not listening')
        back_at = come()
        back = wait('PHONE listening, dark true', back_at - 0.2, SOONEST) if stopped and not early else None
        hears = None
        while deaf and not hears and time.time() < back_at + SOONEST:
            hears = ours(back_at - 0.2, 'Hey Autark: listening')
            time.sleep(0 if hears else 2)
        said = [f'{at - left:.1f} {line}' for at, line in ours(left - 0.5)]
        return dict(let_go=stopped and round(stopped[0] - left, 1), early=early and round(early[0] - left, 1), back=back and round(back[0] - back_at, 1),
                    says_not=deaf and round(deaf[0][0] - left, 1), says_again=hears and round(hears[0][0] - back_at, 1),
                    recorders=live, locks=held_now, said=said, state=state())
    return act


def shell(*command):
    subprocess.run(['adb', *command], capture_output=True, text=True, timeout=30)
    return time.time()


def call_in():
    shell('emu', 'gsm', 'call', '5550100')  # the emulator's own console: no line outside
    time.sleep(5)
    adb('input keyevent 5')
    return time.time() - 5


def call_over():
    shell('emu', 'gsm', 'cancel', '5550100')
    at = time.time()
    if state()['screen'] == 'Awake':
        adb('input keyevent 223')  # the call lit the screen; the phone goes back to the table
    return at


def other(on):
    adb(f'am broadcast -a rig.recorder.{"ON" if on else "OFF"} -p rig.recorder')
    return time.time()


def page_mic(take):
    ok, facts = locked_call(take)  # the page's stand-in call: it holds the page's own microphone for some seconds
    over = wait('page: call over', facts['before'] and time.time() - 60, 30)
    back = over and wait('PHONE listening, dark true', over[0] - 0.2, SOONEST)
    return dict(ok=ok, call=facts.get('call'), stands=facts.get('stands'), over=bool(over), back=back and round(back[0] - over[0], 1))


def switch(take):
    with_it = locks()
    off = time.time(); tell(cmd='hotword', on=False); time.sleep(10)
    without = locks(); stopped = wait('PHONE listener stopped', off, 0.1); rec = recording()
    on = time.time(); tell(cmd='hotword', on=True)
    back = wait('PHONE listening, dark true', on, SOONEST); time.sleep(3)
    return dict(on=with_it, off=without, let_go=stopped and round(stopped[0] - off, 1), microphone_when_off=rec, back=back and round(back[0] - on, 1), again=locks())


def silence(seconds, by):
    """The microphone gives digital silence, then the room is there again and somebody speaks at once."""
    def act(take):
        began = time.time()
        said = adb('cmd sensor_privacy enable 0 microphone').strip() if by == 'privacy' else ''
        if by == 'room':
            base.room.on = False
        time.sleep(seconds)
        during, live = [f'{at - began:.1f} {line}' for at, line in ours(began)], recorders()
        if by == 'privacy':
            said += adb('cmd sensor_privacy disable 0 microphone').strip()
        base.room.on = True
        sound = time.time()
        woke, tries = None, 0
        while not woke and time.time() < sound + SOONEST:
            tries += 1
            base.room.play(words(HEY[take % len(HEY)], 0.25, NOTE, take=take))
            woke = wait('PHONE woke', sound, 3)
        heard = woke and round(woke[0] - sound, 1)
        wait('PHONE listening, dark true', time.time() - 1, 60)
        return dict(by=by, seconds=seconds, shell=said[:200], during=during, recorders=live, heard=heard, tries=tries, after=[f'{at - sound:.1f} {line}' for at, line in ours(sound)][:12])
    return act


def whole_note(take):
    time.sleep(60)
    ok, facts = a_note(take)
    return dict(ok=ok, sent=facts['sent'], after_words=facts['after_words'], says=facts['says'])


def tallies(some):
    """The listener's own count, from its lines: rows the net ran for, rows there were, looks so far."""
    out = []
    for at, line in some:
        got = re.search(r'the net ran for (\d+) of (\d+) rows, the gate opened (\d+) times', line)
        looks = re.search(r'; (\d+) looks so far', line)
        if got or looks:
            out.append(dict(at=round(at, 1), line=line[-150:], ran=got and int(got[1]), rows=got and int(got[2]), opened=got and int(got[3]), looks=looks and int(looks[1])))
    return out


def still(uid):
    began = time.time()
    counts = measure('B2', STILL, uid, perf=True)
    facts = json.load(open(sorted(glob.glob(OUT + '/w-*'))[-1] + '/window.json', encoding='utf8'))
    inside = [(at, line) for at, line in phone(facts['began'] - 1, facts['ended'])]
    told = tallies(inside)
    rate = None
    if len(told) > 1 and told[-1]['looks'] is not None and told[0]['looks'] is not None:
        rate = round((told[-1]['looks'] - told[0]['looks']) * 3600 / (told[-1]['at'] - told[0]['at']), 1)
    for one in told:
        one['at'] = round(one['at'] - facts['began'], 1)
    keep('still', began, dict(counts=counts, minutes=STILL, looks_an_hour=rate, tallies=told, lines=[f'{at - facts["began"]:.1f} {line}' for at, line in inside][:80]))


def snap(name, uid):
    text = root(f'sh /data/local/tmp/snap.sh {uid}')
    save(OUT, name, text)
    return report.read_snap(f'{OUT}/{name}')


def cost(first, last, uid):
    got = report.spent(first, last)
    app = [one for one in got['procs'].values() if one['uid'] == str(uid)]
    top = sorted((t for t in got['threads'] if t['pid'] in {one['pid'] for one in app}), key=lambda t: -t['cpu'])[:14]
    return dict(minutes=round(got['wall'] / 60, 1), app_cpu=round(sum(one['cpu'] for one in app), 2), wakes=round(sum(one.get('wakes', 0) for one in app), 2), suspends=got['suspends'],
                threads=[(t['name'], round(t['cpu'], 2), round(t['wakes'], 3)) for t in top])


def away(uid, doze, minutes, leave, come):
    """The PC is away for long. With `doze` the phone is forced into deep Doze first. Hardly a word to the phone meanwhile."""
    def act(take):
        adb('dumpsys battery unplug')
        forced = adb('dumpsys deviceidle force-idle').strip() if doze else ''
        left = relay(leave)
        time.sleep(390)
        early, first, held_early, deep = alarms(), snap(f'away-{doze}-0.txt', uid), locks(), state()
        time.sleep(max(0, left + minutes * 60 - time.time()))
        later, last, held_later, deep_later = alarms(), snap(f'away-{doze}-1.txt', uid), locks(), state()
        came = relay(come)
        back = wait('PHONE listening, dark true', came - 0.2, LONGEST)
        time.sleep(3)
        facts = dict(forced=forced, alarm_at_6_min=early, alarm_at_the_end=later, locks=[held_early, held_later], doze=[deep, deep_later], cost=cost(first, last, uid),
                     back=back and round(back[0] - came, 1), alarm_after=alarms(), state=state(), said=[f'{at - left:.1f} {line}' for at, line in ours(left - 0.5)])
        if doze:
            adb('dumpsys deviceidle unforce')
        return facts
    return act


def some(takes):
    """What takes the listener away in the dark, and gives it back."""
    step('PC gone', gone_and_back(lambda: relay('pc off'), lambda: relay('pc on')), takes)
    step('server gone', gone_and_back(lambda: relay('server off'), lambda: relay('server on')), min(takes, 2))
    step('phone call', gone_and_back(call_in, call_over), takes)
    step('another app records', gone_and_back(lambda: other(True), lambda: other(False)), takes)
    step('the page\'s microphone', page_mic, takes)


def begin(build):
    use(build)
    since = time.time()
    adb('am start -W -n rig.recorder/.Main'); time.sleep(3)  # its service begins while the phone is open, as Android wants it for a microphone
    note('recorder: ' + str(adb('dumpsys activity services rig.recorder').count('isForeground=true')))
    prepare('B')
    if not wait('PHONE listening, dark true', since, 1):
        note('nothing listens in the dark: ' + str(phone(since)[-20:]))


def soon(take):
    """Seconds from the end of the words to the line that they were heard, each on a stream of its own."""
    return dict(words=proof(takes=8, fresh=True), skipped=round(base.room.skipped, 1), breaks=base.room.breaks)


def rest(uid):
    """What run 51231569748 left open: how soon the words are heard, a microphone that stays silent, and the alarm's own try."""
    begin('2')
    step('how soon', soon, said=False)
    step('microphone barred 10 min', silence(600, 'privacy'))
    step('PC out of reach 25 min, Doze', away(uid, True, 25, 'server off', 'server on'))
    begin('1')
    step('how soon', soon, said=False)
    step('microphone barred 10 min', silence(600, 'privacy'))
    adb('dumpsys battery reset')


def barred(seconds):
    """No sound for so long that the pause between two microphones is five minutes, then the room again. When the sound came back."""
    adb('cmd sensor_privacy enable 0 microphone'); time.sleep(seconds)
    adb('cmd sensor_privacy disable 0 microphone'); base.room.on = True
    return time.time()


def twice(take):
    """The words, their take, and 20 s later the words once more: is the phone deaf until the pause from before is over?"""
    began = time.time(); sound = barred(480)
    woke = None
    while not woke and time.time() < sound + SOONEST:
        base.room.play(words(HEY[take % len(HEY)], 0.25, NOTE, take=take)); woke = wait('PHONE woke', sound, 3)
    if not woke:
        return dict(first=None, during=[f'{at - began:.1f} {line}' for at, line in ours(began)])
    time.sleep(max(0, woke[0] + 20 - time.time()))
    again = time.time()
    base.room.play(words(HEY[(take + 1) % len(HEY)], 0.25, NOTE, take=take + 1)); second = wait('PHONE woke', again, 8)
    back = wait('PHONE listening, dark true', woke[0] + 0.5, SOONEST)
    return dict(first=round(woke[0] - sound, 1), second=second and round(second[0] - again, 1), listens_again=back and round(back[0] - woke[0], 1),
                during=[f'{at - began:.1f} {line}' for at, line in ours(began, 'Hey Autark: ')][:40])


def by_hand(take):
    """The sound is back for 75 s and nobody says the words; then something else of ours takes the microphone for a moment."""
    began = time.time(); sound = barred(480); time.sleep(75)
    return dict(sound=round(sound - began, 1), **page_mic(take), during=[f'{at - began:.1f} {line}' for at, line in ours(began)][:40])


def back_and_heard(uid):
    """The PC is out of reach in Doze and comes back, then the words on fresh streams: run 51277973200 missed four of four there, on a stream that ran 90 s late."""
    gone = away(uid, True, 12, 'server off', 'server on')

    def act(take):
        facts = gone(take)
        base.room.on = True
        return dict(facts, fresh=proof(4, fresh=True), gate=[f'{line}' for _, line in ours(time.time() - 240, 'the net ran for')][-6:])
    return act


def main():
    uid = rig()
    adb('logcat -G 16M'); clock()
    note(f'uid {uid}, phone clock ahead by {offset:.3f} s, {BUILDS}')
    if os.environ.get('REST') == 'pause':
        for build in '12':  # before and after the fix, on this one phone
            begin(build)
            step('the words twice after silence', twice, 2)
            step('our own microphone after silence', by_hand, 1)
        step('PC out of reach 12 min, Doze, then the words', back_and_heard(uid), 1, said=False)  # the build with the fix is still on
        adb('dumpsys battery reset')
        return
    if os.environ.get('REST'):
        return rest(uid)
    begin('2')
    step('switch', switch, 2)
    some(3)
    step('silence 12 s', silence(12, 'room'), 2)
    step('silence 100 s', silence(100, 'room'), 2)
    step('microphone barred 50 s', silence(50, 'privacy'), 1)
    step('words whole', whole_note, 4, said=False)
    if not late():
        clock()
        try:
            still(uid)
        except Exception as error:
            note(f'still: {type(error).__name__}: {error}')
        begin('2')
    step('PC out of reach, Doze', away(uid, True, 16.7, 'server off', 'server on'))
    step('PC gone 7 min', away(uid, False, 7.5, 'pc off', 'pc on'))
    if not late():
        begin('1')
        step('switch', switch, 1)
        some(2)
    adb('dumpsys battery reset')


if __name__ == '__main__':
    main()
