# THROWAWAY: which calls of the nap proof count at all, what the looks let one expect, and the table a person reads the verdict from.
# Standard library only, so that it also runs over the logs of earlier runs (rig_test.py) on a PC without the emulator.
import re

AROUND = 5.0  # seconds before and after a call in which the emulator's microphone has to work
LATE = 20     # so many blocks of inserted silence within one second: it hands on next to nothing (a sound one inserts one now and then)
SHARE, SLACK = 0.95, 3  # so much of the sound has to be handed in; up to 3 blocks (60 ms) are the edge of an opening microphone

STAMP = re.compile(r'\s*(\d+\.\d+)\s')


def hal(line):
    """(phone time, 'error' or 'late') of a line in which the emulator's microphone says that it fails; None for any other line."""
    if 'pcm_readi' not in line:
        return None
    at = STAMP.match(line)
    if not at:
        return None
    return float(at[1]), 'error' if 'failed with' in line else 'late' if 'inserting' in line else 'other'


def fault(lines, began, ended, until=None):
    """Why a call from `began` to `ended` says nothing, or None. `until`: the rig itself closed the app's microphone then."""
    first, last = began - AROUND, ended + AROUND if until is None else min(ended + AROUND, until)
    near = [(at, kind) for at, kind in lines if first <= at <= last]
    errors = [at for at, kind in near if kind == 'error']
    if errors:
        return f'the emulator\'s microphone failed {errors[0] - began:+.1f} to {errors[-1] - began:+.1f} s from the call\'s start ({len(errors)} times "pcm_readi failed")'
    late = sorted(at for at, kind in near if kind == 'late')
    for i in range(len(late) - LATE + 1):
        if late[i + LATE - 1] - late[i] < 1:
            return f'the emulator\'s microphone gave inserted silence {late[i] - began:+.1f} s from the call\'s start'
    return None


def opened(lines):
    """[open, shut or None] of the phone's microphone device, phone time, from bridge.py's output."""
    out = []
    for line in lines:
        hit = re.search(r'phone (\d+\.\d+) (OPEN|SHUT)', line)
        if not hit:
            continue
        at = float(hit[1])
        if hit[2] == 'OPEN' and (not out or out[-1][1]):
            out.append([at, None])
        elif hit[2] == 'SHUT' and out and out[-1][1] is None:
            out[-1][1] = at
    return out


def handed(lines, off):
    """Phone times of the blocks that bridge.py handed in; those of a stream the emulator refused are out."""
    streams = {}
    for line in lines:
        part = line.split()
        if len(part) == 2 and part[0] == 'refused':
            streams.pop(part[1], None)
        elif len(part) > 2 and part[0] == 'blocks':
            try:
                streams.setdefault(part[1], []).extend(float(at) + off for at in part[2:])
            except ValueError:
                continue  # its last line is still being written
    return sorted(at for blocks in streams.values() for at in blocks)


def share(began, ended, mic, blocks):
    """(blocks handed in, blocks that sounded) while the microphone was open during the call; (0, 0): it was shut."""
    wanted = got = 0
    for a, b in mic:
        a, b = max(a, began), min(ended if b is None else b, ended)
        if b - a < 0.02:
            continue
        wanted += round((b - a) / 0.02)
        got += min(round((b - a) / 0.02), sum(a <= at <= b for at in blocks))
    return got, wanted


def short(got, wanted):
    if wanted and got < SHARE * wanted and wanted - got > SLACK:
        return f'the bridge handed in only {got} of {wanted} blocks of the call'
    return None


HEARS = 1.05  # a call that begins up to so long after a look did is heard to its end: the look goes on with the sound in it


def expected(began, ended, looks):
    """('heard' | 'missed' | 'either', why) for a call said to a phone that naps; looks: [start, stop or None] of its recordings."""
    for start, stop in looks:
        stop = ended + 9 if stop is None else stop
        if start <= began <= start + HEARS:
            return 'heard', f'begins {began - start:.2f} s into a look'
        if start < began and ended <= stop:
            return 'heard', f'lies whole in a look of {stop - start:.1f} s'
    for start, stop in looks:
        if start < ended and (stop is None or stop > began):
            return 'either', f'has its beginning cut off, a look began {start - began:.2f} s after it' if start > began else f'has its end cut off, it began {began - start:.2f} s into a look'
    before = max((s for s, _ in looks if s <= began), default=None)
    return 'missed', 'falls between two looks' + (f', {began - before:.2f} s after one began' if before else '')


ROWS = []
HEAD = ('point', 'planned', 'what happened', 'the log line behind it', 'verdict')


def row(point, planned, happened, line, verdict):
    assert verdict in ('right', 'WRONG', 'void'), verdict
    ROWS.append((point, planned, happened, line or '–', verdict))
    return ROWS[-1]


def table(job):
    def cell(text):
        return ' '.join(str(text).replace('|', '/').split())
    count = {word: sum(r[4] == word for r in ROWS) for word in ('right', 'WRONG', 'void')}
    out = [f'### {job}: {count["right"]} right, {count["WRONG"]} wrong, {count["void"]} void', '',
           'void: the rig failed there, not the app; it was tried again where time allowed.', '',
           '| ' + ' | '.join(HEAD) + ' |', '|---|---|---|---|---|']
    return '\n'.join(out + ['| ' + ' | '.join(cell(c) for c in r) + ' |' for r in ROWS]) + '\n'
