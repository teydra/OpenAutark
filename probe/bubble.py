# Synthetic dictation and wake orders on an empty Android emulator.
import json, os, re, struct, subprocess, sys, time

API, OUT = int(sys.argv[1]), sys.argv[2]
PKG = 'com.teydralab.autark.android.preview'
SRC = 'com.teydralab.autark.android'
SERVICE = f'{PKG}/{SRC}.phoneuse.UseService'
SET = json.load(open('probe/set.json'))
os.makedirs(OUT, exist_ok=True)
T0 = time.time()
RESULT = {'api': API}
ROUND = ''
FAILED = []


def adb(*args, timeout=60, binary=False):
    try:
        done = subprocess.run(['adb', *args], capture_output=True, timeout=timeout).stdout
    except subprocess.TimeoutExpired:
        done = b''
    return done if binary else done.decode('utf-8', 'replace').replace('\r', '')


def sh(command, timeout=60):
    return adb('shell', command, timeout=timeout)


def note(line):
    text = f'{time.time() - T0:7.1f} [{ROUND}] {line}'
    print(text, flush=True)
    with open(OUT + '/drive.txt', 'a') as file:
        file.write(text + '\n')


def keep(name, what):
    RESULT.setdefault(ROUND, {})[name] = what
    json.dump(RESULT, open(OUT + '/result.json', 'w'), indent=1)
    note(f'{name}: {json.dumps(what)}')


def expect(name, good, what=None):
    """One thing that has to hold on the finished build (SET.expect); the first rounds only write down what is."""
    keep(name, [bool(good), what] if what is not None else bool(good))
    if SET.get('expect') and not good:
        FAILED.append(f'{ROUND}: {name}')
    return good


# ---------------------------------------------------------------- what stands where
def look(save=None):
    text = sh(f'dumpsys activity service {SERVICE}')
    if save:
        open(f'{OUT}/{ROUND}-{save}.txt', 'w').write(text)
    roots, clip, session = [], None, ''
    for line in text.split('\n'):
        line = line.strip()
        if line.startswith('CLIP '):
            clip = line[5:].strip('"')
        elif line.startswith('SESSION '):
            session = line[8:]
        elif line.startswith('ROOT '):
            hit = re.match(r'ROOT (\S*) at=(-?\d+),(-?\d+) size=(\d+)x(\d+) shown=(\w+) focus=(\w+)', line)
            title = re.search(r'title=(\S+)', line)
            roots.append({'kind': hit[1], 'at': [int(n) for n in hit.group(2, 3, 4, 5)], 'shown': hit[6] == 'true', 'focus': hit[7] == 'true', 'title': title[1] if title else '', 'line': line, 'views': []})
        elif line.startswith('VIEW ') and roots:
            hit = re.match(r'VIEW (\S+) at=(-?\d+),(-?\d+) size=(\d+)x(\d+)(?: sel=(-?\d+),(-?\d+) focused=(\w+))?(?: words=(\S*))?(?P<hinted> hinted=1)? desc=(-|".*?") text=(-|".*")$', line)
            if hit:
                words = {}
                for one in (hit[9] or '').split(';'):
                    if '@' in one:
                        word, place = one.rsplit('@', 1)
                        words[word] = [int(n) for n in place.split(',')]
                roots[-1]['views'].append({'kind': hit[1], 'at': [int(n) for n in hit.group(2, 3, 4, 5)], 'sel': [int(hit[6]), int(hit[7])] if hit[6] else None, 'focused': hit[8] == 'true',
                                           'words': words, 'desc': None if hit[11] == '-' else hit[11][1:-1], 'text': None if hit[12] == '-' else hit[12][1:-1], 'hinted': bool(hit['hinted'])})
    return {'roots': roots, 'clip': clip, 'session': session, 'raw': text}


def views(now, wanted=lambda root: True):
    return [(root, view) for root in now['roots'] if root['shown'] and wanted(root) for view in root['views']]


def find(now, text=None, desc=None):
    for root, view in views(now):
        if text is not None and view['text'] == text or desc is not None and view['desc'] == desc:
            return view
    return None


def window(now):
    """The panel's app window (BubbleTyping), or None while the panel stands in the bubble's own."""
    return next((root for root in now['roots'] if 'BubbleTyping' in root['title'] and root['shown'] and any(v['kind'] in ('EditText','TraceEdit') for v in root['views'])), None)


def field(now):
    """The words' place: the editor in the app window, else its stand-in: the text with a hint or words of ours."""
    mine = window(now)
    if mine:
        return next(v for v in mine['views'] if v['kind'] in ('EditText','TraceEdit'))
    for root, view in views(now):
        if view['hinted']:
            return view
    return None


def tap(at):
    sh(f'input tap {at[0]} {at[1]}')


def middle(view):
    x, y, w, h = view['at']
    return [x + w // 2, y + h // 2]


def wait(seconds, test):
    end = time.time() + seconds
    while True:
        now = look()
        good = test(now)
        if good or time.time() > end:
            return now, good
        time.sleep(0.3)


def picture(name):
    data = adb('exec-out', 'screencap', '-p', binary=True)
    open(f'{OUT}/{ROUND}-{name}.png', 'wb').write(data)
    return len(data)


def put(name, body):
    open('/tmp/' + name, 'w').write("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n" + body + '\n</map>\n')
    adb('push', '/tmp/' + name, '/data/local/tmp/' + name)
    sh(f'cat /data/local/tmp/{name} | run-as {PKG} sh -c "mkdir -p shared_prefs; cat > shared_prefs/{name}"')


def fresh(switches):
    sh(f'am force-stop {PKG}'); sh('settings put secure enabled_accessibility_services null'); time.sleep(2)
    sh(f'pm clear {PKG}')
    sh(f'pm grant {PKG} android.permission.RECORD_AUDIO')
    sh(f'pm grant {PKG} android.permission.POST_NOTIFICATIONS')
    put('phone-use-disclosure.xml', '<int name="disclosureAgreed" value="2" />')
    sh('input keyevent 224'); sh('wm dismiss-keyguard'); time.sleep(1)
    note('start: ' + sh(f'am start -W -n {PKG}/{SRC}.MainActivity').replace('\n', ' '))
    time.sleep(8)
    sh(f'settings put secure enabled_accessibility_services {SERVICE}'); sh('settings put secure accessibility_enabled 1')
    time.sleep(4)
    sh('am start -a android.settings.SETTINGS'); time.sleep(3)
    now, up = wait(40, lambda now: find(now, desc='Autark to-do'))
    if not up:
        look('no-bubble'); picture('no-bubble')
        note(sh('dumpsys accessibility | grep -iE "bound|crash|enabled serv" | head -8'))
        raise SystemExit('no bubble')


def panel():
    now = look()
    dot = find(now, desc='Autark to-do')
    if dot:
        tap(middle(dot))
        time.sleep(1.5)
    return look()


def events(now, kind):
    records = [json.loads(v.strip()[6:]) for v in now['raw'].splitlines() if v.strip().startswith('EVENT ')]
    return [v['data'] for v in records if v['kind'] == kind]


def act(command):
    sh(f'dumpsys activity service {SERVICE} exercise {command}')
    time.sleep(.25)
    if command not in events(look(), 'exercise'):
        raise RuntimeError('missing command: ' + command)


def press(label):
    _, button = wait(8, lambda now: find(now, desc=label))
    if not button:
        raise RuntimeError('missing button: ' + label)
    tap(middle(button))


def editor(now):
    return (field(now) or {}).get('text')


def round_of(name):
    global ROUND
    ROUND = name
    name = name.split('-')[0]  # wakeTasks-2 is the same case a second time
    mic, call, plain = name.startswith('mic'), name.endswith('Call'), name.endswith('Plain')
    late, saved, visible = 'Late' in name, 'Saved' in name, 'Visible' in name
    chat = not (visible or call or 'NoChat' in name or name == 'wakeLateTask')
    shot = saved or visible
    prefix = 'Check the blue folder.'
    transcript = prefix + (' Call Manager' if call else ' Send it' if plain else ' Send to tasks')
    alone = name.endswith('Alone')
    if alone:
        prefix, transcript = '', 'Send it to Tasks.'
    if name == 'micSavedTasks':
        prefix, transcript = 'Buy milk.', 'Buy milk. Send to tasks.'
    fresh([])
    panel()
    act(name)
    if chat:
        act('chat')
        expect('selected chat', bool(wait(6, lambda now: find(now, desc='Send message') and find(now, text='To: Sample chat'))[1]))
    if saved:
        act('draft')
        expect('saved editor', editor(look()) == 'Saved draft')
    if shot:
        press('Screenshot of this page')
        expect('attached screenshot', bool(wait(14, lambda now: find(now, desc='Screenshot 1, remove'))[1]))
        time.sleep(1.2)
    look('before')
    if mic:
        press('Dictate')
        wait(5, lambda now: events(now, 'start'))
        time.sleep(1)
        press('Dictate')
    else:
        act('trigger')
    first, query = wait(12, lambda now: events(now, 'read'))
    if late and query:
        act('other' if plain else 'changed')
        mid = look('changed')
        expect('edit landed before reply', not events(mid, 'reply') and bool(find(mid,text='To: Sample other') if plain else editor(mid) == 'Later edit'))
    expect('source', events(first, 'start') == ['mic' if mic else 'wake'])
    expect('question', bool(query and query[0]['words'] == transcript and query[0].get('places') and (
        query[0].get('closingOnly') and query[0].get('final') and bool(query[0].get('draft')) == shot
        if mic else query[0].get('tasksDestination') and not query[0].get('closingOnly'))), query)
    if late and (plain or mic):
        time.sleep(11)
    else:
        wait(24, lambda n: events(n, 'call') or events(n,'tasks.addLine') or events(n,'messages.send'))
    time.sleep(2)
    now = look('after')
    picture('after')
    lines = events(now, 'tasks.addLine')
    calls = events(now, 'call')
    messages = events(now, 'messages.send')
    keep('editor', editor(now))
    keep('reply', events(now, 'reply'))
    keep('shot', events(now, 'shot'))
    expect('nothing sent to chat', not messages, messages)
    if call:
        expect('one call before transport', calls == [dict(id='test.manager', name='Manager', route='#/chat/test.manager?call=1', behind=True)], calls)
        expect('only prefix in visible editor', editor(now) == prefix)
        expect('no task', not lines, lines)
        return
    expect('no call', not calls, calls)
    if late and (plain or mic):
        expect('no task', not lines, lines)
        if plain:
            expect('original words awaiting review', bool(find(now, desc='Send: ' + prefix)))
            expect('no attachment went with the held line', not events(now, 'uploaded'))
            expect('new chat still selected', bool(find(now, text='To: Sample other')))
        else:
            expect('retained for review', prefix in (editor(now) or '') and 'Later edit' in editor(now))
        return
    expect('one task', len(lines) == 1, lines)
    expected = 'Saved draft' if alone else prefix
    expect('only expected words', bool(lines) and lines[0].get('text') == expected)
    files = lines[0].get('attachments', []) if lines else []
    count = 2 if visible or alone else 1
    expect('expected screenshots without audio', len(files) == count and all(x['name'].endswith('.jpg') for x in files) and not lines[0].get('marks'), files)
    if saved and not alone:
        expect('chat remains open', bool(find(now, text='To: Sample chat') and find(now, desc='Send message')))
        expect('other draft and screenshot untouched', editor(now) == 'Saved draft' and bool(find(now, desc='Screenshot 1, remove')))
    if late:
        expect('later edit untouched', editor(now) == 'Later edit')


for case in SET['cases']:
    try:
        round_of(case)
    except (Exception, SystemExit) as wrong:
        import traceback
        FAILED.append(f'{case}: {wrong}'); note(traceback.format_exc()); picture('broken'); look('broken')
crash = sh("logcat -d -s AndroidRuntime:E | grep -A8 'FATAL' | head -40")
note('crashes: ' + (crash or 'none'))
if crash:
    FAILED.append('crash')
note('RESULT ' + json.dumps({'failed': FAILED}))
sys.exit(1 if FAILED else 0)
