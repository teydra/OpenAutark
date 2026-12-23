"""What "Hey Autark" costs the battery: two equal windows, listening on and off, on one phone (task 2.1.171).

It works on saved readings and talks to no phone. The reading is one step on a phone with Full access, with the serial phone.connect gave me:
  dumpsys battery; dumpsys power | grep -E 'mWakefulness=|mLast[A-Za-z]*WakeTime'; dumpsys audio | sed -n '/RecordActivityMonitor/,$p' | head -200
It reads only: no setting is changed, no statistics are reset, and no name of another app is kept in the result.
  battery.py check  a.txt b.txt ...                       how finely does the phone count, and does it listen?
  battery.py first  a.txt --state on --build beta.7       a window begins (ends with 2 and says why, where it could not count)
  battery.py last   b.txt --build beta.7                  it ends
  battery.py result --build beta.7                        on minus off, in % per day
"""
import argparse, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def parse(text, package):
    """One reading. Raises where the battery part is missing: no value is better than a guessed one."""
    def number(pattern):
        found = re.search(pattern, text, re.M | re.I)
        return int(found.group(1)) if found else None
    counter, level = number(r'^\s*Charge counter:\s*(-?\d+)'), number(r'^\s*level:\s*(\d+)')
    if not level:
        raise ValueError('no battery level in the reading: ' + text[:200])
    awake = re.search(r'mWakefulness=(\w+)', text)
    audio = text[text.find('RecordActivityMonitor'):] if 'RecordActivityMonitor' in text else ''
    return {
        'counter': counter if counter and counter > 0 else None, 'level': level,
        'plugged': bool(re.search(r'^\s*(AC|USB|Wireless|Dock) powered:\s*true', text, re.M)),
        'temperature': number(r'^\s*temperature:\s*(\d+)'),
        'wakefulness': awake.group(1) if awake else None,
        'woken': sorted({int(at) for at in re.findall(r'mLast\w*WakeTime\w*=(\d+)', text)}),
        'recorders_listed': bool(audio),
        'listening': bool(re.search(r'active\? true\s*\n[^\n]*pack:' + re.escape(package) + r'\s[^\n]*silenced:false', audio)),
    }


def load(file, package):
    """The reading and when it was taken: the time its file was written."""
    with open(file, 'rb') as raw: data = raw.read()
    text = data.decode('utf-16' if data[:2] in (b'\xff\xfe', b'\xfe\xff') else 'utf-8', errors='replace').replace('\r', '')
    return dict(parse(text, package), at=os.path.getmtime(file))


def faults(state, one, where):
    """Why a window with this reading does not count."""
    why = []
    if one['plugged']: why.append(f'at the {where} it was charging')
    if one['wakefulness'] in (None, 'Awake'): why.append(f'at the {where} the screen was on' if one['wakefulness'] else f'at the {where} the screen state is unknown')
    if not one['recorders_listed']: why.append(f'at the {where} Android listed no recorders at all')
    elif one['listening'] != (state == 'on'): why.append(f'at the {where} it was {"" if one["listening"] else "not "}listening')
    return why


def rate(window):
    """% per day, and how far the counting itself can be off."""
    first, last = window['first'], window['last']
    days = (last['at'] - first['at']) / 86400
    if first['counter'] and last['counter']:
        full = first['counter'] / first['level'] * 100
        return (first['counter'] - last['counter']) / full * 100 / days, (window['step'] or 0) / full * 100 / days, 'charge counter' if window['step'] else 'charge counter, its step unknown'
    return (first['level'] - last['level']) / days, 1 / days, 'whole percent'


def told(window):
    value, off_by, how = rate(window)
    first, last = window['first'], window['last']
    return (f"{window['state']:>3}: {value:.2f} % a day (counting ± {off_by:.2f}, {how}, {(last['at'] - first['at']) / 60:.0f} min)"
            + (f"  DOES NOT COUNT: {'; '.join(window['faults'])}" if window['faults'] else '')
            + ('  (the phone woke in between, e.g. a notification)' if first['woken'] != last['woken'] else ''))


def result(windows):
    lines, good = [told(one) for one in windows], {'on': [], 'off': []}
    for one in windows:
        if not one['faults']: good[one['state']].append(rate(one))
    if not (good['on'] and good['off']):
        return lines + ['NO RESULT: it needs one good window with listening on and one with it off']
    middle = {state: sum(one[0] for one in all_) / len(all_) for state, all_ in good.items()}
    off_by, cost = sum(max(one[1] for one in all_) for all_ in good.values()), middle['on'] - middle['off']
    return lines + [f'RESULT "Hey Autark" costs {cost:.2f} % a day (counting ± {off_by:.2f}; {len(good["on"])} on, {len(good["off"])} off)'
                    + ('  TOO CLOSE: not more than the counting error, measure longer' if abs(cost) <= off_by else '')]


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument('what', choices=['check', 'first', 'last', 'result']); ask.add_argument('files', nargs='*')
    ask.add_argument('--state', choices=['on', 'off']); ask.add_argument('--build', default='beta.7')
    ask.add_argument('--package', default='com.teydralab.autark.android'); ask.add_argument('--store', default=HERE)
    given = ask.parse_args()
    place = lambda name: os.path.join(given.store, name)
    grain, begun, windows = place('grain.json'), place(f'begun-{given.build}.json'), place(f'windows-{given.build}.jsonl')
    if given.what == 'result':
        with open(windows, encoding='utf-8') as file: print('\n'.join(result([json.loads(line) for line in file if line.strip()])))
        return
    seen = [load(file, given.package) for file in given.files]
    if not seen: sys.exit('a reading is missing')
    if given.what == 'check':
        counters = [one['counter'] for one in seen if one['counter']]
        steps = [abs(b - a) for a, b in zip(counters, counters[1:]) if a != b]
        with open(grain, 'w', encoding='utf-8') as file: json.dump({'step': min(steps) if steps else None}, file)
        for one in seen: print(json.dumps(one))
        print(f'CHECK charge counter {"yes" if counters else "NO, whole percent only"}, smallest step {f"{min(steps)} µAh" if steps else "none seen yet"}')
    elif given.what == 'first':
        if not given.state: sys.exit('first needs --state on or off')
        why = faults(given.state, seen[0], 'start')
        print('FIRST ' + json.dumps(seen[0]) + (f'  NOT READY: {"; ".join(why)}' if why else ''))
        if why: sys.exit(2)  # no two hours for a window that cannot count
        with open(begun, 'w', encoding='utf-8') as file: json.dump({'state': given.state, 'first': seen[0]}, file)
    else:
        with open(begun, encoding='utf-8') as file: window = json.load(file)
        step = None
        if os.path.exists(grain):
            with open(grain, encoding='utf-8') as file: step = json.load(file)['step']
        window.update(last=seen[0], step=step, faults=faults(window['state'], seen[0], 'end'))
        with open(windows, 'a', encoding='utf-8') as file: file.write(json.dumps(window) + '\n')
        os.remove(begun); print('LAST ' + told(window))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
