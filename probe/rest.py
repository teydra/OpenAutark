# THROWAWAY (2.1.201): "Hey Autark" listens while the bubble is there and rests once the person put it away.
# rest.py <de|en> <voice folder> <out>
import base
from base import *

NOTE = 'notiere dir, dass wir am Freitag Milch brauchen.' if DE else 'note that we need milk on Friday.'
APP = PKG + '/com.teydralab.autark.android.MainActivity'
SEEN = set()
table = []


def applog():
    new = [line for line in adb('logcat -d -v epoch -s autark').split('\n') if 'autark' in line and line not in SEEN]
    SEEN.update(new)
    return [re.sub(r'^\s*(\S+)\s+\d+\s+\d+ ', r'\1 ', line) for line in new][-12:]


def live():
    """The app's own open recordings, as Android's sound service counts them now (not its history of past ones)."""
    text = adb('dumpsys audio')
    part = text[text.find('RecordActivityMonitor'):][:30000].split('Events log')[0]
    return [line.strip() for line in part.split('\n') if 'session:' in line and 'source client=' in line and PKG in line]


def broken():
    """How often the emulator's own sound device failed so far (Android 36's image does, below the app): such a take proves nothing."""
    return adb('logcat -d').count('pcm_readi failed')


def flip(on):
    since = time.time()
    tell(cmd='page', on=on)
    done = wait('PHONE page switch', since, 10)
    note(f'the page\'s switch {"on" if on else "off"}: {done and done[1]}')
    return since


def result(name, ok, facts):
    table.append((name, ok))
    note(f'{name}: {"OK" if ok else "NO"} {json.dumps(facts, ensure_ascii=False)}, log {applog()}')


def stored(key):
    found = re.search(rf'name="{key}"[^/]*?value="([^"]+)"', adb(f'su 0 cat /data/data/{PKG}/shared_prefs/todo_button.xml'))
    return found and found[1]


def put_away(name, act, dark=False):
    """The microphone closes at once, and nobody's words wake it."""
    since = time.time()
    since = act() or since
    stop = wait('PHONE listener stopped', since, 8)
    time.sleep(1)
    rec, hidden = live(), stored('hidden')
    if not dark:
        shot(name.replace(' ', '-').replace(',', ''))
    began, _ = say(HEY[0] + ' ' + NOTE, take=0)
    woke = wait('PHONE woke', began, 5)
    result(name, bool(stop) and not rec and not woke and hidden == 'true', dict(stopped_after=stop and round(stop[0] - since, 2), hidden=hidden, open=rec, woke=woke and woke[1], state=state()))


def back(name, act, take=0, dark=False):
    """It opens at once, and wakes."""
    since = time.time()
    act()
    up = wait('PHONE listening' + (', dark true' if dark else ''), since, 15)
    time.sleep(1.5)
    rec, hidden = live(), stored('hidden')
    if not dark:
        shot(name.replace(' ', '-').replace(',', ''))
    time.sleep(4)
    faults = broken()
    woke = None
    for again in range(3):  # a voice from a machine is missed now and then: that is the net's matter, not this rule's
        began, _ = say(HEY[(take + again) % len(HEY)] + ' ' + NOTE, take=take + again)
        woke = wait('PHONE woke', began, 5)
        line = sent(began, 45) if woke else None
        time.sleep(6)
        if woke:
            break
    result(name, bool(up) and any('silenced:false' in line_ for line_ in rec) and bool(woke) and hidden != 'true',
           dict(opens_after=up and round(up[0] - since, 2), hidden=hidden, open=rec, woke=bool(woke), tries=again + 1, sent=line and line[1], faults=broken() - faults, state=state()))


def drag_to_the_x():
    """The person's own way: the dot dragged onto the red x at the bottom."""
    w, h = map(int, re.search(r'(\d+)x(\d+)', adb('wm size')).groups())
    dp = int(re.findall(r'(\d+)', adb('wm density'))[-1]) / 160
    asked = time.time()
    tell(cmd='fold')
    dot = wait('PHONE dot at', asked, 8)
    note(f'before the drag: {dot and dot[1]}, hidden {stored("hidden")}, listens {listening(time.time() - 1, 15)}')
    if not dot:
        return note('no answer where the bubble stands, nothing dragged')
    left, top, size = map(int, re.search(r'dot at (-?\d+) (-?\d+) size (\d+)', dot[1]).groups())
    x, y = left + size // 2, top + size // 2
    time.sleep(3); shot('before-the-drag')
    to = (w // 2, int(h - (BIN_LIFT + BIN_SIZE / 2) * dp))
    finger = threading.Thread(target=adb, args=(f'input swipe {x} {y} {to[0]} {to[1]} 1800',))
    start = time.time()
    finger.start(); time.sleep(1.3); shot('over-the-x'); finger.join()
    note(f'the finger was down until about {round(time.time() - start, 2)} s')
    note(f'dragged from {x},{y} to {to} on {w}x{h}')
    return start


def bubble(on):
    tell(cmd='bubble', on=on)


BIN_SIZE, BIN_LIFT = 60, 72
base.start()
adb('am start -n ' + APP); time.sleep(5)
back('switched on in front, the bubble is there', lambda: (flip(False), time.sleep(3), flip(True)))
adb('input keyevent 3'); time.sleep(4); shot('home-again')
put_away('dragged onto the red x', drag_to_the_x)
back('brought back', lambda: bubble(True), 1)
adb('am start -n ' + APP); time.sleep(5)
put_away('put away with Autark in front', lambda: bubble(False))
back('switched off and on again while put away', lambda: (flip(False), time.sleep(3), flip(True)), 2)
adb('input keyevent 3'); time.sleep(3)
adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0'); tell(cmd='locked', on=True); time.sleep(2)
back('locked and dark, the bubble was there', lambda: note('locked: ' + json.dumps(lock())), 3, True)
adb('input keyevent 224'); time.sleep(1); note('open again: ' + json.dumps(unlock())); time.sleep(4)
put_away('put away, home screen', lambda: bubble(False))
since = time.time()
note('locked while put away: ' + json.dumps(lock())); time.sleep(4)
began, _ = say(HEY[1] + ' ' + NOTE, take=1)
result('put away, then locked and dark', not live() and not wait('PHONE (woke|listening)', since, 5), dict(open=live(), state=state()))
note('open again: ' + json.dumps(unlock())); time.sleep(3)
result('unlocked again, still put away', not live() and stored('hidden') == 'true', dict(open=live(), hidden=stored('hidden')))
back('brought back at the end', lambda: bubble(True), 4)

print()
for name, ok in table:
    note(f'RESULT {name}: {"OK" if ok else "NO"}')
