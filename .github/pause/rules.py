"""How each rule finds the pause (throwaway, ci/hey-autark-pause-*).

rules.py <silero.onnx> <folder of make.py, with Voices' .p beside each file>
A pause: 1.2 s without a block that counts as the person speaking. Per rule and room:
found: % of takes in which it came within 6 s after the last word; after: how long after it (median, slowest tenth);
early: % in which it came before the last word more often than the same take has such gaps in the quiet room; never: % with no word heard at all.
"""
import sys
import numpy as np
import onnxruntime as ort

RATE, BLOCK, PAUSE = 16000, 512, int(1.2 * 16000)
net, folder = sys.argv[1:3]
rows = [line.rstrip("\n").split("\t") for line in open(f"{folder}/takes.tsv", encoding="utf-8")]
session = ort.InferenceSession(net)


def published(x):
    state, before, got = np.zeros((2, 1, 128), np.float32), np.zeros(64, np.float32), []
    for i in range(0, len(x) // BLOCK * BLOCK, BLOCK):
        now = np.concatenate([before, x[i:i + BLOCK]])
        p, state = session.run(None, {"input": now[None], "state": state, "sr": np.array(RATE, np.int64)})
        got.append(float(p.ravel()[0]))
        before = x[i + BLOCK - 64:i + BLOCK]
    return np.array(got)


def near(p, level, likely, share, fade=.99926):
    own, got = 0., np.zeros(len(p), bool)
    for i in range(len(p)):
        own *= fade
        if p[i] >= likely:
            own = max(own, level[i])
            got[i] = level[i] >= share * own
    return got


def pauses(spoke):
    """Samples at which a pause of 1.2 s is complete, one per pause; none before the first word."""
    out, last, told = [], None, False
    for i, s in enumerate(spoke):
        if s:
            last, told = (i + 1) * BLOCK, False
        elif last is not None and not told and (i + 1) * BLOCK - last >= PAUSE:
            out.append((i + 1) * BLOCK)
            told = True
    return out


RULES = {"today, loud": lambda p, l: l >= .018}
for likely in (.5, .3):
    for share in (0, .1, .15, .2, .25, .3, .4, .5):
        RULES[f"voice {likely} near {share}"] = lambda p, l, likely=likely, share=share: near(p, l, likely, share)
off, table, own = [], {}, 0
for n, (file, room, start, end) in enumerate(rows):
    x = np.fromfile(f"{folder}/{file}", "<i2").astype(np.float32) / 32768
    p, end = np.fromfile(f"{folder}/{file}.p", "<f4"), int(end)
    if n < 40:
        off.append(np.abs(published(x) - p).max())
    level = np.sqrt(np.mean(x[:len(p) * BLOCK].reshape(-1, BLOCK) ** 2, 1))
    if room == "quiet":  # the first of each take: gaps the person makes themselves
        own = sum(t < end for t in pauses(level >= .1 * np.percentile(level[:end // BLOCK], 90)))
    for rule, f in RULES.items():
        spoke = f(p, level)
        got = pauses(spoke)
        after = [t for t in got if t >= end]
        table.setdefault((rule, room), []).append(((after[0] - end) / RATE if after else None, sum(t < end for t in got) > own, not spoke.any()))
print("the app's net against the published one, 40 files: largest difference", f"{max(off):.4f}")
names = list(dict.fromkeys(r[1] for r in rows))
print("rule (found % | after s: median, slowest tenth | early % | never %)\t" + "\t".join(names))
for rule in RULES:
    line = []
    for room in names:
        got = table[(rule, room)]
        after = sorted(g[0] for g in got if g[0] is not None) or [0]
        found, early, never = (round(100 * np.mean(x)) for x in ([g[0] is not None for g in got], [g[1] for g in got], [g[2] for g in got]))
        line.append(f"{found} | {after[len(after) // 2]:.1f} {after[int(len(after) * .9)]:.1f} | {early} | {never}")
    print(rule + "\t" + "\t".join(line))
