# Throwaway: which way of giving an emulator's microphone a voice is heard? One boot for each variant, then the same recordings.
# argv: apk, speech wav, out folder, python with grpcio-tools, then the variants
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


def count(name):
    """What happened to the card since the last look."""
    log = adb('logcat', '-d')
    said = [line.split(': ', 1)[1] for line in adb('logcat', '-d', '-s', 'MICPROBE:I').splitlines() if re.search('HOLDS|LOST', line)]
    say(f'  -- {name}: card late {log.count("was late delivering")}, read errors {log.count("pcm_readi failed")}; {" / ".join(said) or "the hold stands"}')
    adb('logcat', '-c')


def take(name, how, seconds=10, meanwhile=None):
    adb('shell', f'am start -n com.autark.probe.mic/.Mic --es name {name} --es how {how} --ei seconds {seconds}')
    began = time.time()
    time.sleep(2)
    if meanwhile:
        meanwhile()
    time.sleep(max(0, began + seconds + 5 - time.time()))
    for line in adb('logcat', '-d', '-s', 'MICPROBE:I').splitlines():
        if f'RESULT {name} ' in line:
            say('  ' + line.split('RESULT ', 1)[1])
    count(name)


def busy():
    """What a proof does to a phone: another app starts, one is compiled anew, the home screen comes."""
    adb('shell', 'am start -a android.settings.SETTINGS')
    adb('shell', 'cmd package compile -f -m speed com.android.settings', limit=120)
    adb('shell', 'input keyevent HOME')


def heard(name, props):
    def services(): return ' | '.join(adb('shell', 'ps -A | grep -i audio').strip().split('\n'))
    say('  audio services: ' + services())
    if props:
        for key, value in props.items():
            adb('shell', f'su 0 setprop ro.hardware.audio.tinyalsa.{key} {value}')
        say('  set: ' + ' '.join(adb('shell', 'getprop | grep tinyalsa').split('\n')))
        adb('shell', "su 0 pkill -f 'hardware.[a]udio'; su 0 pkill audioserver")
        time.sleep(8)
        say('  after: ' + services())
    adb('install', '-r', '-g', APK, limit=180)
    adb('shell', 'svc power stayon true; wm dismiss-keyguard; input keyevent 82')
    bridge = subprocess.Popen([PY, HERE + '/bridge.py', SERIAL], stdout=open(f'{OUT}/{name}/bridge.log', 'w'), stderr=subprocess.STDOUT)
    feed = Host()
    try:
        time.sleep(8)
        adb('logcat', '-c')
        adb('shell', 'am start -n com.autark.probe.mic/.Mic --ez hold true')
        for _ in range(100):
            time.sleep(2)
            if 'HOLDS' in adb('logcat', '-d', '-s', 'MICPROBE:I'):
                break
        count('hold')
        say('  the card: ' + adb('shell', 'su 0 sh -c "cat /proc/asound/card0/pcm*c/sub0/hw_params"').replace('\n', ' '))
        time.sleep(4)
        take(name + '-warm', 'web', 3)
        take(name + '-quiet', f'{VR},web')
        feed.start()
        take(name + '-spoken', f'{VR},web')
        take(name + '-beside', f'{VC},{VR}')
        take(name + '-busy', VR, 30, busy)
        take(name + '-after', f'{VR},web')
        take(name + '-long', MIC, 60)
        feed.stop()
        take(name + '-quiet-again', f'{VR},web')
        with open(f'{OUT}/{name}/logcat.txt', 'w') as file:
            file.write(adb('logcat', '-d'))
    finally:
        feed.stop()
        bridge.kill()


def variant(name, props):
    say(f'== {name}: {props or "as the image comes"}')
    where = f'{OUT}/{name}'
    os.makedirs(where)
    log = open(where + '/emulator.log', 'w')
    child = subprocess.Popen([EMU, '-avd', 'phone', '-allow-host-audio', '-no-boot-anim', '-no-snapshot', '-wipe-data', '-grpc', '8554', '-gpu', 'swangle', '-qt-hide-window'],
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
        heard(name, props)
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


VARIANTS = {
    'plain': {},
    'big-buffer': {'period_size_multiplier': 4, 'period_count': 4},
    'many-periods': {'period_size_multiplier': 4, 'period_count': 16},
    'bigger': {'period_size_multiplier': 8, 'period_count': 8},
}
for one in sys.argv[5:]:
    try:
        variant(one, VARIANTS[one])
    except Exception as error:
        say(f'  BROKE OFF: {error!r}')
