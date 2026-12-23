# THROWAWAY (2.1.201): the switch "Hey Autark" turned on in the settings page, so with Autark in front: does the microphone open, and
# is what follows heard and sent? The owner, 23.12.2026, on 0.3.76-beta.6: he taps it on and the microphone does not even record.
# front.py <de|en> <voice folder> <out>
import base
from base import *

NOTE = 'notiere dir, dass wir am Freitag Milch brauchen.' if DE else 'note that we need milk on Friday.'
NOTED = ('freitag', 'milch') if DE else ('friday', 'milk')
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


def allowed():
    found = re.search(r'android\.permission\.RECORD_AUDIO: granted=(\w+)', adb(f'dumpsys package {PKG}'))
    return found and found[1]


def flip(on):
    since = time.time()
    tell(cmd='page', on=on)
    done = wait('PHONE page switch', since, 10)
    note(f'the page\'s switch {"on" if on else "off"}: {done and done[1]}')
    return since


def after(name, since, take):
    """The switch went on at `since`: when the microphone opened, and what becomes of a sentence said now."""
    up = wait('PHONE listening', since, 20)
    time.sleep(2)
    now, open_ = state(), live()
    shot(name.replace(' ', '-').replace(',', ''))
    note(f'{name}: listens after {up and round(up[0] - since, 2)} s, {json.dumps(now)}, allowed {allowed()}, open recordings {open_}, log {applog()}')
    time.sleep(4)
    faults = broken()
    began, end = say(HEY[take % len(HEY)] + ' ' + NOTE, take=take)
    woke = wait('PHONE woke', began, 5)
    line = sent(began, 45) if woke else None
    heard = [text for _, text in lines(began) if 'HEARD' in text]
    good = bool(line) and all(word in line[1].lower() for word in NOTED)
    note(f'{name}: said, woke {bool(woke)}, heard {heard}, sent {line and line[1]}, faults of the emulated sound device {broken() - faults}, log {applog()}')
    table.append((name, up is not None and 'MainActivity' in str(now['front']) and any('silenced:false' in line for line in open_), bool(woke), good))
    time.sleep(6)


def off(name):
    since = flip(False)
    time.sleep(5)
    note(f'{name}, off: stopped {wait("PHONE listener stopped", since, 1) is not None}, front {state()["front"]}, open recordings {live()}, log {applog()}')


base.start()
adb('am start -n ' + APP); time.sleep(6)
for take in range(6):
    out = take % 2 == 0
    tell(cmd='bubble', on=out); time.sleep(3)
    name = f'switched on in front, bubble {"out" if out else "closed"}, {take}'
    off(name)
    after(name, flip(True), take)
    if take == 0 and not table[-1][2]:
        note('no sound came in through gRPC, now through the host microphone')
        base.room.host = True

# the microphone was never allowed: the switch asks for it, and the answer opens it
adb(f'pm revoke {PKG} android.permission.RECORD_AUDIO'); time.sleep(3)
adb(f'pm clear-permission-flags {PKG} android.permission.RECORD_AUDIO user-set user-fixed')
since = time.time()
adb('am start -W -n ' + APP)
note(f'without the right: linked again {wait("PHONE connected", since, 60) is not None}, allowed {allowed()}')
time.sleep(8)
off('without the right')
since = flip(True)
time.sleep(4)
shot('asked')
note(f'asked: front {state()["front"]}, log {applog()}')
for keys in ('61', '61', '61'):  # the first button is "While using the app"
    adb('input keyevent ' + keys); time.sleep(0.6); shot('asked-focus'); adb('input keyevent 66'); time.sleep(3)
    if allowed() == 'true':
        break
since = time.time() - 3
after('switched on in front, the right given then', since, 1)

print()
for name, opened, woke, good in table:
    note(f'RESULT {name}: microphone open in front {opened}, woke {woke}, the sentence sent whole {good}')
