# THROWAWAY: R25 (with the line in lockChanged) and R26 (the same app without it): the power button and at once dark again, during a rest.
# Does the rest end, does the microphone open on the dark phone, are words heard, and does a new rest begin after the time?
import re
import traceback
import rest
import second

AFTER = 40
# what the phone gets within one shell call: how long it is lit differs
KINDS = (('button, then the sleep key', 'input keyevent 26; input keyevent 223'),
         ('button, 0.2 s, the sleep key', 'input keyevent 26; sleep 0.2; input keyevent 223'),
         ('button, 0.3 s, the button again', 'input keyevent 26; sleep 0.3; input keyevent 26'))
TALLY = []


def trial(n, since=None, time=AFTER):
    """`since`: the phone lies dark since then (final.py: the new rest after one press is the rest before the next). Returns since when the time runs anew."""
    kind, keys = KINDS[n % len(KINDS)]
    point = f'{n + 1} {kind}'
    alone = since is None
    if alone:
        press(224); pause(4)      # a real, long light: every trial starts the same, also after one that left it resting
        since = lock()
    begin = begins(f'{point}: the rest before', since, time, 30 if alone else 60)
    if not begin:
        return
    silent(f'{point}: silent', begin)
    calm(5, 20)
    take = SURE[n % len(SURE)]
    clip_of(take)
    trip, off = offset(); drift = off - clock()
    before = (locked(), awake())
    asked = now() + drift
    sh(keys)
    c = judge(call(take, now() + drift + 1.0, drift))
    wakes, sleeps = logged('^Waking up ', asked - 0.2, asked + 3), logged('Going to sleep', asked - 0.2, asked + 3)
    over = next(iter(logged(ENDS, asked - 0.2)), None)
    opened = next((a for a, _ in recordings(asked - 0.2) if a >= asked - 0.2), None)
    if before != (True, False) or len(wakes) != 1 or len(sleeps) != 1 or awake() or not locked():
        row(f'{point}, REST', 'lit for a moment only', f'before: locked {before[0]}, awake {before[1]}; {len(wakes)} times woken, {len(sleeps)} times to sleep; now awake {awake()}', '', 'void')
        return
    lit, from_ = sleeps[0][0] - wakes[0][0], wakes[0][0]
    good = over and over[0] - from_ < 3 and opened and opened - from_ < 3
    row(f'{point}, REST', 'the rest ends and the microphone opens, on the dark, locked phone', f'lit for {lit:.2f} s; '
        + (f'the rest ends {over[0] - from_:+.2f} s after the press' if over else f'the rest GOES ON {now() + drift - from_:.0f} s after it') + '; ' + (f'microphone open {opened - from_:+.2f} s' if opened else 'NO microphone opened'), show(over), 'right' if good else 'WRONG')
    row(f'{point}, WORDS', f'words {c["began"] - from_:.1f} s after the press, the phone is dark', outcome(c), show(c['line']), verdict(c))
    TALLY.append((round(lit, 2), bool(good), verdict(c)))
    keep(trials=TALLY)
    if not good:
        note('\n'.join(ours(asked - 1)[-30:]))
        return
    again(c)
    if alone:
        begins(f'{point}: a new rest', over[0], time, more=45)
    return over[0]


def run():
    globals().update({k: v for k, v in vars(rest).items() if not k.startswith('__') and k not in globals()})
    sh('settings put secure camera_double_tap_power_gesture_disabled 1')
    control_calls([0, 2, 3])
    short_time(AFTER)
    for n in range(12):
        if not fits(200):
            note(f'no time left for {n + 1}'); break
        try:
            trial(n)
        except Exception:
            note('BROKE ' + traceback.format_exc())
    total()


def total():
    done = [t for t in TALLY]
    row('in all', 'every short press ends the rest', f'{sum(g for _, g, _ in done)} of {len(done)}; lit for {[l for l, _, _ in done]} s; words that count: {sum(v == "right" for _, _, v in done)} heard of {sum(v != "void" for _, _, v in done)}', '', 'right' if done and all(g for _, g, _ in done) else 'WRONG')