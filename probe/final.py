# THROWAWAY: the last proof, on the app exactly as it is merged: no test hook in it, the 15 minutes as built, the pairing written by nap.py.
# R31 power button, one rest of 31 minutes in Doze and two short ones; R32 power button, short ones; R33 a press so short that it is dark again at once;
# R34 and R35 the same as R31 and R32 with the lift. The emulator has no tilt sensor: only their app has one word changed (WakeSense: TILT -> proximity).
import re
import traceback
import press as short
import rest
import second

HOURS = 2.4  # nothing new begins later than this after the start of nap.py


def as_merged():
    """Nothing shortens or helps: no test file, nothing stored for the row, no line of a test hook in the log."""
    files = sh(f'run-as {PKG} ls files').split()
    hooks = [f for f in files if f in ('soon', 'holds', 'feel', 'lifts', 'nomic', 'picture')]
    stored = re.findall(r'hotword_rest[^/]*', sh(f'run-as {PKG} cat shared_prefs/todo_button.xml'))
    lines = logged(r'^Test[A-Z]', 0)
    row('as merged', 'the usual 15 minutes: no test file, nothing stored for the row, no test line in the log', f'test files: {hooks or "none"}; stored: {stored or "nothing"}; test lines: {len(lines)}', '', 'right' if not hooks and not stored and not lines else 'void')
    note('it feels: ' + ' '.join(t for _, t in logged('the dark phone feels', 0)))


def returns(way, long_first, wanted):
    opened = tries = heard = 0
    control_calls([0, 1, 2])
    since = lock()
    as_merged()
    listening('control of the lists')
    for n in range(wanted):
        long = long_first and n == 0
        minutes = 31 if long else 0
        name = f'{way}, ' + ('31 min' if long else f'short no. {n + (not long_first)}')
        if not fits((15 + minutes + 5) * 60):
            row(name, 'planned', 'no time left for it', '', 'void'); break
        begin = begins(f'{name}: the rest begins', since, BUILT, 60)
        if not begin:
            press(224); pause(4); since = lock(); continue
        doze()
        silent(f'{name}: silent, Doze {deep()}', begin)
        if n % 2 or long:
            ignored(f'{name}: words into the rest', SURE[n % len(SURE)], begin)
        due = begin + 300
        while now() < begin + max(40, minutes * 60):
            pause(1)
            if now() >= due:
                silent(f'{name}: silent, minute {(now() - begin) / 60:.0f}, Doze {deep()}', begin); due += 300
        ended = logged(ENDS, begin)
        row(f'{name}: it goes on', 'nothing ends it before somebody is there', f'{(now() - begin) / 60:.1f} min, Doze {deep()}, ' + ('ENDED before' if ended else 'still resting'), show(ended[0]) if ended else '', 'WRONG' if ended else 'right')
        came = now()
        c = back(f'{name}: back', way, SURE[n % len(SURE)], n)
        sh('dumpsys deviceidle unforce')
        if c:
            tries += 1; opened += bool(DELAYS[way][-1]); again(c)
            if c['result'] == 'void':  # the emulator's microphone failed around the button: is the phone listening again?
                c = checked(f'{name}: words later, nothing touched since', 'it listens again: expected heard', tries=3)
            heard += bool(c['line']) and not c['void']
        # after the button the phone is lit and has to be darkened; after a lift it stayed dark, its time runs from the lift or the words
        since = lock() if way == 'power button' else came
        keep(opened=opened, tries=tries, heard=heard)
    row(f'{way} in all', 'every return opens the microphone on the locked phone', f'microphone {opened} of {tries}, after {DELAYS.get(way)} s; words heard after {heard} of {tries} returns', 'the rows above', 'void' if not tries else 'right' if opened == tries else 'WRONG')


def presses(wanted):
    """Each rest but the first is the new one after the short press before it."""
    sh('settings put secure camera_double_tap_power_gesture_disabled 1')
    control_calls([0, 2])
    since = lock()
    as_merged()
    vars(short).update({k: v for k, v in globals().items() if not k.startswith('__') and k not in vars(short)})
    for n in range(wanted):
        if not fits(19 * 60):
            row(f'{n + 1}', 'planned', 'no time left for it', '', 'void'); break
        done = len(short.TALLY)
        after = short.trial(n, since, BUILT)
        if after is None or len(short.TALLY) == done or not short.TALLY[-1][1]:
            press(224); pause(4); after = lock()
        since = after
    short.total()


def run(job):
    globals().update({k: v for k, v in vars(rest).items() if not k.startswith('__') and k not in globals()})
    second.END[0] += (HOURS * 60 - 55) * 60
    try:
        dict(R31=lambda: returns('power button', True, 3), R32=lambda: returns('power button', False, 6), R33=lambda: presses(6),
             R34=lambda: returns('lift', True, 3), R35=lambda: returns('lift', False, 6))[job]()
    except Exception:
        note('BROKE ' + traceback.format_exc()); raise
