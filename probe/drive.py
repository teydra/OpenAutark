# Throwaway: a call on the phone, and what other apps, volume, settings, the display and the sound service do to it – once with the
# app as it was ('base'), once with the repair ('fix'). Heard is what Android's own mixer put out to a speaker in the last seconds
# (dumpsys media.audio_flinger, signal power), not what the page believes.
import re, subprocess, sys, time

OUT, APK, WHICH, HOLD = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
FIX = WHICH == 'fix'
PKG = 'com.teydralab.autark.android.preview'
MAIN = PKG + '/com.teydralab.autark.android.MainActivity'
SPEAKER = re.compile(r'SPEAKER|EARPIECE|HEADSET|BLUETOOTH|USB')


def adb(*args, limit=60):
    try:
        done = subprocess.run(['adb', *args], capture_output=True, text=True, timeout=limit, errors='replace')
        return done.stdout + (done.stderr if done.returncode else '')
    except subprocess.TimeoutExpired:
        return 'TIMEOUT'


def sh(line, limit=60):
    return adb('shell', line, limit=limit)


def say(line):
    print(time.strftime('%H:%M:%S'), WHICH, line, flush=True)
    with open(OUT + '/drive.txt', 'a') as file:
        file.write('%.1f %s %s\n' % (time.time(), WHICH, line))


def js(code):
    sh("am broadcast -a rig.js -p %s --es js '%s'" % (PKG, code))


def clock(text):
    hours, minutes, seconds = text.split(':')
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


def power(text, now, seconds):
    """The mixer's power (dB) of each of the last seconds, the loudest speaker thread; silence counts as -inf."""
    out = [float('-inf')] * seconds
    for thread in re.split(r'\n(?=\S*\s*Output thread )', text):
        device = re.search(r'^\s*Output devices:(.*)$', thread, re.M)
        if not thread.lstrip().startswith('Output thread') or not device or not SPEAKER.search(device.group(1)):
            continue
        block = re.search(r'Signal power history \(resolution: 1000[^\n]*\n((?:\s+\d\d-\d\d [^\n]*\n)*)', thread)
        for row in (block.group(1).splitlines() if block else []):
            stamp, rest = row.strip().split(': ', 1)
            at = clock(stamp.split(' ')[1])
            for value in re.findall(r'-?\d+\.\d|-inf', re.sub(r'sum\(.*', '', rest)):
                ago = now - at - 1
                if 0 <= ago < seconds:
                    out[int(ago)] = max(out[int(ago)], float(value))
                at += 1
    return out


def heard(seconds=6, keep=None):
    text = sh('date +%H:%M:%S.%N; dumpsys media.audio_flinger')
    if keep:
        open('%s/%s-%s-flinger.txt' % (OUT, WHICH, keep), 'w').write(text)
    try:
        levels = power(text, clock(text.split('\n', 1)[0].strip()[:12]), seconds)
    except (ValueError, IndexError) as wrong:
        return 'no reading (%s)' % wrong, False
    ok = sorted(levels)[len(levels) // 2] > -75
    return ' '.join('%.0f' % level for level in reversed(levels)), ok


def word(ok, line):
    loud = any(part not in ('-inf', '') and float(part) > -30 for part in line.split() if re.match(r'-?\d', part))
    return ('HEARD' if ok else 'SILENT') + (' (another app plays too)' if loud else '')


def log():
    return adb('logcat', '-d', '-s', 'silent:I')


def facts():
    lines = [line for line in log().splitlines() if 'facts ' in line]
    return lines[-1].split('facts ', 1)[1] if lines else 'none'


def state(name):
    text = sh('dumpsys audio')
    open('%s/%s-%s-audio.txt' % (OUT, WHICH, name), 'w').write(text)
    mode = re.search(r'mode \(internal\) = (\S+)', text) or re.search(r'mMode\s*[:=]\s*(\S+)', text)
    device = re.search(r'(?:Active communication device|mActiveCommunicationDevice)[^\n]*', text)
    say('  mode %s | %s' % (mode.group(1) if mode else '?', device.group(0)[:140] if device else 'device ?'))
    for line in text.splitlines():
        if 'state:started' in line and 'type:' in line:
            say('  plays ' + ' '.join(re.findall(r'deviceIds?:\S+|type:\S+|u/pid:\S+|usage=\S+|mutedState:\S+', line)))
    stack = re.search(r'Audio Focus stack entries.*?\n\n', text, re.S)
    for line in (stack.group(0).splitlines()[1:4] if stack else []):
        say('  focus ' + ' '.join(re.findall(r'-- pack: \S+|gain: \S+|loss: \S+', line)))


count = 0


def step(name, action, watch=10, during=0):
    global count
    count += 1
    name = '%02d-%s' % (count, name)
    say('STEP ' + name)
    before = len(log().splitlines())
    action()
    if during:
        time.sleep(during)
        line, ok = heard(3)
        say('RESULT %s during: %s %s' % (name, word(ok, line), line))
    time.sleep(watch)
    line, ok = heard(6, name)
    say('RESULT %s: %s %s' % (name, word(ok, line), line))
    say('  ' + facts())
    for told in log().splitlines()[before:]:
        if 'facts ' not in told:
            say('  log ' + told.split('silent  :')[-1].split('silent:')[-1].strip()[:300])
    state(name)
    if not ok:
        js('rig.restart()')
        time.sleep(14)
        line, ok = heard()
        say('  after a new call: %s %s' % (word(ok, line), line))


def rival(act, sec=6):
    return lambda: sh('am start -n rig.rival/.Rival --es act %s --ei sec %d' % (act, sec))


def back():
    sh('am start -n ' + MAIN)


def visit(act, sec=6):
    """The other app does it, then the person comes back."""
    def go():
        rival(act, sec)()
        time.sleep(sec + 4)
        back()
    return go


def display(seconds=25):
    def go():
        sh('input keyevent 223')
        time.sleep(seconds)
        line, ok = heard()
        say('RESULT display off: %s %s' % (word(ok, line), line))
        sh('input keyevent 224; wm dismiss-keyguard')
    return go


def phone():
    adb('emu', 'gsm', 'call', '5551234')
    time.sleep(5)
    adb('emu', 'gsm', 'accept', '5551234')
    time.sleep(8)
    adb('emu', 'gsm', 'cancel', '5551234')
    time.sleep(3)
    back()


def bright():
    for level in (40, 180, 90):
        sh('settings put system screen_brightness %d' % level)
        time.sleep(1)


def volume(level):
    def go():
        say('  volume: ' + sh('cmd audio set-volume 0 %d; cmd media_session volume --stream 0 --get' % level).replace('\n', ' ')[:300])
        time.sleep(1)
        bright()
    return go


def quiet(on):
    return lambda: sh('cmd notification set_dnd %s' % ('priority' if on else 'off'))


say('app ' + adb('install', '-r', '-g', APK, limit=180).strip()[-80:])
adb('logcat', '-c')
sh('dumpsys deviceidle whitelist +' + PKG)
sh('am start -W -n ' + MAIN)
for _ in range(60):
    if 'page up' in log():
        break
    time.sleep(1)
say('  ' + (re.findall(r'page up.*', log()) or ['NO PAGE'])[0])

step('baseline', lambda: js('rig.start()'), 15)
step('settings-change', bright)
step('call-volume-lowest', volume(1))
step('call-volume-none', volume(0))
step('call-volume-back', volume(5))
step('do-not-disturb', quiet(True))
step('do-not-disturb-off', quiet(False))
step('voice-note-and-back', visit('note'))
step('note-at-the-ear-and-back', visit('ear'))
step('recording-and-back', visit('record'))
step('other-call-and-back', visit('call'))
step('other-call-stays-and-back', visit('keep'))
step('it-lets-go-and-back', visit('let'))
step('sloppy-app-and-back', visit('normal'))
step('display-off-on', display())
step('phone-call-and-back', phone, 12)
step('element-paused', lambda: js('rig.pause()'), 14)
step('voice-renewed', lambda: js('rig.renew()'), 14)
step('sound-service-restarts', lambda: sh('su 0 pkill -f audioserver'), 20)
if HOLD:
    js('rig.restart()')
    began = time.time()
    time.sleep(15)
    events = [(100, 'display off a minute', display(60)), (300, 'another app plays for almost three minutes, back', visit('note', 160)), (560, 'a note at the ear, back', visit('ear', 15)), (680, 'display off two minutes', display(120))]
    while time.time() - began < HOLD:
        if events and time.time() - began > events[0][0]:
            _, name, act = events.pop(0)
            say('HOLD event: ' + name)
            act()
            time.sleep(8)
        line, ok = heard(20)
        say('HOLD %d s: %s %s' % (time.time() - began, word(ok, line), line))
        time.sleep(30)
    step('after-the-hold', lambda: None, 2)
say('said by the page: ' + str({kind: len(re.findall(kind, log())) for kind in ('autark.playback', 'offer renew', 'offer', 'call over')}))
