# THROWAWAY: R8 (screen full size) and R9 (small screen, no animations). Words are lost after the power button: does the emulator's own microphone fail,
# or do we? A plain recorder (scrcpy) with Autark stopped, beside our own recorder, whose every second Mic.java tells (TestLevel). control.md is the result.
import calendar
import json
import os
import re
import subprocess
import time
import traceback
import numpy as np
import rest
import second

ROWS, FACTS = [], []
AFTER = 60


def load():
    globals().update({k: v for k, v in vars(rest).items() if not k.startswith('__') and k not in globals()})


def write():
    head = ('who records', 'what happened to the phone', 'try', 'screen lit', 'recorder opened', 'emulator: "pcm_readi failed"', 'share of pure zeros, second by second from the event on', 'silenced by Android', 'words')
    text = ['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head)] + ['| ' + ' | '.join(str(c).replace('|', '/') for c in r) + ' |' for r in ROWS]
    text += ['', '| who, what | tries | tries with an error of the emulator within 10 s | tries with a second of pure zeros within 10 s | words said | words heard or recorded |', '|---|---|---|---|---|---|']
    for case in dict.fromkeys(f['case'] for f in FACTS):
        mine = [f for f in FACTS if f['case'] == case]
        text.append(f'| {case} | {len(mine)} | {sum(f["errors"] > 0 for f in mine)} | {sum(f["zeros"] for f in mine)} | {sum(f["said"] for f in mine)} | {sum(bool(f["got"]) for f in mine)} |')
    with open(OUT + '/control.md', 'w', encoding='utf-8') as file:
        file.write('\n'.join(text) + '\n')
    with open(OUT + '/control.json', 'w') as file:
        json.dump(FACTS, file, indent=1, default=str)


def add(who, what, n, event, opened, seconds, silenced, said, got, words, more=None):
    errors = sorted(t - event for t, kind in list(second.HAL) if kind == 'error' and event - 5 <= t <= event + 60)
    soon = [e for e in errors if -1 <= e <= 10]
    ROWS.append((who, what, n, 'yes' if awake() else 'no', '–' if opened is None else f'{opened - event:+.2f} s', f'{len(errors)}, {errors[0]:+.1f} to {errors[-1]:+.1f} s' if errors else 'none',
                 ' '.join(f'{s:.2f}' for s in seconds[:12]) or 'nothing', silenced, words))
    FACTS.append(dict(case=f'{who}: {what}', n=n, event=event, opened=opened, errors=len(soon), all_errors=errors, zeros=any(s >= 0.99 for s in seconds[:10]), seconds=seconds, silenced=silenced, said=bool(said), got=bool(got), words=words, more=more))
    note(f'CONTROL {ROWS[-1]}')
    write()


# ---------------------------------------------------------------- the plain recorder, Autark stopped
def android_time(hit):
    return calendar.timegm(time.strptime(f'{YEAR}-{hit[1]}-{hit[2]} {hit[3]}', '%Y-%m-%d %H:%M:%S')) - SHIFT + int(hit[4]) / 1000


def plain(what, n):
    from scipy.io import wavfile
    lock()
    pause(14)
    path = f'/tmp/plain-{len(ROWS)}-{n}.wav'
    trip, off = offset()
    drift = off - clock()
    log = open(OUT + '/plain-scrcpy.txt', 'a')

    def tool():
        return subprocess.Popen(['/tmp/scrcpy/scrcpy', '--no-video', '--no-window', '--no-control', '--no-playback', '--audio-source=mic', '--audio-codec=raw', '--time-limit=14', f'--record={path}'], stdout=log, stderr=log)
    asked, woke, at = now() + drift, None, None
    if what == 'dark, no button':
        run = tool(); pause(6)
    elif what == 'screen lit for 30 s':
        key_wake('power button', len(LOG)); pause(30); asked = now() + drift; run = tool(); pause(6)
    elif what == 'power button while it records':
        run = tool(); pause(6); woke = key_wake('power button', len(LOG)); at = woke[0] + 1
    else:
        woke = key_wake('power button', len(LOG)); run = tool(); at = woke[0] + 4  # the tool needs some seconds to begin
    c = call(0, at, drift)
    try:
        run.wait(25)
    except subprocess.TimeoutExpired:
        run.kill()
    poll()
    starts = [android_time(hit) for hit in re.finditer(r'(\d\d)-(\d\d) (\d\d:\d\d:\d\d)[:.](\d{3}) rec start (.*)', sh('dumpsys audio')) if PKG not in hit[5]]
    starts = [s for s in starts if s >= asked - 0.5]
    try:
        rate, sound = wavfile.read(path)
    except Exception as wrong:
        note(f'plain, {what} {n}: no recording, {wrong!r}, starts {starts}')
        return
    sound = sound.astype(float).reshape(len(sound), -1)[:, 0]
    start = starts[0] if starts else asked + 1.5
    event = woke[0] if woke else start
    first = max(0.0, event - start)
    zero = [float(np.mean(sound[int(a * rate):int((a + 1) * rate)] == 0)) for a in np.arange(first, len(sound) / rate - 1, 1)]

    def loud(samples, size):
        return np.sqrt(np.mean(samples[:len(samples) // size * size].reshape(-1, size) ** 2, axis=1))
    level = loud(sound, rate // 20)
    wanted = int(np.sum(loud(np.fromfile(clip_of(0)[0], '<i2').astype(float), RATE // 20) > 600))
    got = int(np.sum(level > 600))
    add('plain recorder, Autark stopped', what, n, event, start, zero, 'not asked', True, got >= 0.8 * wanted,
        f'{got} of {wanted} loud pieces of 50 ms recorded; words at {c["began"] - event:+.1f} s', dict(length=len(sound) / rate, starts=starts, loud=c['loud'], median=float(np.median(level))))
    os.remove(path)


# ---------------------------------------------------------------- Autark's own recorder
def ours_after(what, n, words=True):
    since = lock()
    if 'after a rest' in what:
        if not begins(f'{what} no. {n}: the rest begins', since, AFTER):
            return
        pause(8)
    else:
        pause(26)
    calm(5, 20)
    take = SURE[n % len(SURE)]
    clip_of(take)
    trip, off = offset()
    drift = off - clock()
    cursor = len(LOG)
    if what.startswith('charger'):
        event = now() + drift
        sh('dumpsys battery set ac 1; dumpsys battery set status 2')
    elif what.startswith('lift'):
        rest.LIFTS[0] += 1
        event = now() + drift
        emu('sensor', 'set', 'proximity', ('0', '5')[rest.LIFTS[0] % 2])
    else:
        woke = key_wake('power button', cursor)
        if not woke:
            note(f'{what} {n}: the button did not wake it')
            return
        event = woke[0]
    if 'no rest' in what and logged(RESTS, since, event):
        note(f'{what} {n}: it rested already')
        return
    c = judge(call(take, event + 1.0, drift)) if words else None
    while now() + drift < event + (61 if not words or n < 2 else 12):
        pause(0.5)
    levels = []
    for t, text in logged('TestLevel', event + 0.3, event + 61):
        hit = re.search(r'zero=([\d.]+) rms=([\d.]+) silenced=(\w+)', text)
        levels.append((round(t - event, 2), float(hit[1]), float(hit[2]), hit[3]))
    changes = logged('TestSilenced', event - 1, event + 61)
    poll()
    opened = next((a for a, _ in recordings(event - 0.3) if a >= event - 0.3), None)
    anew = len(logged('gave no sound: opened again', event, event + 61))
    said = outcome(c) + f'; words at {c["began"] - event:+.2f} s' if words else 'none said'
    add('Autark', what + ('' if words else ', nothing said'), n, event, opened, [z for _, z, _, _ in levels], '/'.join(sorted({s for *_, s in levels})) + (f'; {len(changes)} reports of it' if changes else ''), words, c and c['line'],
        said + (f'; opened again {anew} times' if anew else ''), dict(levels=levels))
    if c:
        again(c)
    if what.startswith('charger'):
        sh('dumpsys battery unplug; dumpsys battery set status 3')


def tried(one, *args):
    try:
        one(*args)
    except Exception:
        note('BROKE ' + traceback.format_exc())


def run(small):
    load()
    if small:
        sh('settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0')
        sh('wm size 540x1200; wm density 210')
        pause(3)
    second.END[0] += 15 * 60
    sh('settings put secure enabled_accessibility_services null')
    sh(f'am force-stop {PKG}')
    pause(3)
    for n in range(1, 6):
        for what in ('dark, no button', 'power button while it records', 'power button, then it opens', 'screen lit for 30 s'):
            tried(plain, what, n)
    note('Autark ran meanwhile: ' + (sh(f'pidof {PKG}').strip() or 'no'))
    sh(f'run-as {PKG} touch files/feel')
    short_time(AFTER)
    control_calls([0, 1, 2])
    ways = ('power button, no rest before', 'power button after a rest', 'charger after a rest', 'lift after a rest')
    for what in ways:
        tried(ours_after, what, 0, False)
    for n in range(1, 8):
        for what in ways:
            if fits(150):
                tried(ours_after, what, n)
    note('CONTROL TABLE\n' + open(OUT + '/control.md', encoding='utf-8').read())
