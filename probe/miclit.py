# THROWAWAY: why the emulator's microphone fails while the screen is lit (task 8.1.18). Says nothing, only counts, state after state.
# The driver's log line "pcmRead ... failure" is the emulator's own; frames drawn by the app show whether the app keeps the screen busy.
import base
from base import *

ANIMATIONS = ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale')


def clock():
    return adb('date +%s.%N').strip()


def frames():
    found = re.search(r'Total frames rendered: (\d+)', adb(f'dumpsys gfxinfo {PKG}'))
    return int(found[1]) if found else None


def count(name, seconds=20):
    time.sleep(6)
    before, since, now = frames(), clock(), state()
    host = subprocess.run('top -bn2 -d 8 | grep -A 12 "^top" | tail -11', shell=True, capture_output=True, text=True).stdout
    time.sleep(seconds - 8)
    log = adb(f"logcat -d -v epoch -T {since} | grep ranchu")
    row = dict(name=name, screen=now['screen'], keyguard=now['keyguard'], fails=len(re.findall('pcmRead:222', log)), late=len(re.findall('late delivering', log)),
               opened=len(re.findall('stopping PCM', log)), app_frames=None if before is None else (frames() or 0) - before, up=listening(time.time(), 0), recorders=len(recorders()))
    note('MIC ' + json.dumps(row))
    note('host\n' + host)
    note('phone\n' + '\n'.join(adb('top -b -n 1 -m 8 -d 3').strip().split('\n')[-9:]))


def lit():
    if state()['screen'] != 'Awake' or state()['keyguard'] == 'true':
        unlock()
    adb('input keyevent 3')


def scale(value):
    for one in ANIMATIONS:
        adb(f'settings put global {one} {value}')


base.start()
adb('locksettings set-pin 1234'); adb('settings put secure lock_screen_lock_after_timeout 0')
note('cores ' + adb('nproc').strip() + ', size ' + adb('wm size').strip())
for turn in (1, 2):
    lock(); count(f'dark {turn}')
    lit(); count(f'lit {turn}')
    shot(f'lit-{turn}')
    scale(0); count(f'lit, no animations {turn}')
    adb('wm size 540x1200'); adb('wm density 210'); count(f'lit, no animations, half size {turn}')
    adb('wm size 270x600'); adb('wm density 105'); count(f'lit, no animations, quarter size {turn}')
    adb('wm size reset'); adb('wm density reset'); scale(1)
    adb('am start -a android.settings.SETTINGS'); count(f'lit, settings in front {turn}')
# without the app: the phone's own recorder on the lit screen
lit(); adb(f'am force-stop {PKG}'); time.sleep(4)
subprocess.run(['adb', 'root'], capture_output=True); time.sleep(4)
note('tools: ' + adb('id -u; which tinycap tinymix; ls /dev/snd'))
note('MIC without the app, lit: ' + adb('timeout 12 tinycap /data/local/tmp/a.wav -D 0 -d 0 -c 1 -r 16000 -b 16 -p 320 -n 4 2>&1 | tail -5; ls -l /data/local/tmp/a.wav'))
adb('input keyevent 223'); time.sleep(6)
note('MIC without the app, dark: ' + adb('timeout 12 tinycap /data/local/tmp/b.wav -D 0 -d 0 -c 1 -r 16000 -b 16 -p 320 -n 4 2>&1 | tail -5; ls -l /data/local/tmp/b.wav'))
