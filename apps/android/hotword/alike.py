"""How many of the spoken training clips are nearly the same to the net, so that one of each such group would do. Counts, thins nothing.
Owns: what "nearly the same" means, the limits for it, the count.
Never: comparing two different voices, or clips of different kinds (calls, other talk, near misses).

alike.py known <voice folder> <another> <out folder>    limits.json and known.md: the limits, and how well they part clips whose words are known
alike.py count <dry folder> <out folder> <set>          count-<set>.json: that artifact's clips, and how many remain at each limit
alike.py table <out folder>                             alike.md of all of them

Two clips are compared as the net would hear them in a quiet place (front.py): a call from its first sound to the end of the
words, other clips from the first to the last sound. Each becomes 32 rows, and the rows of one may run a little ahead of the other's,
so that other timing inside the words does not count (dynamic time warping). The distance is the mean difference of a number, of
0 to 255. Clips whose lengths differ by more than a quarter are never the same: the net has to learn the pace too. A clip goes if a
clip that stays is within the limit; so each clip that goes has a near-equal one that stays.
"""
import collections, glob, json, os, re, sys, time
import numpy as np
from front import HOP, RATE, features
from sounds import loud
from speak import clips, spoken

ROWS, AHEAD, LONGER, LEAD = 32, 4, 1.25, 25  # rows of a clip, how far one may run ahead, how much longer one may be, rows of silence before
LEVELS = dict(strict=.001, middle=.01, loose=.05)  # so many pairs of a call and the same call with one sound changed are taken for the same
HISS = np.random.default_rng(5).standard_normal(RATE * 6).astype(np.float32) * 10 ** (-75 / 20)


def seen(x, end):
    """What the net sees of a clip as ROWS rows, and how many it had. None: hardly a sound in it."""
    x = x[:end] if end > 0 else x
    if len(x) < RATE // 10:
        return None
    first, last = spoken(x)
    x = x[first:len(x) if end > 0 else last]
    if len(x) < RATE // 10:
        return None
    x = np.concatenate([np.zeros(LEAD * HOP, np.float32), x / loud(x) * 10 ** (-32 / 20)])
    rows = features(x + HISS[:len(x)])[LEAD:].astype(np.float32)
    total = np.concatenate([np.zeros((1, rows.shape[1]), np.float32), np.cumsum(rows, 0)])
    at = np.linspace(0, len(rows), ROWS + 1)
    low = np.minimum(at.astype(int), len(rows) - 1)
    total = total[low] + (total[low + 1] - total[low]) * (at - low)[:, None]
    return (np.diff(total, axis=0) * ROWS / len(rows)).astype(np.float32), len(rows)


def far(many, one):
    """The distance of each of many clips to one."""
    n, _, bands = many.shape
    apart = (many ** 2).sum(2)[:, :, None] + (one ** 2).sum(1)[None, None] - 2 * (many.reshape(-1, bands) @ one.T).reshape(n, ROWS, ROWS)
    apart = np.sqrt(np.maximum(apart, 0) / bands).transpose(1, 2, 0)
    none, before = np.full(n, np.inf, np.float32), {}
    for a in range(ROWS):
        now = {}
        for b in range(max(0, a - AHEAD), min(ROWS, a + AHEAD + 1)):
            c = apart[a, b]
            if a == b == 0:
                now[b] = 2 * c
                continue
            now[b] = np.minimum(np.minimum(before.get(b, none), now.get(b - 1, none)) + c, before.get(b - 1, none) + 2 * c)
        before = now
    return before[ROWS - 1] / (2 * ROWS)  # a step along both counts twice, so every way through weighs the same


def thinned(job):
    """How many clips of one voice remain at each limit."""
    (kind, voice), of, limits = job
    them = [s for s in (seen(sound[a:a + n].astype(np.float32) / 32768, end) for sound, about in of for a, n, end, _ in about.tolist()) if s]
    them.sort(key=lambda s: s[1])  # so that the ones of a like length stand together
    keep = {k: np.ones(len(them), bool) for k in limits}
    if them:
        x, long = np.stack([s[0] for s in them]), np.array([s[1] for s in them])
        for i in range(1, len(them)):
            low = int(np.searchsorted(long[:i], long[i] / LONGER))
            if low == i:
                continue
            d = far(x[low:i], x[i])
            for k, limit in limits.items():
                keep[k][i] = not (keep[k][low:i] & (d <= limit)).any()
    before = sum(len(about) for _, about in of)
    return kind, voice, before, {k: int(v.sum()) + before - len(them) for k, v in keep.items()}  # what could not be compared stays


def voice_of(name, who):
    """The voice behind a set and its speaker number: one voice may be spoken in several pieces, and a turned clip has the voice of
    the person it was turned into, whoever spoke it first."""
    return f"{name[:2]}-person {who}" if name.endswith(".turned") else f"{re.sub(r'(_t?)?[0-9]+$', '', name)} {who}"


def count(dry, out, name):
    from multiprocessing import get_context
    limits, groups, began = json.load(open(f"{out}/limits.json")), collections.defaultdict(list), time.time()
    for path in sorted(glob.glob(f"{dry}/train/*.npy")):
        whole, _, kind = os.path.basename(path)[:-4].rpartition("-")
        if not os.path.exists(path[:-4] + ".pcm") or not os.path.getsize(path[:-4] + ".pcm"):
            continue
        sound, about = clips(path[:-4])
        for who in np.unique(about[:, 3]):
            groups[kind, voice_of(whole, who)].append((sound, about[about[:, 3] == who]))
    jobs = sorted(((k, of, limits) for k, of in groups.items()), key=lambda j: -sum(len(a) for _, a in j[1]))
    global WORK
    WORK = jobs  # the forked workers find the sound here; sent to them it would be copied
    with get_context("fork").Pool(4) as pool:
        found = list(pool.imap_unordered(work, range(len(jobs))))
    json.dump(sorted(found), open(f"{out}/count-{name}.json", "w"))
    print(name, sum(f[2] for f in found), "clips of", len({f[1] for f in found}), "voices compared in", round(time.time() - began), "s", flush=True)


def work(i):
    return thinned(WORK[i])


def known(one, other, out):
    """Clips whose words are known, said with the training's own chance in pace, voice and pitch."""
    from ways import Voice
    from words import lists, miss, pick
    rng = np.random.default_rng(7)
    words, right, wrong = lists("autark", True)
    calls = ["".join((pick(rng, words["hey"]), " ", n)) for n in words["name"]]
    misses = sorted({"".join(miss(rng, words, right, wrong)) for _ in range(26)})
    them = []  # rows, length, voice, words, is it a call, size
    for v, folder in enumerate((one, other)):
        voice = Voice(folder)
        voice.check("".join(calls + misses))
        for text in calls + misses:
            for _ in range(8):
                size = rng.uniform(.84, 1.2)
                x, end, _ = voice.say(list(text), ["."], None, rng.uniform(.72, 1.35), size, rng.uniform(.3, .85), rng.uniform(.2, .95))
                s = seen(x, end)
                if s:
                    them.append((*s, v, text, text in calls, size))
    x, pairs = np.stack([t[0] for t in them]), collections.defaultdict(list)
    for i in range(1, len(them)):
        d, (_, long, v, text, call, size) = far(x[:i], x[i]), them[i]
        for j in range(i):
            _, long2, v2, text2, call2, size2 = them[j]
            if max(long, long2) > LONGER * min(long, long2):
                d[j] = np.inf
            if v == v2 and text == text2:
                pairs["same voice, same words, any pitch the training gives it"].append(d[j])
                if abs(np.log(size / size2)) < .05:
                    pairs["same voice, same words, about the same pitch"].append(d[j])
            elif v == v2 and call and call2:
                pairs["same voice, the call in another form"].append(d[j])
            elif v == v2 and call != call2:
                pairs["same voice, the call and a near miss (sets the limits)"].append(d[j])
            elif v != v2 and text == text2:
                pairs["two voices, same words (never compared in the count)"].append(d[j])
    limits = {k: float(np.quantile(pairs["same voice, the call and a near miss (sets the limits)"], q, method="lower")) for k, q in LEVELS.items()}
    json.dump(limits, open(f"{out}/limits.json", "w"))
    text = ["Pairs of clips taken for nearly the same, at each limit:", "", "| Pairs | How many | " + " | ".join(f"{k} (up to {v:.1f})" for k, v in limits.items()) + " |", "|---" * 5 + "|"]
    for what, ds in sorted(pairs.items()):
        text.append(f"| {what} | {len(ds)} | " + " | ".join(f"{100 * np.mean(np.array(ds) <= v):.1f}%" for v in limits.values()) + " |")
    open(f"{out}/known.md", "w").write("\n".join(text) + "\n")
    print("\n".join(text), flush=True)


def table(out):
    kinds = dict(yes="calls", no="other talk", near="near misses")
    text = [open(f"{out}/known.md").read(), "Clips, and how many remain when one of each group of near-equal ones is kept:", ""]
    limits, total = json.load(open(f"{out}/limits.json")), collections.defaultdict(collections.Counter)
    text += ["| Set | Kind | Voices | Clips | " + " | ".join(limits) + " |", "|---" * (4 + len(limits)) + "|"]
    row = lambda name, kind, voices, n: text.append(f"| {name} | {kind} | {voices} | {n['all']} | " + " | ".join(f"{n[k]} = {100 * n[k] / max(1, n['all']):.0f}%" for k in limits) + " |")
    with open(f"{out}/voices.tsv", "w", encoding="utf-8") as to:
        to.write("set\tkind\tvoice\tclips\t" + "\t".join(limits) + "\n")
        for path in sorted(glob.glob(f"{out}/count-*.json")):
            name, found = os.path.basename(path)[6:-5], json.load(open(path))
            for kind in kinds:
                n, mine = collections.Counter(), [f for f in found if f[0] == kind]
                for _, voice, before, after in mine:
                    n.update(after, all=before)
                    to.write("\t".join(map(str, (name, kind, voice, before, *(after[k] for k in limits)))) + "\n")
                if mine:
                    row(name, kinds[kind], len(mine), n)
                    total[kind].update(n)
    for kind, n in total.items():
        row("**all sets**", kinds[kind], "", n)
    text += ["", "Sets are not compared with each other, so a clip that has its like only in another set stays."]
    open(f"{out}/alike.md", "w", encoding="utf-8").write("\n".join(text) + "\n")
    print("\n".join(text))


if __name__ == "__main__":
    dict(known=known, count=count, table=table)[sys.argv[1]](*sys.argv[2:])
