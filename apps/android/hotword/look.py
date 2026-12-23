"""Listens by machine to new dry clips before the long jobs spend hours on more of them.
Owns: how long the calls are, whether they end where the list says, and what speak.manner and sounds.across make of them.
Never: whether the words are understood (others.py read), or a choice between nets.

look.py <dry folder> <sound folder>
"""
import glob, os, sys, time
import numpy as np
import sounds
from speak import RATE, clips, manner, spoken

parts = lambda v: " ".join(f"{x:.2f}" for x in np.percentile(v, [5, 50, 95])) if len(v) else "none"
db = lambda x: 20 * np.log10(sounds.loud(x))


def main(dry, folder):
    rng, some = np.random.default_rng(5), []
    for path in sorted(glob.glob(f"{dry}/*-yes.npy")):
        sound, about = clips(path[:-4])
        if not len(about):
            print(os.path.basename(path), "EMPTY")
            continue
        long, off = [], []
        for a, n, end, who in about[rng.permutation(len(about))[:200]]:
            x = sound[a:a + n] / 32768
            first, last = spoken(x[:end + RATE // 20])
            long.append((end - first) / RATE), off.append((end - last) / RATE)
            some.append((x, int(end)))
        print(os.path.basename(path)[:-4], len(about), "clips,", len(np.unique(about[:, 3])), "speakers | call s", parts(long), "| list's end after the voice's s",
              parts(off), "| outside its clip", int(((about[:, 2] <= 0) | (about[:, 2] > about[:, 1])).sum()), flush=True)
    some = [some[k] for k in rng.permutation(len(some))[:300]]
    began, off, long, bad = time.time(), [], [], 0
    for x, end in some:
        y, to = manner(rng, x, end)
        if not (np.isfinite(y).all() and 0 < to <= len(y)):
            bad += 1
            continue
        first, last = spoken(y[:to + RATE // 20])
        long.append((to - first) / RATE), off.append((to - last) / RATE)
    print("manner:", len(some), "clips, broken", bad, "| call s", parts(long), "| end after the voice's s", parts(off), "|", round((time.time() - began) / len(some), 3), "s a clip")
    place = sounds.Place(folder, "train")
    for name, far in (("worn as before", 0), ("across the room", 1)):
        sounds.FAR, level = far, []
        for x, end in some:
            y = sounds.worn(rng, np.asarray(x, np.float32), place, (0, end))
            bad += not np.isfinite(y).all()
            level.append(db(y[:end]))
        print(name + ": broken so far", bad, "| level of the call, dB below full", parts(level), flush=True)
    if bad:
        raise SystemExit("broken sound")


main(*sys.argv[1:])
