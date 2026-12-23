# THROWAWAY: turns the readings of dark.py into tables. Needs nothing but Python: dark_report.py <out> [<out> …] (works again later on the artifact).
# One folder per window, <out>/w-<number>-<state>-<build>: snap-00.txt … (snap.sh), window.json (dark.py), and the phone's own dumps.
import glob, json, os, re, statistics, sys

HZ = 100  # /proc's tick, USER_HZ, the same on every Android
APP = 'com.teydralab.autark'

# A thread's name (cut to 15 letters by the kernel) → whose code it is.
CLASSES = [
    ('autark-mic', 'MicRun → LiveMic (asks the microphone every 10 ms) → WakeEar → WordEar (the net)'),
    ('autark-connecti', 'PhoneConnection'), ('autark-relay-la', 'RelayLink'), ('autark-relay-re', 'WebSocketClient'),
    ('autark-page-lin', 'PageLink'), ('autark-entrance', 'Entrance'), ('autark-todo', 'TodoButton (jobs)'), ('autark-dictatio', 'Dictation'),
    ('autark-phone-us', 'StepThread / StepDeadline'), ('usage-count', 'UsageCount'),
    ('test-link', 'TestLink (only in this rig)'), ('pool-', 'an executor (TestLink’s writer in this rig)'),
    ('AudioRecord', 'Android: AudioRecord’s own thread'), ('AudioTrack', 'Android: AudioTrack’s own thread'),
    ('binder:', 'Android: calls from other processes'), ('HwBinder', 'Android: calls from other processes'), ('RenderThread', 'Android: drawing'), ('HeapTaskDaemon', 'Android: garbage collector'),
    ('Jit thread', 'Android: compiler'), ('Profile Saver', 'Android: compiler'), ('FinalizerDaemon', 'Android: garbage collector'), ('ReferenceQueue', 'Android: garbage collector'),
    ('Chrome_', 'WebView (the page)'), ('ThreadPool', 'WebView (the page)'), ('CrRenderer', 'WebView (the page)'), ('Compositor', 'WebView (the page)'), ('CrGpu', 'WebView (the page)'), ('Viz', 'WebView (the page)'), ('NetworkService', 'WebView (the page)'),
]


def whose(name, main):
    if main:
        return 'main thread: TodoButton.followWake every 2 s, KeepAlive, UseService'
    return next((what for start, what in CLASSES if name.startswith(start)), 'other')


def ticks(line):
    """/proc stat after the name, which may hold spaces and brackets: (name, utime + stime in seconds)."""
    name = line[line.index('(') + 1:line.rindex(')')]
    rest = line[line.rindex(')') + 2:].split()
    return name, (int(rest[11]) + int(rest[12])) / HZ


def read_snap(path):
    """One reading: {up, cpu, suspends, names {pid: (uid, name)}, procs {pid: seconds}, threads {(pid, tid): {...}}, tcp [...]}."""
    parts, now = {}, None
    for line in open(path, encoding='utf8', errors='replace').read().replace('\r', '').split('\n'):
        head = re.fullmatch(r'== (\w+)', line)
        if head:
            now = parts.setdefault(head[1], [])
        elif now is not None and line.strip():
            now.append(line)
    if 'end' not in parts or not parts.get('uptime'):
        raise ValueError(path + ' is cut off')
    snap = dict(up=float(parts['uptime'][0].split()[0]), took=float(parts['end'][0].split()[0]) - float(parts['uptime'][0].split()[0]),
                suspends=int(parts['suspend'][0]) if parts.get('suspend') else None, names={}, procs={}, threads={}, tcp=[])
    for line in parts.get('cpu', []):
        if line.startswith('cpu '):
            field = [int(n) for n in line.split()[1:]]
            snap['busy'], snap['steal'] = (sum(field[:3]) + sum(field[5:7])) / HZ, (field[7] if len(field) > 7 else 0) / HZ
    for line in parts.get('ps', [])[1:]:
        pid, uid, _, name = line.split(None, 3)
        snap['names'][int(pid)] = (uid, name.strip())
    for line in parts.get('stat', []):
        at = re.match(r'/proc/(\d+)/stat:', line)
        if at:
            snap['procs'][int(at[1])] = ticks(line)[1]
    for line in parts.get('threads', []):
        at = re.match(r'/proc/(\d+)/task/(\d+)/(\w+):(.*)', line)
        if not at:
            continue
        one = snap['threads'].setdefault((int(at[1]), int(at[2])), dict(name='?', cpu=None, ran=None, own=0, forced=0))
        if at[3] == 'stat':
            one['name'], one['cpu'] = ticks(at[4])
        elif at[3] == 'schedstat':
            one['ran'] = int(at[4].split()[0]) / 1e9
        elif at[4].startswith('voluntary'):
            one['own'] = int(at[4].split(':')[1])
        else:
            one['forced'] = int(at[4].split(':')[1])
    for line in parts.get('tcp', []):
        field = line.split()
        if len(field) > 7 and field[0][:-1].isdigit():
            snap['tcp'].append(dict(uid=field[7], to=address(field[2]), state={'01': 'open', '02': 'connecting', '0A': 'listens', '06': 'closing'}.get(field[3], field[3])))
    return snap


def address(text):
    host, port = text.split(':')
    raw = bytes.fromhex(host)
    raw = b''.join(raw[at:at + 4][::-1] for at in range(0, len(raw), 4))
    if len(raw) == 16 and raw[:12] in (bytes(10) + b'\xff\xff', bytes(12)):
        raw = raw[12:]
    return ('.'.join(map(str, raw)) if len(raw) == 4 else raw.hex()) + ':' + str(int(port, 16))


def spent(first, last):
    """What ran between two readings, scaled to one hour (CPU) and one second (wake-ups)."""
    wall = last['up'] - first['up']
    procs, threads = {}, []
    for (pid, tid), end in last['threads'].items():
        begin = first['threads'].get((pid, tid), dict(cpu=0, ran=0, own=0, forced=0))
        if end['cpu'] is None:
            continue
        cpu = end['ran'] - (begin['ran'] or 0) if end['ran'] is not None else end['cpu'] - (begin['cpu'] or 0)
        threads.append(dict(pid=pid, tid=tid, name=end['name'], main=pid == tid, cpu=cpu * 3600 / wall, wakes=(end['own'] - begin['own']) / wall, forced=(end['forced'] - begin['forced']) / wall))
    for pid, end in last['procs'].items():
        uid, name = last['names'].get(pid, ('?', '?'))
        procs[pid] = dict(pid=pid, uid=uid, name=name, new=pid not in first['procs'], cpu=(end - first['procs'].get(pid, 0)) * 3600 / wall)
    for pid, one in procs.items():
        mine = [thread for thread in threads if thread['pid'] == pid]
        if mine:
            one.update(threads=len(mine), of_threads=sum(t['cpu'] for t in mine), wakes=sum(t['wakes'] for t in mine), forced=sum(t['forced'] for t in mine))
    return dict(wall=wall, busy=(last['busy'] - first['busy']) * 3600 / wall, steal=(last['steal'] - first['steal']) * 3600 / wall,
                suspends=None if last['suspends'] is None else last['suspends'] - (first['suspends'] or 0), procs=procs, threads=threads)


def group(one, uid):
    """Which column a process belongs to."""
    if one['uid'] == uid:
        return 'app'
    if one['name'] == 'audioserver' or one['name'].endswith('/audioserver'):
        return 'audioserver'
    if 'audio' in one['name']:
        return 'audio HAL'
    if one['name'] == 'system_server':
        return 'system_server'
    if 'sandboxed_process' in one['name']:
        return 'web page renderer'
    return 'rest'


def file(folder, name):
    try:
        return open(os.path.join(folder, name), encoding='utf8', errors='replace').read()
    except OSError:
        return ''


def traffic(text, uid):
    """The uid's bytes in `dumpsys connectivity trafficcontroller`: the app's map has lines 'uid rxBytes rxPackets txBytes txPackets'."""
    part = text[text.find('mAppUidStatsMap'):] if 'mAppUidStatsMap' in text else ''
    line = re.search(rf'^\s*{uid}\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)', part, re.M)
    return dict(zip(('rx', 'rxp', 'tx', 'txp'), map(int, line.groups()))) if line else None


def held(text):
    """The wake locks held right now: `dumpsys power`."""
    part = re.search(r'^Wake Locks: size=\d+\n((?:[ \t]+.*\n)*)', text, re.M)
    return [line.strip()[:160] for line in part[1].split('\n') if line.strip()] if part else []


def battery_uid(text, uid):
    """The uid's own block in `dumpsys batterystats`, only what tells of wake locks, network, CPU and sound."""
    name = f'u0a{int(uid) - 10000}' if int(uid) >= 10000 else uid
    at = re.search(rf'^  {name}:\n((?:    .*\n)*)', text, re.M)
    lines = at[1].split('\n') if at else []
    keep = [line.strip()[:200] for line in lines if re.search(r'Wake lock|Wakelock|network:|Audio|Total cpu|CPU:|Foreground serv|Mobile|Wi-Fi', line)]
    time = re.search(r'Time on battery: .*', text)
    return dict(time=time and time[0], lines=keep)


def pss(text):
    total = re.search(r'TOTAL PSS:\s+(\d+)', text) or re.search(r'^\s*TOTAL\s+(\d+)', text, re.M)
    rss = re.search(r'TOTAL RSS:\s+(\d+)', text)
    return total and int(total[1]) / 1024, rss and int(rss[1]) / 1024


def window(folder):
    facts = json.loads(file(folder, 'window.json'))
    snaps = [read_snap(path) for path in sorted(glob.glob(folder + '/snap-*.txt'))]
    uid = str(facts['uid'])
    whole = spent(snaps[0], snaps[-1])
    groups = {}
    for one in whole['procs'].values():
        got = groups.setdefault(group(one, uid), dict(cpu=0, wakes=0, forced=0, names=set()))
        got['cpu'] += one.get('of_threads', one['cpu']) if one['new'] else max(one['cpu'], one.get('of_threads', 0))
        got['wakes'] += one.get('wakes', 0); got['forced'] += one.get('forced', 0)
        if one['cpu'] or one['uid'] == uid:
            got['names'].add(one['name'])
    parts = [sum(p['cpu'] for p in spent(a, b)['procs'].values() if p['uid'] == uid) for a, b in zip(snaps, snaps[1:])]
    apps = {pid for pid, one in whole['procs'].items() if one['uid'] == uid}
    before, after = traffic(file(folder, 'traffic-0.txt'), uid), traffic(file(folder, 'traffic-1.txt'), uid)
    memory = {path[path.rindex('meminfo-') + 8:-4]: pss(file(folder, os.path.basename(path))) for path in glob.glob(folder + '/meminfo-*.txt')}
    sockets = [sorted({f'{one["to"]} {one["state"]}' for one in snap['tcp'] if one['uid'] == uid}) for snap in snaps]
    return dict(folder=os.path.basename(folder), state=facts['state'], build=facts.get('build', 'before'), left_out=len(facts['room']['left_out']), skipped=facts['room']['skipped'], valid=facts['valid'], why=facts.get('why'), proof=facts.get('proof'), wall=whole['wall'], groups={k: dict(v, names=sorted(v['names'])) for k, v in groups.items()},
                parts=parts, suspends=whole['suspends'], busy=whole['busy'], steal=whole['steal'], reading=max(snap['took'] for snap in snaps),
                threads=sorted((dict(t, process=whole['procs'][t['pid']]['name'], app=t['pid'] in apps) for t in whole['threads'] if t['pid'] in whole['procs']), key=lambda t: -t['cpu']),
                ended=sum(max(0, one['cpu'] - one['of_threads']) for one in whole['procs'].values() if one['uid'] == uid and 'of_threads' in one),
                bytes=before and after and {key: after[key] - before[key] for key in after}, sockets=sockets, locks=held(file(folder, 'power.txt')), battery=battery_uid(file(folder, 'batterystats.txt'), uid), memory=memory)


RANK = ['before', 'after', 'tiny-ear', 'quiet-dark']
GROUPS = ['app', 'web page renderer', 'audioserver', 'audio HAL', 'system_server', 'rest']


def table(windows):
    out = ['| window | counts | min | ' + ' | '.join(f'{name}, CPU s/h' for name in GROUPS) + ' | app wake-ups/s | app forced switches/s | audioserver + HAL wake-ups/s | app network, kB/h in / out | app memory PSS, MB |',
           '|' + '---|' * (len(GROUPS) + 8)]
    for w in windows:
        cell = lambda name, key='cpu': f'{w["groups"][name][key]:.1f}' if name in w['groups'] else '–'
        sound = sum(w['groups'][name]['wakes'] for name in ('audioserver', 'audio HAL') if name in w['groups'])
        net = f'{w["bytes"]["rx"] * 3.6 / w["wall"]:.1f} / {w["bytes"]["tx"] * 3.6 / w["wall"]:.1f}' if w['bytes'] else '?'
        memory = ', '.join(f'{name} {size[0]:.0f}' for name, size in sorted(w['memory'].items()) if size[0]) or '?'
        out.append(f'| {w["folder"]} | {"yes" if w["valid"] else "NO: " + str(w["why"])} | {w["wall"] / 60:.1f} | ' + ' | '.join(cell(name) for name in GROUPS)
                   + f' | {cell("app", "wakes")} | {cell("app", "forced")} | {sound:.1f} | {net} | {memory} |')
    return '\n'.join(out)


def busiest(w, count=12):
    out = [f'\n### {w["folder"]}: the busiest threads', '| process | thread | whose | CPU s/h | wake-ups/s |', '|---|---|---|---|---|']
    of_app = [t for t in w['threads'] if t['app']][:count]
    others = [t for t in w['threads'] if not t['app'] and t['process'] != 'system_server'][:5]
    for t in of_app + others:
        out.append(f'| {t["process"][-40:]} | {t["name"]} | {whose(t["name"], t["main"]) if t["app"] else "Android"} | {t["cpu"]:.2f} | {t["wakes"]:.2f} |')
    out += [f'\nThe app’s threads that ended inside the window: {w["ended"]:.1f} CPU s/h. App CPU s/h in each part of the window: {", ".join(f"{part:.1f}" for part in w["parts"])}.',
            f'Whole phone busy {w["busy"]:.0f} CPU s/h, taken by the host {w["steal"]:.0f}; kernel suspends {w["suspends"]}; one reading took {w["reading"]:.1f} s.',
            f'Wake locks held at the end: {w["locks"]}', f'batterystats: {w["battery"]["time"]}'] + ['- ' + line for line in w['battery']['lines']]
    seen = sorted({one for sockets in w['sockets'] for one in sockets})
    out += [f'Connections of the app seen in {len(w["sockets"])} readings: {seen}', f'Heard the words after the window: {w["proof"]}', f'Talk left out: {w["left_out"]} sentences; sound nobody took: {w["skipped"]} s']
    return '\n'.join(out)


def apart(a, b):
    return abs(a - b) / ((a + b) / 2) if a + b else 0


def spread(windows, state='B', build=None):
    """How far the counted windows of one state lie apart, (largest − smallest) / mean of the app's CPU."""
    got = [w['groups']['app']['cpu'] for w in windows if w['state'] == state and build in (None, w['build']) and w['valid'] and 'app' in w['groups']]
    return got, (apart(max(got), min(got)) if len(got) > 1 else None)


def middle(got):
    """The mean and, for several windows, the smallest and the largest."""
    return '–' if not got else f'{statistics.mean(got):.2f}' + (f' ({min(got):.2f}–{max(got):.2f})' if len(got) > 1 else '')


def thread_name(t):
    if t['main']:
        return 'main'
    return re.sub(r'[-_ ]?\d+$', '', re.sub(r'binder:.*', 'binder', t['name']))


def summary(windows):
    """Per state and build, over the counted windows only: CPU s/h and wake-ups/s, then every thread of the app and the sound's processes."""
    out = ['| state | build | windows | app CPU s/h | app wake-ups/s | page renderer CPU s/h | audioserver CPU s/h | audio HAL CPU s/h | sound wake-ups/s | system_server CPU s/h | whole phone busy CPU s/h | words heard | s after the words |', '|' + '---|' * 13]
    keys = sorted({(w['state'], w['build']) for w in windows}, key=lambda k: (k[0], RANK.index(k[1])))
    of = {key: [w for w in windows if (w['state'], w['build']) == key and w['valid']] for key in keys}
    for (state, build), some in of.items():
        cpu = lambda name, key='cpu': middle([w['groups'].get(name, {}).get(key, 0) for w in some])
        sound = middle([sum(w['groups'].get(name, {}).get('wakes', 0) for name in ('audioserver', 'audio HAL')) for w in some])
        said = [one for w in some for one in (w['proof'] or [])]
        after = [one['after'] for one in said if one['woke']]
        out.append(f'| {state} | {build} | {len(some)} | {cpu("app")} | {cpu("app", "wakes")} | {cpu("web page renderer")} | {cpu("audioserver")} | {cpu("audio HAL")} | {sound} | {cpu("system_server")} | {middle([w["busy"] for w in some])} | {len(after)} of {len(said)} | {middle(after)} |')
    for (state, build), some in of.items():
        if not some:
            continue
        names = {}
        for index, w in enumerate(some):
            for t in w['threads']:
                if t['app'] or 'audio' in t['process']:
                    got = names.setdefault((t['process'][-34:], thread_name(t)), [[0, 0] for _ in some])
                    got[index][0] += t['cpu']; got[index][1] += t['wakes']
        whole = statistics.mean(w['groups']['app']['cpu'] for w in some)
        out += [f'\n### {state} {build}: threads over {len(some)} window(s)', '| process | thread | CPU s/h | of the app | wake-ups/s |', '|---|---|---|---|---|']
        for (process, name), got in sorted(names.items(), key=lambda item: -sum(one[0] for one in item[1]))[:22]:
            mean = statistics.mean(one[0] for one in got)
            out.append(f'| {process} | {name} | {middle([one[0] for one in got])} | {"–" if "audio" in process else f"{mean / whole:.0%}"} | {middle([one[1] for one in got])} |')
    return '\n'.join(out)


def load(out):
    windows = []
    for folder in sorted(glob.glob(out + '/w-*')):
        try:
            windows.append(window(folder))
        except (ValueError, OSError, KeyError, IndexError) as broken:
            print(f'{folder}: not readable, {type(broken).__name__}: {broken}')
    return windows


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf8')
    for out in sys.argv[1:]:
        windows = load(out)
        print(f'\n## {out}\n' + table(windows))
        for build in sorted({w['build'] for w in windows}, key=RANK.index):
            got, far = spread(windows, 'B', build)
            print(f'\nState B, {build}, app CPU s/h: {[round(one, 2) for one in got]}, apart {"–" if far is None else f"{far:.1%}"}')
        print('\n' + summary(windows))
        print('\n'.join(busiest(w) for w in windows))
