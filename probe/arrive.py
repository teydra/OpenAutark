# Throwaway: the question after an answer (arrival.ts) on a real Android: in a healthy call it must never find an answer lost,
# and one that had no sound must be found and its voice renewed. The helpers are drive.py's.
exec(open('probe/drive.py').read().split("\nsay('app '")[0])


def talk(name, answers, secs=3, gap=4, level=0.1, during=None):
    """Answers in the call while `during` happens; the page's own count of what came of them."""
    say('STEP ' + name)
    before = len(log().splitlines())
    js('rig.talk("%s",%d,%s,%s,%s)' % (name, answers, secs, gap, level))
    if during:
        during()
    for _ in range(int(answers * (secs + gap)) + 40):
        if 'talk %s ' % name in log():
            break
        time.sleep(1)
    lines = log().splitlines()[before:]
    done = [line.split('talk ', 1)[1] for line in lines if 'talk %s ' % name in line]
    say('RESULT ' + (done[0] if done else name + ' NOT FINISHED'))
    for told in lines:
        if 'facts ' not in told and 'arrival heard' not in told:
            say('  log ' + told.split('silent  :')[-1].split('silent:')[-1].strip()[:200])
    heard_ms = [int(ms) for ms in re.findall(r'arrival heard ms=(\d+)', '\n'.join(lines))]
    say('  sound was ago (ms): %s | %s' % (heard_ms, facts()))


def dark(seconds):
    def go():
        time.sleep(3)
        sh('input keyevent 223')
        time.sleep(seconds)
        sh('input keyevent 224; wm dismiss-keyguard')
    return go


say('app ' + adb('install', '-r', '-g', APK, limit=180).strip()[-80:])
adb('logcat', '-c')
sh('dumpsys deviceidle whitelist +' + PKG)
sh('am start -W -n ' + MAIN)
for _ in range(60):
    if 'page up' in log():
        break
    time.sleep(1)
say('  ' + (re.findall(r'page up.*', log()) or ['NO PAGE'])[0])
js('rig.start()')
time.sleep(15)
line, ok = heard()
say('RESULT tone at the start: %s %s' % (word(ok, line), line))
js('rig.hush()')
time.sleep(6)

talk('in-front', 6)
talk('soft-voice', 4, level=0.02)
talk('long-answer', 2, secs=25)
talk('after-a-long-pause', 2, gap=30)
sh('cmd audio set-volume 0 1')
talk('phone-volume-lowest', 3)
sh('cmd audio set-volume 0 5')
talk('display-off', 12, during=dark(75))
talk('home-screen', 6, during=lambda: sh('input keyevent 3'))
back()
time.sleep(3)
talk('another-app-plays', 8, during=visit('note', 40))
talk('another-app-in-call-mode', 8, during=visit('keep', 40))
talk('real-phone-call', 6, during=phone)
js('rig.renew()')
time.sleep(5)
talk('after-a-renewal', 4)
talk('SILENT-ANSWER', 1, secs=5, gap=12, level=0)
talk('after-the-silent-answer', 4)
talk('SILENT-ANSWER-dark', 1, secs=5, gap=25, level=0, during=dark(25))
talk('after-the-dark-silent-answer', 4)
sh('su 0 pkill -f audioserver')
time.sleep(15)
talk('after-the-sound-service-fell', 4)
if HOLD:
    talk('long-call', HOLD // 12, secs=6, gap=6, during=dark(HOLD // 2))
js('rig.hush()')
say('said by the page: ' + str({kind: len(re.findall(kind, log())) for kind in ('autark.playback', 'offer renew', 'arrival heard', 'arrival LOST')}))