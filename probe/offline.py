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
    return float(adb('date +%s').strip() or 0)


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
    since = phone_now()
    base.say(HEY[take % len(HEY)] + ' ' + SAY[name], take=take)
    woke = until('woke, dark true', since, 8)
    over = until(r'turn over', since, 60) if woke else None
    time.sleep(3)
    said = [f'{at - since:.0f} {line[:160]}' for at, line in log(since)]
    return bool(woke), dict(before=before, woke=woke and round(woke[0] - since, 1), over=over and round(over[0] - since, 1), kept=len(kept()), log=said[-24:])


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
    verdict('the network is off', network(False))
    time.sleep(8)
    ear, live = ears(phone_now()), [one for one in recorders() if PKG in one]
    say_so = notice()
    verdict('locked without a network the phone listens and says so', ear and live, ear=ear, recorders=live, notice=say_so, autark=[line for _, line in log(0) if 'kept until a PC' in line][-2:])
    time.sleep(4)
    for name, take in (('plain', 0), ('call', 1)):
        for again in range(3):  # a computer voice the ear misses says nothing about what comes after the words
            woke, facts = offline_take(name, take + again)
            note(f'{name} take {take + again}: {json.dumps(facts, ensure_ascii=False)}')
            if woke:
                break
            time.sleep(6)
        verdict(f'offline and locked: "{name}" wakes it, is taken down and kept', woke and facts['over'] and facts['kept'] == (1 if name == 'plain' else 2), tries=again + 1, **facts)
        ears(0); time.sleep(6)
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
            third, facts = offline_take('bread', 2 + again)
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
    """The link goes, or comes back, in the middle of a locked sentence."""
    began = time.time()
    if off_first:
        network(False)
    note('locked: ' + json.dumps(lock()))
    ears(0); time.sleep(10)
    for take in range(3):
        since, spoke = phone_now(), time.time()
        parts = (HEY[take % len(HEY)] + ' ' + SAY[one], 6.0, SAY[two])
        first_half = len(words(parts[0], take=take)) / base.RATE
        words(*parts, take=take)
        flips = threading.Timer(first_half + 1.5, lambda: network(off_first))
        flips.start()
        base.say(*parts, take=take)
        flips.join()
        woke = until('woke, dark true', since, 5)
        if woke:
            break
        network(not off_first); time.sleep(8)
    over = until('turn over', since, 70)
    facts = [f'{at - since:.0f} {line[:160]}' for at, line in log(since)][-26:]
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
    verdict(name, woke and all(n == 1 for n in counts.values()) and not [a for a in acts(began) if 'page: call' in a], field=text, sent=gone, entry=waits, counts=counts, over=bool(over), acts=acts(began), log=facts)
    tell(cmd='tap', what='clear'); time.sleep(3)


def control():
    """With its PC the same words do start the (made-up) call: the rig would have shown one."""
    tell(cmd='fixed', read=dict(kind='call', conversationId='c-thomas', name='Thomas'))
    note('locked: ' + json.dumps(lock()))
    ears(0); time.sleep(8)
    for take in range(3):
        began, _ = base.say(HEY[take % len(HEY)] + ' ' + SAY['call'], take=take)
        got = wait('page: call #', began, 45)
        if got:
            break
        time.sleep(8)
    verdict('control: with its PC "call Thomas" does start one', got, line=got and got[1], events=[line[:160] for _, line in lines(began)][-14:])


base.start()
for step in (first, lambda: halves('the link goes in the middle of a locked sentence: no word lost, none twice', 'half1', 'half2', False),
             lambda: halves('the link comes back in the middle of a locked sentence: no word lost, none twice', 'late1', 'late2', True), control):
    try:
        step()
    except Exception as error:  # a broken step is a result, too
        verdict(f'{getattr(step, "__name__", "step")} broke', False, error=f'{type(error).__name__}: {error}')
        network(True)
good = sum(one['ok'] for one in results)
note(f'DONE {good} of {len(results)}')
