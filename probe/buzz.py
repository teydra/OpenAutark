# THROWAWAY (2.1.201): does the phone vibrate once at "Hey Autark", in every state and setting, and twice when a locked phone drops the take?
# What Android's vibrator service itself lists as played or dropped is the measure. buzz.py <de|en> <voice folder> <out>
import base
from base import *

NOTE = 'notiere dir, dass wir am Freitag Milch brauchen.' if DE else 'note that we need milk on Friday.'
NOTED = ('freitag', 'milch') if DE else ('friday', 'milk')
APP = PKG + '/com.teydralab.autark.android.MainActivity'
table, SEEN = [], set()
N = int(os.environ.get('TAKES', '3'))


def buzzes(name=''):
    """The app's vibrations the service lists and that no earlier look had: Android's own lines, with status, length and purpose."""
    text = adb('dumpsys vibrator_manager') or adb('dumpsys vibrator')
    if name:
        with open(f'{OUT}/vibrator-{name}.txt', 'w') as file:
            file.write(text)
    found = []
    for line in text.split('\n'):
        line = ' '.join(line.split())
        if PKG in line and re.search(r'\d\d:\d\d:\d\d|createTime|startTime', line) and line not in SEEN:
            SEEN.add(line)
            found.append(line[:420])
    return found


def broken():
    """How often the emulator's own sound device failed so far (Android 36's image does, below the app): such a take proves nothing."""
    return adb('logcat -d').count('pcm_readi failed')


def applog():
    return [line[-150:] for line in adb('logcat -d -v epoch -s autark').split('\n') if 'Hey Autark' in line][-4:]


def take_of(name, take, wrong=False, want=1):
    if not listening(time.time() - 1, 40):
        note(f'{name}: nothing listens, log {applog()}')
    time.sleep(5)
    buzzes()
    faults = broken()
    began, end = say(HEY[take % len(HEY)] + ' ' + NOTE, take=take)
    woke = wait('PHONE woke', began, 5)
    soon = buzzes()
    line = sent(began, 45) if woke and not wrong else None
    if wrong:
        time.sleep(14)
    late = buzzes(re.sub(r'\W+', '-', name) + f'-{take}')
    good = bool(line) and all(word in line[1].lower() for word in NOTED)
    note(f'{name} {take}: woke {woke and round(woke[0] - began, 2)}, state {json.dumps(state())}, sent {line and line[1][:160]}, asked {[text for _, text in lines(began) if 'buzz' in text]}, faults of the emulated sound device {broken() - faults}')
    for one in soon:
        note('    at the words: ' + one)
    for one in late:
        note('    later: ' + one)
    table.append((name, bool(woke), len(soon), len(late), good or wrong))
    time.sleep(4)


def run(name, tries=N, **how):
    for take in range(tries):
        try:
            take_of(name, take, **how)
        except Exception as error:
            note(f'{name} {take}: broke off, {type(error).__name__}: {error}')


note('vibrators: ' + adb('cmd vibrator_manager list 2>&1').strip()[:200])
base.start()
run('lit, home', tries=1)
if table and not table[-1][1]:
    note('no sound came in through gRPC, now through the host microphone')
    base.room.host = True
    table.clear()
run('lit, home')
tell(cmd='bubble', on=False); time.sleep(3)
adb('am start -a android.settings.SETTINGS'); time.sleep(4)
run('another app in front, bubble closed')
adb('am start -n ' + APP); time.sleep(6)
run('Autark in front, bubble closed')
adb('input keyevent 3'); time.sleep(3)

adb('settings put system haptic_feedback_enabled 0'); adb('settings put system haptic_feedback_intensity 0')
adb('settings put system notification_vibration_intensity 0'); time.sleep(2)
run('touch and notification vibration off', tries=2)
adb('dumpsys battery unplug'); note('battery saver: ' + adb('cmd power set-mode 1 2>&1; settings get global low_power').strip())
time.sleep(2)
run('and battery saver', tries=2)
adb('cmd power set-mode 0'); adb('dumpsys battery reset')
note('silent: ' + adb('cmd audio set-ringer-mode SILENT 2>&1; settings get global mode_ringer').strip()[:200])
time.sleep(2)
run('and silent', tries=2)
adb('cmd audio set-ringer-mode NORMAL'); adb('settings put global zen_mode 0'); adb('cmd notification set_dnd off')
note('do not disturb: ' + adb('cmd notification set_dnd priority 2>&1; settings get global zen_mode').strip()[:200])
time.sleep(2)
run('do not disturb', tries=2)
adb('cmd notification set_dnd none'); time.sleep(2)
run('do not disturb, total silence', tries=1)
adb('cmd notification set_dnd off')

adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
note('locked: ' + json.dumps(lock()))
run('locked and dark')
adb('input keyevent 224'); time.sleep(2)
run('locked, screen on', tries=2)
note('locked: ' + json.dumps(lock()))
tell(cmd='deaf', what='other')
run('locked and dark, other words', wrong=True)
tell(cmd='deaf', what='')
run('locked and dark, at the end', tries=2)

print()
for name in dict.fromkeys(one[0] for one in table):
    runs = [one[1:] for one in table if one[0] == name]
    note(f'RESULT {name}: {len(runs)} said, {sum(r[0] for r in runs)} woke, vibrations at the words {[r[1] for r in runs]}, later {[r[2] for r in runs]}, as they should {sum(r[3] for r in runs)}')
