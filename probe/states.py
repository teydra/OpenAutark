# THROWAWAY: "Hey Autark" in every state of the phone (task 2.1.99): the lit bubble is the measure, then the same clips with the bubble
# closed, Autark in front, another app in front, Autark swiped away, locked and dark, its process ended, the phone restarted, the app updated.
# states.py <de|en> <voice folder> <out> – TAKES: how often per state.
import base
from base import *

N = int(os.environ.get('TAKES', '8'))
NOTE = 'notiere dir, dass wir am Freitag Milch brauchen.' if DE else 'note that we need milk on Friday.'  # his own sentence
NOTED = ('freitag', 'milch') if DE else ('friday', 'milk')
APP = PKG + '/com.teydralab.autark.android.MainActivity'


class Ears:
    """What the phone's loudspeaker plays: the emulator's sound goes to the sink 'room'. Only sure while the words go in through gRPC."""
    def __init__(self):
        self.sound, self.began = bytearray(), time.time()
        self.tool = subprocess.Popen(['parec', '--device=room.monitor', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=50'], stdout=subprocess.PIPE)
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        while True:
            some = self.tool.stdout.read(3200)
            if not some:
                return
            self.sound += some
            self.now = time.time()

    def peak(self, since, until):
        """The loudest sample between two times, counted back from the newest one."""
        if base.room.host:
            return None
        time.sleep(max(0, until - time.time() + 0.3))
        last, whole = self.now, bytes(self.sound)
        at = [max(0, len(whole) - 2 * int(max(0, last - when) * RATE)) for when in (since, until)]
        part = np.frombuffer(whole[at[0] & ~1:at[1] & ~1], '<i2')
        return int(np.abs(part.astype(int)).max()) if len(part) else None


# ---------------------------------------------------------------- what the phone shows
def windows():
    """The app's windows over everything: the bubble, its panel, the glow."""
    out = []
    for block in re.split(r'\n\s*Window #\d+ ', adb('dumpsys window windows'))[1:]:
        if PKG in block.split('\n')[0] and 'ACCESSIBILITY_OVERLAY' in block:
            size = re.search(r'mAttrs=\{(\([^ ]*)', block)
            up = re.search(r'isOnScreen=(\w+)', block)
            if not up or up[1] == 'true':
                out.append(size[1] if size else '?')
    return out


def notices():
    """The titles of the app's notices."""
    text = adb('dumpsys notification --noredact').split('mArchive=')[0]
    out = []
    for block in text.split('NotificationRecord(')[1:]:
        title = re.search(r'android\.title=\S+ \((.*?)\)\n', block)
        if 'pkg=' + PKG in block and title and title[1] not in out:
            out.append(title[1])
    return out


SEEN = set()


def applog():
    """What the app itself wrote into the phone's log since the last look."""
    new = [line for line in adb('logcat -d -v epoch -s autark').split('\n') if 'autark' in line and line not in SEEN]
    SEEN.update(new)
    return [re.sub(r'^\s*(\S+)\s+\d+\s+\d+ ', r'\1 ', line) for line in new][-10:]


def look(name):
    """One line on how the phone stands, before a state's takes."""
    note(f'{name}: ' + json.dumps(dict(state(), pid=adb('pidof ' + PKG).strip(), windows=windows(), notices=notices(), recorders=recorders()[-2:], log=applog()), ensure_ascii=False))


# ---------------------------------------------------------------- the takes
def note_take(name, locked=False, closed=True):
    slug = re.sub(r'\W+', '-', name)

    def act(take):
        front = state()['front']
        began, end = say(HEY[take % len(HEY)] + ' ' + NOTE, take=take)
        woke = wait('PHONE woke', began, 5)
        if not woke:
            return False, dict(woke=False, recorders=recorders()[-2:], log=applog())
        if take < 2:
            shot(f'{slug}-{take}-during')
        during = windows()
        line = sent(began, 45)
        done = wait('says: ', end - 1, 12) if locked else None
        heard = ears.peak(done[0] - 0.3, done[0] + 2.5) if done else None
        time.sleep(4)
        if take < 2:
            shot(f'{slug}-{take}-after')
        every = [text for _, text in lines(began) if re.search(r'CALL (tasks\.addLine|messages\.send)', text)]
        text, after = line[1] if line else '', windows()
        now = state()
        facts = dict(woke=True, sent=text, times=len(every), after_words=line and round(line[0] - end, 1), says=done and done[1], loudspeaker=heard,
                     during=during, after=after, front=[front, now['front']], keyguard=now['keyguard'], screen=now['screen'])
        ok = len(every) == 1 and all(word in text.lower() for word in NOTED) and line[0] >= end + 3
        if locked:
            ok = ok and 'lock screen' in text.lower() and bool(done and re.search('Gesendet|Sent', done[1])) and now['keyguard'] == 'true'
        else:
            ok = ok and front == now['front']
        return ok and (not closed or not after), facts
    return act


def call_take(closed=True):
    """"Ruf Thomas an" rings at once, "Stopp" hangs up, and nothing is left on the screen."""
    def act(take):
        front = state()['front']
        since = time.time()
        ok, facts = stop_call(take)
        facts['woke'] = bool(wait('PHONE woke', since, 0.2))
        if not facts['woke']:
            facts['log'] = applog()
            return False, facts
        wait('page: call over', since, 20)
        time.sleep(3)
        facts.update(after=windows(), front=[front, state()['front']])
        return ok and (not closed or not facts['after']), facts
    return act


table = []


def run(name, act, tries=N):
    try:
        look(name)
        phase(name, act, tries=tries)
        runs = results[-1]['runs']
        woke = sum(bool(one.get('woke')) for one in runs)
        table.append((name, tries, woke, results[-1]['good']))
        note(f'COUNT {name}: {tries} said, {woke} woke, {results[-1]["good"]} done as they should; log {applog()}')
    except Exception as error:
        note(f'{name}: broke off, {type(error).__name__}: {error}')


# ---------------------------------------------------------------- the ways into a state
def bubble(on):
    tell(cmd='bubble', on=on)
    time.sleep(3)
    note(f'bubble {"out" if on else "closed"}: windows {windows()}')


def home():
    adb('input keyevent 3')
    time.sleep(2)


def swipe_away():
    adb('am start -n ' + APP); time.sleep(2)
    home()
    adb('input keyevent 187'); time.sleep(3)
    shot('recents')
    wide, high = (int(n) for n in re.search(r'(\d+)x(\d+)', adb('wm size')).groups())
    adb(f'input swipe {wide // 2} {high // 2} {wide // 2} {high // 12} 150'); time.sleep(3)
    shot('swiped')
    home()
    left = [line.strip()[:140] for line in adb('dumpsys activity recents').split('\n') if 'Recent #' in line and PKG in line]
    if left:
        note('the swipe left it there, its window is closed the other way: ' + str(left))
        tell(cmd='finish'); time.sleep(3)
        left = [line.strip()[:140] for line in adb('dumpsys activity recents').split('\n') if 'Recent #' in line and PKG in line]
    note(f'swiped away: in the recent apps {left}, its screen alive: {"MainActivity" in adb("dumpsys activity activities | grep " + PKG)}')


def end_process():
    pid = adb('pidof ' + PKG).strip()
    since = time.time()
    adb(f'su 0 kill -9 {pid}'); time.sleep(1)
    if adb('pidof ' + PKG).strip() == pid:
        adb(f'run-as {PKG} kill -9 {pid}'); time.sleep(1)
    back = wait('PHONE connected', since, 60)
    note(f'process {pid} ended, now {adb("pidof " + PKG).strip()!r}, linked again after {back and round(back[0] - since, 1)} s, screen alive: {"MainActivity" in adb("dumpsys activity activities | grep " + PKG)}')


def restart():
    subprocess.run(['adb', 'reboot'], timeout=60)
    time.sleep(12)
    subprocess.run(['adb', 'wait-for-device'], timeout=400)
    for _ in range(150):
        if adb('getprop sys.boot_completed').strip() == '1':
            break
        time.sleep(2)
    time.sleep(25)
    adb('logcat -G 8M')
    look('restarted, before the first unlock')
    for take in range(2):
        began, _ = say(HEY[take] + ' ' + NOTE, take=take)
        note(f'restarted, before the first unlock take {take}: woke {wait("PHONE woke", began, 4)}')
    since = time.time()
    note('unlocked: ' + json.dumps(unlock()))
    note(f'listens {(lambda at: at and round(at[0] - since, 1))(wait("PHONE listening", since, 90))} s after the first unlock')


def mic_off():
    """The microphone switched off for all apps in Android's quick settings, and on again: the notice may not say that it listens."""
    note('switched off: ' + adb('cmd sensor_privacy enable 0 microphone 2>&1').strip()[:200])
    since = time.time()
    while time.time() < since + 90 and not any('no sound' in one for one in notices()):
        time.sleep(2)
    note(f'microphone off: {round(time.time() - since)} s later the notices say {notices()}; log {applog()}')
    shot('mic-off')
    for take in range(2):
        began, _ = say(HEY[take] + ' ' + NOTE, take=take)
        note(f'microphone off take {take}: woke {wait("PHONE woke", began, 4)}')
    adb('cmd sensor_privacy disable 0 microphone')
    lock(); unlock(); home()
    since = time.time()
    while time.time() < since + 60 and not any('Listening' in one for one in notices()):
        time.sleep(1)
    note(f'microphone on again, {round(time.time() - since)} s after the unlock the notices say {notices()}; log {applog()}')


def update():
    since = time.time()
    done = subprocess.run(['adb', 'install', '-r', '-g', 'app.apk'], capture_output=True, text=True, timeout=300)
    back = wait('PHONE connected', since, 90)
    note(f'updated: {done.stdout.strip()[-60:]}, linked again after {back and round(back[0] - since, 1)} s')


base.start()
ears = Ears()
run('lit bubble', note_take('lit bubble', closed=False))
if not wait('PHONE woke', 0, 1):
    note('no sound came in through gRPC, now through the host microphone')
    base.room.host = True
    results.clear(); table.clear()
    run('lit bubble', note_take('lit bubble', closed=False))
if not wait('PHONE woke', 0, 1):
    note('the microphone brings no sound to the app: nothing after this would count')
    sys.exit(1)

HALF = os.environ.get('HALF', 'both')  # a: the open phone, then locked; b: ended, restarted, updated, the microphone switched off
if HALF != 'b':
    bubble(False)
    run('bubble closed', note_take('bubble closed'))
    run('bubble closed, call', call_take(), tries=N // 2)

    adb('am start -n ' + APP); time.sleep(5)
    shot('autark-in-front')
    run('Autark in front', note_take('Autark in front'))
    run('Autark in front, call', call_take(), tries=N // 2)

    adb('am start -a android.settings.SETTINGS'); time.sleep(3)
    run('Settings in front', note_take('Settings in front'))
    home()

    swipe_away()
    run('swiped away', note_take('swiped away'))

adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
if HALF != 'b':
    note('locked: ' + json.dumps(lock()))
    run('locked and dark', note_take('locked and dark', locked=True))
    with open(OUT + '/audio-locked.txt', 'w') as file:
        file.write(adb('dumpsys audio'))

if HALF != 'a':
    if HALF == 'b':
        bubble(False)
    unlock(); home()
    end_process()
    run('process ended', note_take('process ended'))
    note('locked: ' + json.dumps(lock()))
    run('process ended, locked', note_take('process ended, locked', locked=True), tries=N // 2)
    run('process ended, locked, call', lambda take: locked_call(take) if take else (lambda got: (got[0], dict(got[1], woke=bool(got[1].get('dark')))))(locked_call(take)), tries=2)

    restart()
    shot('restarted')
    run('restarted, never opened', note_take('restarted, never opened'))
    note('locked: ' + json.dumps(lock()))
    run('restarted, locked', note_take('restarted, locked', locked=True))
    with open(OUT + '/audio-restarted.txt', 'w') as file:
        file.write(adb('dumpsys audio'))

    unlock(); home()
    update()
    run('updated, never opened', note_take('updated, never opened'))
    note('locked: ' + json.dumps(lock()))
    run('updated, locked', note_take('updated, locked', locked=True), tries=N // 2)

    unlock(); home()
    mic_off()
    run('microphone off and on again', note_take('microphone off and on again'), tries=N // 2)
    bubble(True)
    run('lit bubble, at the end', note_take('lit bubble at the end', closed=False))
    shot('end')

print()
for name, said, woke, good in table:
    note(f'RESULT {name}: {said} said, {woke} woke, {good} done')
