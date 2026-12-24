# THROWAWAY: rig.py's rules over the logs of the first nap runs. python -I rig_test.py <folder with art-B1, art-C1, art-C2 ...>
import importlib.util, os, re, sys

spec = importlib.util.spec_from_file_location('rig', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rig.py'))
rig = importlib.util.module_from_spec(spec); spec.loader.exec_module(rig)
bad = 0


def check(name, right):
    global bad
    bad += not right
    print('ok   ' if right else 'FAIL ', name)


for job in ('B1', 'C1', 'C2', 'D1', 'D2'):
    folder = f'{sys.argv[1]}/art-{job}/'
    if not os.path.exists(folder + 'logcat.txt'):
        check(folder + ' is there', False); continue
    lines, stops = [], []
    for line in open(folder + 'logcat.txt', errors='replace'):
        if hit := rig.hal(line):
            lines.append(hit)
        if 'Force stopping com.teydralab' in line:
            stops.append(float(line.split()[0]))
    mic = rig.opened(open(folder + 'bridge.txt', errors='replace'))
    print(f'{job}: {sum(k == "error" for _, k in lines)} errors, {sum(k == "late" for _, k in lines)} late, microphone opened {len(mic)} times')
    for text in open(folder + 'drive.txt', errors='replace'):
        hit = re.search(r'^\S+ +\S+ (.*?): said (\d+\.\d+)-(\d+\.\d+), (HEARD|not heard)', text)
        if not hit:
            continue
        began, ended = float(hit[2]), float(hit[3])
        until = next((s for s in stops if s > ended), None)  # those runs restarted the app at once; the new ones wait
        strict, why = rig.fault(lines, began, ended), rig.fault(lines, began, ended, until)
        print(f'   {hit[4]:9} {hit[1][:60]:60} {why or "counts"}' + (f'   [without the app\'s restart: {strict}]' if strict != why else ''))
        if job == 'B1' and 'after the other app' in hit[1]:
            check('B1: the missed call after the other app is void', why is not None)
        if job in ('C1', 'C2') and hit[4] == 'not heard':
            # the rule may void one for a failure that began long after the words; none may lie where it could have made the phone miss them
            check(f'{job}: no failure before or during the missed call at {began:.1f}, nor while an answer could come', rig.fault(lines, began, ended, ended + 2.4) is None)

call = [(100.0, 'error')]
check('5 s before it counts', rig.fault(call, 105.0, 106.0) is not None)
check('5 s after it counts', rig.fault(call, 94.0, 95.0) is not None)
check('5.1 s after it does not', rig.fault(call, 93.9, 94.9) is None)
check('single late blocks void nothing', rig.fault([(100 + i / 4, 'late') for i in range(40)], 104, 105) is None)
check('a second full of them does', rig.fault([(100 + i / 60, 'late') for i in range(40)], 102, 103) is not None)
blocks = rig.handed(['blocks 1 ' + ' '.join(f'{50 + i * .02:.3f}' for i in range(50)), 'blocks 2 50.001', 'refused 2', 'blocks 3'], 50)
check('a refused stream hands in nothing', len(blocks) == 50)
check('a whole call', rig.short(*rig.share(100, 101, [[99, None]], blocks)) is None)
check('a call half handed in', rig.short(*rig.share(100, 102, [[99, None]], blocks)) is not None)
check('not judged while the microphone is shut', rig.share(100, 101, [[90, 95]], blocks) == (0, 0))
looks = [[100, 101.3], [105, 106.3], [110, 111.3]]
check('between', rig.expected(102.5, 103.6, looks)[0] == 'missed')
check('in a look', rig.expected(105.5, 106.6, looks)[0] == 'heard')
check('cut', rig.expected(104.5, 105.6, looks)[0] == 'either')
rig.row('1', 'a | b', 'c\nd', None, 'right')
check('a table keeps its columns', all(line.count('|') == 6 for line in rig.table('T').splitlines() if line.startswith('|')))
print('failed:', bad); sys.exit(bool(bad))
