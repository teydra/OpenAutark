# THROWAWAY: the spoken proof of task 8.1.28. A locked phone with its network really off hears "Hey Autark" and what follows, keeps it, and
# once the network is back the words stand in the bubble's text field; nothing that was asked for offline begins by itself. Made-up voices.
#   python probe/offline.py <de|en> <voices> <out>
import json, re, subprocess, sys, threading, time
import base
from base import DE, HEY, OUT, PKG, adb, lines, lock, note, recorders, shot, state, tell, unlock, wait, words

SAY = dict(
    plain='die grünen Kisten müssen am Freitag im Büro sein.' if DE else 'the green boxes must be at the office on Friday.',
    call='ruf Thomas an.' if DE else 'call Thomas.',
    bread='kauf nach der Arbeit noch Brot.' if DE else 'buy some bread after work.',
    half1='die Rechnung für das rote Haus' if DE else 'the invoice for the red house',
    half2='geht am Montag nach Berlin.' if DE else 'goes to Berlin on Monday.',
    late1='der blaue Wagen steht noch' if DE else 'the blue car is still parked',
    late2='hinter der alten Schule.' if DE else 'behind the old school.',
)
KEY = dict(
    plain=('kisten', 'freitag') if DE else ('boxes', 'friday'), call=('thomas',), bread=('brot',) if DE else ('bread',),
    half1=('rechnung',) if DE else ('invoice',), half2=('berlin',), late1=('wagen',) if DE else ('car',), late2=('schule',) if DE else ('school',),
)
ACTS = r'page: call|CALL (calls\.said|messages\.send|tasks\.addLine|calls\.)'
results = []


def verdict(name, ok, **facts):
    results.append(dict(name=name, ok=bool(ok), **facts))
    note(f'RESULT {"OK" if ok else "NO"} {name} ' + json.dumps(facts, ensure_ascii=False)[:1500])
    json.dump(results, open(OUT + '/results.json', 'w'), indent=1, ensure_ascii=False)
    return ok


def phone_now():
    got = re.match(r'\d+(\.\d+)?', adb('date +%s.%N').strip())
    return float(got[0]) if got else 0.0


AWAY_S = 330  # longer than the five minutes the dark phone is held awake for a PC that went (WakePace.AWAY_MS)
SAMPLER = 'while :; do echo "T $(date +%s.%N)"; dumpsys power | grep PARTIAL_WAKE_LOCK; sleep 0.4; done'


class Power:
    """What holds the dark phone's processor on, about twice a second: Android's own list of wake locks."""
    def __init__(self):
        self.file = open(OUT + '/power.txt', 'w')
        self.run = subprocess.Popen(['adb', 'shell', SAMPLER], stdout=self.file, stderr=subprocess.DEVNULL)

    def end(self):
        self.run.terminate()
        self.file.close()

    def between(self, since, until):
        out = []
        for line in open(OUT + '/power.txt', encoding='utf8', errors='replace'):
            at, name = re.match(r'T (\d+(?:\.\d+)?)', line), re.search(r"'([^']+)'", line)
            if at:
                out.append((float(at[1]), set()))
            elif name and out:
                out[-1][1].add(name[1])
        return [one for one in out if since <= one[0] <= until]


def holding(samples, since):
    """Who held it: Autark's own lock, an open microphone, both, or neither (with the moments)."""
    own, mic = 'autark:hotword', 'AudioIn'
    return dict(looks=len(samples), both=sum(own in n and mic in n for _, n in samples), only_autark=[round(at - since, 1) for at, n in samples if own in n and mic not in n],
                only_microphone=sum(mic in n and own not in n for _, n in samples), nobody=[round(at - since, 1) for at, n in samples if own not in n and mic not in n],
                names=sorted({name for _, n in samples for name in n}))


def holes(since):
    """Seconds of silence the emulator's own audio driver put into the microphone since then: words lost there say nothing about the app."""
    total = 0
    for line in adb("logcat -d -v epoch | grep 'us of silence'", timeout=90).split('\n'):
        got = re.match(r'\s*(\d+\.\d+) .*inserting (\d+) us', line)
        if got and float(got[1]) >= since:
            total += int(got[2])
    return round(total / 1e6, 1)


def log(since):
    """The phone's own log since then (its clock): the server hears nothing while the network is off."""
    out = []
    for line in adb(f'logcat -d -v epoch -s heytest:* autark:* AndroidRuntime:E', timeout=90).split('\n'):
        got = re.match(r'\s*(\d+\.\d+)\s+\d+\s+\d+ \w (\w+)\s*: (.*)', line)
        if got and float(got[1]) >= since and 'link: ' not in got[3]:
            out.append((float(got[1]), got[3]))
    return out


def until(pattern, since, seconds):
    end = time.time() + seconds
    while time.time() < end:
        for at, line in log(since):
            if re.search(pattern, line):
                return at, line
        time.sleep(1)
    return None


def network(on):
    since = phone_now()
    began = time.time()
    if on:
        adb('cmd connectivity airplane-mode disable'); adb('svc wifi enable'); adb('svc data enable')
        up = wait('PHONE linked', began, 90)
        note(f'network on, linked again after {up and round(up[0] - began, 1)} s')
        return up
    adb('svc wifi disable'); adb('svc data disable'); adb('cmd connectivity airplane-mode enable')
    time.sleep(4)
    ping = adb('ping -c 1 -W 2 10.0.2.2 2>&1 | tail -2').strip().replace('\n', ' ')
    gone = None
    for _ in range(20):
        gone = re.search(r'link: ', adb(f'logcat -d -v epoch -s heytest:W | tail -3'))
        if gone:
            break
        time.sleep(1)
    note(f'network off, link lost {bool(gone)}, ping: {ping[:160]}')
    return bool(gone)


def notice():
    text = adb('dumpsys notification --noredact')
    return sorted({m.strip() for m in re.findall(r'android\.(?:title|text|bigText)=\w+ \(([^)]*(?:Autark|PC)[^)]*)\)', text)})[:6]


def kept():
    """The takes that wait on the phone's disk."""
    return [one for one in adb(f"run-as {PKG} find . -name later.txt 2>/dev/null").split('\n') if one.strip()]


def field():
    """What stands in the bubble's text field, all its lines."""
    file = OUT + '/calls.txt'
    size = len(open(file, encoding='utf8').read())
    tell(cmd='tap', what='field')
    for _ in range(40):
        time.sleep(0.25)
        new = open(file, encoding='utf8').read()[size:]
        got = re.search(r'^\d+ PHONE field: (.*?)(?=^\d{10,} |\Z)', new, re.M | re.S)
        if got:
            time.sleep(0.4)
            new = open(file, encoding='utf8').read()[size:]
            return re.search(r'^\d+ PHONE field: (.*?)(?=^\d{10,} |\Z)', new, re.M | re.S)[1].strip()
    return None


def entries():
    """The outbox's entries that wait for him, with their words."""
    began = time.time()
    tell(cmd='waiting')
    got = wait('PHONE waiting', began, 15)
    return got[1].split('PHONE ', 1)[1] if got else 'no answer'


def landed(since, seconds=120):
    """The field once no take waits any more."""
    end = time.time() + seconds
    while time.time() < end and kept():
        time.sleep(2)
    time.sleep(3)
    return field()


def acts(began):
    return [line[:200] for _, line in lines(began) if re.search(ACTS, line)]


def holds(text, *names):
    low = (text or '').lower()
    return {key: len(re.findall(key, low)) for name in names for key in KEY[name]}


def named(text):
    return bool(re.search(r'autark|hey', (text or '').lower()))


def offline_take(name, take):
    """One sentence to the locked phone without a network; what the phone did, by its own log."""
    before = state()
    words(HEY[take % len(HEY)] + ' ' + SAY[name], take=take)  # its making is no part of the times
    since, here = phone_now(), time.time()
    _, ended = base.say(HEY[take % len(HEY)] + ' ' + SAY[name], take=take)
    woke = until('woke, dark true', since, 8)
    over = until(r'turn over', since, 60) if woke else None
    answer = woke and until('says: ', since, 1)
    time.sleep(3)
    said = [f'{at - since:.0f} {line[:160]}' for at, line in log(since)]
    return bool(woke), dict(before=before, woke=woke and round(woke[0] - since, 1), over=over and round(over[0] - since, 1), quiet_before_it_ends=answer and round(answer[0] - since - (ended - here), 1), emulator_silence=holes(since), kept=len(kept()), log=said[-24:]), since


def screen_words():
    adb('input keyevent 224'); time.sleep(2)
    shot('lockscreen')
    adb('uiautomator dump /sdcard/w.xml'); text = adb('cat /sdcard/w.xml').lower()
    guard = state()
    adb('input keyevent 223'); time.sleep(2)
    return guard, text


def ears(since, seconds=40):
    """The locked phone listens (its last word on it)."""
    end = time.time() + seconds
    while time.time() < end:
        at = [line for _, line in log(0) if re.search('^(listening|listener stopped|woke)', line)]
        if at and at[-1].startswith('listening'):
            return at[-1]
        time.sleep(1)
    return None


def first():
    """Offline, locked: two sentences, one of them asks for a call; the process ends; a third one; then the network."""
    began = time.time()
    note('locked: ' + json.dumps(lock()))
    gone = time.time()
    verdict('the network is off', network(False))
    time.sleep(8)
    ear, live = ears(phone_now()), [one for one in recorders() if PKG in one]
    say_so = notice()
    verdict('locked without a network the phone listens and says so', ear and live, ear=ear, recorders=live, notice=say_so, autark=[line for _, line in log(0) if 'kept until a PC' in line][-2:])
    time.sleep(max(4, gone + AWAY_S - time.time()))
    power = Power()
    time.sleep(6)
    ear, now = ears(0), phone_now()
    held = holding(power.between(now - 5, now), now)
    verdict('more than five minutes without its PC: the phone still listens, and its open microphone alone keeps it on', ear and time.time() - gone > 300 and held['only_microphone'] and not held['nobody'] and not held['only_autark'] and not held['both'],
            away=round(time.time() - gone), held=held, opened_again=len([1 for _, line in log(0) if 'gave no sound: opened again' in line]))
    for name, take in (('plain', 0), ('call', 1)):
        for again in range(3):  # a computer voice the ear misses says nothing about what comes after the words
            woke, facts, since = offline_take(name, take + again)
            note(f'{name} take {take + again}: {json.dumps(facts, ensure_ascii=False)}')
            if woke:
                break
            time.sleep(6)
        verdict(f'offline and locked: "{name}" wakes it, is taken down and kept', woke and facts['over'] and facts['kept'] == (1 if name == 'plain' else 2), tries=again + 1, **facts)
        ear = ears(0)
        time.sleep(6)
        again = [at for at, line in log(since) if line.startswith('listening')]
        if woke:
            held = holding(power.between(since + facts['woke'], again[0] + 2 if again else phone_now()), since)
            verdict(f'"{name}": from the words until it listens again something keeps the dark phone on at every look', ear and again and held['looks'] >= 8 and not held['nobody'], listens_again=again and round(again[0] - since, 1), held=held)
            verdict(f'"{name}": about six seconds of quiet end it', facts['quiet_before_it_ends'] and 4.5 <= facts['quiet_before_it_ends'] <= 12, quiet=facts['quiet_before_it_ends'])
    power.end()
    guard, text = screen_words()
    verdict('the lock screen shows none of the words', guard['keyguard'] == 'true' and not any(key in text for name in ('plain', 'call') for key in KEY[name]), state=guard)

    pid = adb('pidof ' + PKG).strip()
    since = phone_now()
    adb(f'su 0 kill -9 {pid}'); time.sleep(1)
    if adb('pidof ' + PKG).strip() == pid:
        adb(f'run-as {PKG} kill -9 {pid}')
    time.sleep(20)
    ear = ears(0, 60)
    verdict('the app ended without a network: the takes are still there', len(kept()) == 2, pid=pid, now=adb('pidof ' + PKG).strip(), kept=len(kept()), ear=ear)
    third = False
    if ear:
        time.sleep(6)
        for again in range(3):
            third, facts, _ = offline_take('bread', 2 + again)
            if third:
                break
            time.sleep(6)
        verdict('… and the new process hears and keeps the next one', third and facts['kept'] == 3, **facts)

    back = time.time()
    up = network(True)
    if not up:  # the rig's own link after a killed process may need its screen
        adb(f'am start -W -n {PKG}/com.teydralab.autark.android.MainActivity'); up = wait('PHONE linked', back, 60)
    time.sleep(60)
    heard = [line[:200] for _, line in lines(back) if ' HEARD ' in ' ' + line]
    waits = kept()
    verdict('network back, still locked: heard, and nothing begins by itself', up and heard and not acts(back) and state()['keyguard'] == 'true', heard=heard, acts=acts(back), kept=len(waits))
    open_at = time.time()
    note('unlocked: ' + json.dumps(unlock()))
    text = landed(open_at)
    names = ['plain', 'call'] + (['bread'] if third else [])
    counts = holds(text, *names)
    order = [(text or '').lower().find(KEY[name][0]) for name in names]
    verdict('unlocked: the words stand in the text field, once each, in order', counts and all(n == 1 for n in counts.values()) and order == sorted(order), field=text, counts=counts, name_left=named(text))
    tell(cmd='tap', what='open'); time.sleep(3); shot('field')
    time.sleep(25)
    verdict('and still no call, no message, no task from them', not acts(began), acts=acts(began), waiting=len(kept()))
    tell(cmd='tap', what='clear'); time.sleep(3)


def halves(name, one, two, off_first):
    """The link goes, or comes back, in the middle of a locked sentence. Without a PC six seconds of quiet end a take: the pause is
    shorter where it is away from the start."""
    pause, flip = (4.0, 0.5) if off_first else (5.5, 1.5)
    began = time.time()
    if off_first:
        network(False)
    note('locked: ' + json.dumps(lock()))
    ears(0); time.sleep(10)
    for take in range(3):
        since, spoke = phone_now(), time.time()
        parts = (HEY[take % len(HEY)] + ' ' + SAY[one], pause, SAY[two])
        first_half = len(words(parts[0], take=take)) / base.RATE
        words(*parts, take=take)
        flips = threading.Timer(first_half + flip, lambda: network(off_first))
        flips.start()
        base.say(*parts, take=take)
        flips.join()
        woke = until('woke, dark true', since, 5)
        if woke:
            break
        network(not off_first); time.sleep(8)
    over = until('turn over', since, 70)
    facts, silence = [f'{at - since:.0f} {line[:160]}' for at, line in log(since)][-26:], holes(since)
    time.sleep(4)
    if not off_first:
        network(True)
    time.sleep(45)
    note('unlocked: ' + json.dumps(unlock()))
    text = landed(began) or ''
    gone = [line for _, line in lines(began) if re.search(r'CALL messages\.send', line)]
    waits = entries()
    where = text + ' ' + ' '.join(gone) + ' ' + waits  # a take that the PC heard within its own turn goes the way it always went: sent, or an entry that waits
    counts = holds(where, one, two)
    verdict(name, woke and all(n == 1 for n in counts.values()) and not [a for a in acts(began) if 'page: call' in a], field=text, sent=gone, entry=waits, counts=counts, over=bool(over), emulator_silence=silence, acts=acts(began), log=facts)
    tell(cmd='tap', what='clear'); time.sleep(3)


def misheard():
    """No PC in reach, but the phone's own plan hears, and hears the name wrong: nobody can say whether it was called, so the words stay."""
    note('locked: ' + json.dumps(lock()))
    ears(0); time.sleep(8)
    tell(cmd='garble', **{'as': 'Hey Ottawa,', 'first': 'kauf' if DE else 'buy'})
    for take in range(3):
        tell(cmd='away', seconds=100); time.sleep(12)
        ears(0); time.sleep(4)
        here = time.time()
        woke, facts, since = offline_take('bread', take)
        if woke:
            break
    direct = [line[:200] for _, line in lines(here) if re.search(r'"direct":true|^GARBLE', line)]
    wrong = [line for _, line in log(since) if 'wake wrong' in line or 'folded away' in line]
    back = time.time()
    tell(cmd='garble'); tell(cmd='away', seconds=0)
    up = wait('PHONE linked', back, 60)
    time.sleep(25)
    note('unlocked: ' + json.dumps(unlock()))
    text = landed(here) or ''
    where = text + ' ' + entries()
    verdict('no PC, only the phone itself hears, and hears the name wrong: the words are kept', woke and direct and not wrong and up and list(holds(where, 'bread').values()) == [1], field=text, where=where, heard_by_the_phone=direct, folded_away=wrong, **facts)
    tell(cmd='tap', what='clear'); time.sleep(3)


def control():
    """With its PC the same words do start the (made-up) call: the rig would have shown one."""
    tell(cmd='fixed', read=dict(kind='call', conversationId='c-thomas', name='Thomas'))
    note('locked: ' + json.dumps(lock()))
    ears(0); time.sleep(8)
    for take in range(3):
        began, _ = base.say(HEY[take % len(HEY)] + ' ' + SAY['call'], take=take)
        held = wait('waits for the unlock', began, 45)  # a locked phone starts it only once it is unlocked
        if held:
            break
        time.sleep(8)
    note('unlocked: ' + json.dumps(unlock()))
    got = wait('page: call #', began, 40)
    verdict('control: with its PC "call Thomas" does start one, once the phone is unlocked', held and got, line=got and got[1], events=[line[:160] for _, line in lines(began)][-14:])


GAP_S = 270


def on_battery():
    """Charging or not by Android's own word, its two sleep states, and how often the machine under it really slept."""
    text = adb('dumpsys battery')
    return dict(powered=re.findall(r'(\w+) powered: true', text), light=adb('dumpsys deviceidle get light').strip(), deep=adb('dumpsys deviceidle get deep').strip(),
                slept=adb('su 0 cat /sys/power/suspend_stats/success 2>&1').strip()[:40])


def apart():
    """On battery, dark, the PC gone for more than five minutes: two sentences minutes apart, and nobody touches the phone between them."""
    adb('dumpsys battery unplug')
    note('locked: ' + json.dumps(lock()))
    gone = time.time()
    verdict('the network is off', network(False))
    power = Power()
    time.sleep(max(4, gone + AWAY_S - time.time()))
    began, takes = phone_now(), 0
    for name, take in (('plain', 0), ('call', 1)):
        if name == 'call':
            quiet = phone_now()
            time.sleep(GAP_S)
            held, ear, now = holding(power.between(quiet, phone_now()), quiet), ears(0, 1), on_battery()
            verdict('four and a half minutes later the dark phone on battery still listens, and was kept on at every look', ear and held['looks'] > 100 and not held['nobody'] and not now['powered'],
                    ear=ear, battery=now, state=state(), held={**held, 'only_autark': len(held['only_autark'])}, opened_again=len([1 for _, line in log(quiet) if 'gave no sound: opened again' in line]))
        for again in range(3):  # a computer voice the ear misses says nothing about what comes after the words; how many it took stands there
            at = time.time() - gone
            woke, facts, since = offline_take(name, take + again)
            note(f'{name} take {take + again}: {json.dumps(facts, ensure_ascii=False)}')
            if woke:
                break
            time.sleep(6)
        takes += 1
        verdict(f'on battery, {round(at)} s without its PC: "{name}" wakes it, is taken down and kept', woke and facts['over'] and facts['kept'] == takes, tries=again + 1, battery=on_battery(), **facts)
        ears(0); time.sleep(6)
        held = holding(power.between(since + (facts['woke'] or 0), phone_now()), since)
        verdict(f'"{name}": from the words until it listens again the dark phone is kept on at every look', woke and ears(0, 1) and held['looks'] >= 8 and not held['nobody'], held=held)
    back = time.time()
    up = network(True)
    time.sleep(45)
    verdict('network back, still locked: nothing begins by itself', up and not acts(back) and state()['keyguard'] == 'true', acts=acts(back), kept=len(kept()))
    power.end()
    note('unlocked: ' + json.dumps(unlock()))
    text = landed(back)
    counts = holds(text, 'plain', 'call')
    order = [(text or '').lower().find(KEY[name][0]) for name in ('plain', 'call')]
    verdict('unlocked: both sentences stand in the text field, once each, in order', all(n == 1 for n in counts.values()) and order == sorted(order), field=text, counts=counts)
    time.sleep(20)
    verdict('and still no call, no message, no task from them', not acts(back), acts=acts(back))
    adb('dumpsys battery reset')


base.start()
for step in (apart,):
    try:
        step()
    except Exception as error:  # a broken step is a result, too
        verdict(f'{getattr(step, "__name__", "step")} broke', False, error=f'{type(error).__name__}: {error}')
        network(True)
good = sum(one['ok'] for one in results)
note(f'DONE {good} of {len(results)}')
