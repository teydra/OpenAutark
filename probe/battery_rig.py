# THROWAWAY (2.1.171): does battery.py understand a real Android? The emulator's battery is set here, so the right answer is known.
# battery_rig.py <de|en> <voice folder> <out>
import threading
import base
from base import *

ASK = ("dumpsys battery; dumpsys power | grep -E 'mWakefulness=|mLast[A-Za-z]*WakeTime'; "
       "dumpsys audio | sed -n '/RecordActivityMonitor/,$p' | head -200")
STORE = OUT + '/store'
os.makedirs(STORE, exist_ok=True)
taken = 0


def reading():
    global taken
    taken += 1
    name = f'{STORE}/reading-{taken:02d}.txt'
    with open(name, 'w') as file:
        file.write(adb(ASK))
    return name


def tool(*args):
    done = subprocess.run([sys.executable, 'probe/battery.py', *args, '--package', PKG, '--build', 'rig', '--store', STORE], capture_output=True, text=True, timeout=60)
    for line in (done.stdout + done.stderr).strip().split('\n'):
        note('   ' + line[:700])
    return done.returncode, done.stdout


def battery(counter=2500000):
    adb('dumpsys battery unplug'); adb('dumpsys battery set level 50'); adb(f'dumpsys battery set counter {counter}')


def window(state, used, minutes=3):
    battery(); time.sleep(3)
    code, _ = tool('first', reading(), '--state', state)
    if code:
        return False
    time.sleep(minutes * 60)
    battery(2500000 - used); time.sleep(2)
    code, text = tool('last', reading())
    return code == 0 and 'DOES NOT COUNT' not in text


start()
results = {}
battery(); time.sleep(3)
code, text = tool('first', reading(), '--state', 'on')
results['a lit screen is refused'] = code == 2 and 'the screen was on' in text
note('locked: ' + json.dumps(lock())); time.sleep(20)
steps = []
for counter in (2500000, 2499000, 2497500):
    battery(counter); time.sleep(2); steps.append(reading())
code, text = tool('check', *steps)
results['the counter and its smallest step are read'] = 'charge counter yes, smallest step 1000' in text
battery(); adb('dumpsys battery set usb 1'); time.sleep(2)
code, text = tool('first', reading(), '--state', 'on')
results['a charging phone is refused'] = code == 2 and 'it was charging' in text
results['listening on and dark: it counts'] = window('on', 4000)
tell(cmd='locked', on=False); time.sleep(8)
battery(); time.sleep(2)
code, text = tool('first', reading(), '--state', 'on')
results['called on while it does not listen: refused'] = code == 2 and 'not listening' in text
results['listening off: it counts'] = window('off', 1000)
code, text = tool('result')
cost = re.search(r'costs (-?[\d.]+) %', text)
results['3000 of 5000000 µAh in 3 minutes are about 28.8 % a day'] = bool(cost) and abs(float(cost[1]) - 28.8) < 1.5
adb('dumpsys battery reset')
for name, well in results.items():
    note(f'RESULT {"ok    " if well else "FAILED"} {name}')
sys.exit(0 if results and all(results.values()) else 1)
