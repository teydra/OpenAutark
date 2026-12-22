# Throwaway: a call on the phone, and what other apps, the display and the sound service do to it. RESULT lines say whether the
# agent's tone was really played in the last seconds of each step; REPAIR lines, what brings it back if not.
import re, subprocess, sys, time

OUT, HOLD = sys.argv[1], int(sys.argv[2])
PKG = 'com.teydralab.autark.android.preview'
MAIN = PKG + '/com.teydralab.autark.android.MainActivity'


def adb(*args, limit=40):
    try:
        return subprocess.run(['adb', *args], capture_output=True, text=True, timeout=limit).stdout
    except subprocess.TimeoutExpired:
        return 'TIMEOUT'


def sh(line, limit=40):
    return adb('shell', line, limit=limit)


def say(line):
    print(time.strftime('%H:%M:%S'), line, flush=True)
    with open(OUT + '/drive.txt', 'a') as file:
        file.write('%.1f %s\n' % (time.time(), line))


def js(code):
    sh("am broadcast -a rig.js -p %s --es js '%s'" % (PKG, code))


def heard(seconds=6):
    since = time.time() - seconds
    rows = [line.split() for line in open(OUT + '/sound.txt').read().splitlines()[-200:]]
    rows = [(float(row[1]), float(row[2])) for row in rows if len(row) == 3 and float(row[0]) >= since]
    if not rows:
        return 'no samples', False
    level = sorted(row[0] for row in rows)[len(rows) // 2]
    share = sum(row[0] > 60 for row in rows) / len(rows)
    return 'agent %.0f (%.0f%% of the time), rival %.0f' % (level, share * 100, max(row[1] for row in rows)), share > 0.7


def facts():
    lines = [line for line in adb('logcat', '-d', '-s', 'silent:I').splitlines() if 'facts ' in line]
    return lines[-1].split('facts ', 1)[1] if lines else 'none'


def state(name):
    text = sh('dumpsys audio')
    open('%s/%s-audio.txt' % (OUT, name), 'w').write(text)
    open('%s/%s-flinger.txt' % (OUT, name), 'w').write(sh('dumpsys media.audio_flinger'))
    mode = re.search(r'mode \(internal\) = (\S+)', text) or re.search(r'mMode\s*[:=]\s*(\S+)', text)
    device = re.search(r'(?:Active communication device|mActiveCommunicationDevice)[^\n]*', text)
    stack = re.search(r'Audio Focus stack entries.*?\n\n', text, re.S)
    say('  mode %s | %s' % (mode.group(1) if mode else '?', device.group(0)[:160] if device else 'device ?'))
    for line in (stack.group(0).splitlines()[1:5] if stack else []):
        say('  focus ' + line.strip()[:220])


count = 0


def step(name, action, watch=12, during=0):
    global count
    count += 1
    name = '%02d-%s' % (count, name)
    say('STEP ' + name)
    action()
    if during:
        time.sleep(during)
        line, ok = heard(3)
        say('RESULT %s during: %s %s' % (name, 'HEARD' if ok else 'SILENT', line))
    time.sleep(watch)
    line, ok = heard()
    say('RESULT %s: %s %s' % (name, 'HEARD' if ok else 'SILENT', line))
    say('  ' + facts())
    state(name)
    if ok:
        return
    for way in ('rig.play()', 'rig.replay()', 'rig.renew()', 'rig.restart()'):
        js(way)
        time.sleep(9 if way != 'rig.restart()' else 14)
        line, ok = heard(4)
        say('REPAIR %s %s: %s %s | %s' % (name, way, 'HEARD' if ok else 'SILENT', line, facts()))
        if ok:
            return


def rival(act, sec=6):
    return lambda: sh('am start -n rig.rival/.Rival --es act %s --ei sec %d' % (act, sec))


def back():
    sh('am start -n ' + MAIN)


def home():
    sh('input keyevent 3')


def display():
    sh('input keyevent 223')
    time.sleep(30)
    line, ok = heard()
    say('RESULT display off: %s %s' % ('HEARD' if ok else 'SILENT', line))
    sh('input keyevent 224; wm dismiss-keyguard')


def phone():
    adb('emu', 'gsm', 'call', '5551234')
    time.sleep(5)
    adb('emu', 'gsm', 'accept', '5551234')
    time.sleep(8)
    line, ok = heard(4)
    say('RESULT phone call running: %s %s' % ('HEARD' if ok else 'SILENT', line))
    adb('emu', 'gsm', 'cancel', '5551234')


def fall():
    sh('su 0 pkill -f audioserver')


def fall_behind():
    home()
    time.sleep(2)
    fall()


step('baseline', lambda: js('rig.start()'), 15)
step('behind', home, 10)
step('back', back, 8)
step('other-app-opened', rival('none'), 8)
step('voice-note', rival('note'), 10, 4)
step('note-at-the-ear', rival('ear'), 10, 4)
step('voice-recording', rival('record'), 10, 4)
step('back-again', back, 8)
step('other-call', rival('call', 8), 14, 5)
step('back-after-call', back, 8)
step('other-call-stays', rival('keep'), 10)
step('back-while-it-stays', back, 8)
step('it-lets-go', rival('let'), 10)
step('back-after-that', back, 8)
step('sloppy-app', rival('normal'), 10)
step('back-after-sloppy', back, 8)
step('display-off-on', display, 10)
step('phone-call', phone, 12)
step('back-after-phone-call', back, 8)
step('sound-service-restarts', fall, 20)
step('sound-service-restarts-behind', fall_behind, 20)
step('back-after-restart', back, 8)
if HOLD:
    js('rig.restart()')
    began = time.time()
    time.sleep(20)
    while time.time() - began < HOLD:
        line, ok = heard(25)
        say('HOLD %d s: %s %s' % (time.time() - began, 'HEARD' if ok else 'SILENT', line))
        time.sleep(30)
    step('after-the-hold', lambda: None, 2)
