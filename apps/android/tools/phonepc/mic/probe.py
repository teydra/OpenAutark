# Throwaway: which way of giving an emulator's microphone a voice is heard? One boot for each variant, then the same recordings.
# argv: apk, speech wav, out folder, python with grpcio-tools
import os, re, subprocess, sys, time

APK, SPEECH, OUT, PY = sys.argv[1:5]
HOME = os.environ['ANDROID_HOME']
ADB, EMU = HOME + '/platform-tools/adb', HOME + '/emulator/emulator'
SERIAL = 'emulator-5554'
HERE = os.path.dirname(os.path.abspath(__file__))
FILES = '/sdcard/Android/data/com.autark.probe.mic/files'
MIC, CAM, VR, VC = '1', '5', '6', '7'


def say(line):
    print(time.strftime('%H:%M:%S'), line, flush=True)
    with open(OUT + '/summary.txt', 'a') as file:
        file.write(line + '\n')


def adb(*args, limit=90):
    try:
        return subprocess.run([ADB, '-s', SERIAL, *args], capture_output=True, text=True, timeout=limit, errors='replace').stdout
    except subprocess.TimeoutExpired:
        return 'TIMEOUT'


class Host:
    """The speech in a loop into the sink whose monitor is the emulator's microphone."""
    child = None

    def start(self):
        self.child = subprocess.Popen(['bash', '-c', f'while :; do paplay --device=mic "{SPEECH}"; done'], start_new_session=True)

    def stop(self):
        if self.child:
            os.killpg(self.child.pid, 15)
            self.child = None
            time.sleep(1)


class Inject:
    """The speech through the emulator's own control (mic-feed.py)."""
    def __init__(self):
        self.child = subprocess.Popen([PY, HERE + '/../mic-feed.py', SPEECH], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self.wait('ready')

    def wait(self, word):
        for line in self.child.stdout:
            if line.strip() == word:
                return
        raise RuntimeError('the feed has ended')

    def tell(self, word):
        self.child.stdin.write(word + '\n')
        self.child.stdin.flush()
        self.wait(word + ' done')

    def start(self): self.tell('start')
    def stop(self): self.tell('stop')


def record(name, how, seconds=8):
    """Starts one recording, or several at once; the answer waits for what they heard."""
    adb('logcat', '-c')
    adb('shell', f'am start -n com.autark.probe.mic/.Mic --es name {name} --es how {how} --ei seconds {seconds}')
    end = time.time() + seconds + 15

    def result():
        found = []
        while time.time() < end and len(found) < len(how.split(',')):
            time.sleep(1)
            found = [line.split('RESULT ', 1)[1] for line in adb('logcat', '-d', '-s', 'MICPROBE:I').splitlines() if 'RESULT ' in line]
        log = adb('logcat', '-d')
        for line in found or [f'{name} {how}: NO RESULT']:
            say(f'  {line} | card late {log.count("was late delivering")}, read errors {log.count("pcm_readi failed")}')
    return result


def healthy(name, times=12):
    """How often is the card alive when it is opened anew?"""
    feed, good = Host(), []
    feed.start()
    try:
        for n in range(times):
            adb('logcat', '-c')
            adb('shell', f'am start -n com.autark.probe.mic/.Mic --es name {name}-o{n} --es how {MIC} --ei seconds 3')
            time.sleep(7)
            log = adb('logcat', '-d')
            found = re.search(r'RESULT \S+ source \d: zeros ([\d.]+)%, rms \S+ sounding ([\d.]+)', log)
            good.append((float(found[1]), f'{found[1]}% zeros/{found[2]} s/{log.count("was late delivering")} late') if found else (100, 'no result'))
    finally:
        feed.stop()
    say(f'  alive in {sum(1 for zeros, _ in good if zeros < 60)} of {times} openings: ' + ' | '.join(text for _, text in good))
    with open(f'{OUT}/{name}/card.txt', 'w') as file:
        file.write(adb('shell', 'getprop | grep -iE "audio|alsa"; uname -r; cat /proc/asound/cards /proc/asound/pcm; su 0 dmesg | grep -iE "snd|sound|virtio" | tail -40'))


def held(name):
    """The card is opened until it lives, and stays open: does everyone who records afterwards hear?"""
    adb('logcat', '-c')
    adb('shell', 'am start -n com.autark.probe.mic/.Mic --ez hold true')
    holds = []
    for _ in range(100):
        time.sleep(2)
        holds = [line.split(': ', 1)[1] for line in adb('logcat', '-d', '-s', 'MICPROBE:I').splitlines() if 'HOLDS' in line]
        if holds:
            break
    say('  ' + (holds[0] if holds else 'NEVER HOLDS'))
    feed = Host()
    record(name + '-quiet', f'{MIC},web')()
    feed.start()
    time.sleep(2)
    for n in (1, 2):
        for how in (MIC, CAM, VR, VC, 'web', f'web,{VR}', f'{VC},{VR}'):
            record(f'{name}-{n}-{how.replace(",", "+")}', how, 5)()
    feed.stop()
    record(name + '-quiet-again', f'{VR},web')()


def heard(name, kind):
    adb('install', '-r', '-g', APK, limit=180)
    adb('shell', 'svc power stayon true; wm dismiss-keyguard; input keyevent 82')
    record(name + '-warm', MIC, 3)()  # the first start of the page
    if kind in ('healthy', 'held'):
        return healthy(name) if kind == 'healthy' else held(name)
    feed = Inject() if kind == 'inject' else Host()
    try:
        record(name + '-silence', f'{MIC},web')()  # the control: no speech, no sound
        for n in (1, 2, 3):  # the speech runs already when the microphone opens
            feed.start()
            time.sleep(2)
            record(f'{name}-before{n}', VR)()
            feed.stop()
        for n in (1, 2):  # the microphone is open first
            result = record(f'{name}-after{n}', VR, 12)
            time.sleep(4)
            feed.start()
            result()
            feed.stop()
        feed.start()
        time.sleep(2)
        for how in (MIC, CAM, VC, 'web', f'web,{VR}'):
            result = record(f'{name}-{how.replace(",", "+")}', how)
            time.sleep(3)
            readers = subprocess.run(['pactl', 'list', 'short', 'source-outputs'], capture_output=True, text=True).stdout.strip()
            result()
            say('    who reads the microphone at PulseAudio: ' + (readers.replace('\n', ' / ').replace('\t', ' ') or 'nobody'))
        feed.stop()
        record(name + '-silence-again', MIC)()
    finally:
        if kind == 'inject':
            feed.child.kill()
        else:
            feed.stop()


def variant(name, flags, kind):
    say(f'== {name}: {" ".join(flags)}, fed by {kind}')
    where = f'{OUT}/{name}'
    os.makedirs(where)
    log = open(where + '/emulator.log', 'w')
    child = subprocess.Popen([EMU, '-avd', 'phone', '-allow-host-audio', '-no-boot-anim', '-no-snapshot', '-wipe-data', '-grpc', '8554', '-gpu', 'swangle', *flags],
                             stdout=log, stderr=log, env={**os.environ, 'QEMU_AUDIO_DRV': 'pa'}, start_new_session=True)
    began = time.time()
    try:
        while adb('shell', 'getprop sys.boot_completed', limit=10).strip() != '1':
            if child.poll() is not None or time.time() - began > 420:
                say(f'  DID NOT START in {time.time() - began:.0f} s, exit {child.poll()}: ' + ' / '.join(open(where + '/emulator.log', errors='replace').read().splitlines()[-6:])[:900])
                return
            time.sleep(2)
        binary = subprocess.run('pgrep -af qemu-system | head -1 | cut -d" " -f2', shell=True, capture_output=True, text=True).stdout.strip()
        say(f'  up after {time.time() - began:.0f} s: {os.path.basename(binary)}')
        time.sleep(15)
        said = open(where + '/emulator.log', errors='replace').read()
        say('  the emulator on sound: ' + (' / '.join(sorted({line.strip() for line in said.splitlines() if re.search('audio driver|host microphone', line)})) or 'nothing'))
        heard(name, kind)
        adb('pull', FILES, where)
    finally:
        adb('emu', 'kill', limit=15)
        try:
            child.wait(40)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, 9)
        subprocess.run('pkill -9 qemu-system', shell=True)
        time.sleep(4)
        log.close()


for one in (('held', ['-qt-hide-window'], 'held'), ('as-it-is', ['-qt-hide-window'], 'healthy'), ('two-cores', ['-qt-hide-window', '-cores', '2'], 'healthy'), ('no-virtio', ['-qt-hide-window', '-feature', '-VirtioSndCard'], 'healthy')):
    try:
        variant(*one)
    except Exception as error:
        say(f'  BROKE OFF: {error!r}')
