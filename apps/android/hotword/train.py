"""Trains the detector on the rows of sounds.py and writes the weights WordEar.java reads.
Owns: the shape of the net, what counts as a hit, which step of the training is kept (by the choose folder).
Never: the final test. It is not in either folder.

train.py <train folder> <choose folder> <steps> <out.bin> [channels] [looks back, e.g. 1,2,4,8,4,2] [threads] [<word>=<value>...]
train.py check [<word>=<value>...]: whether it knows the words and can open the nets they name, before hours of mixing

Words, one for each thing a variant does differently (WORDS holds what is so without them):
from=<net.pt>       goes on from this finished net: its shape, no steep start, and its report before the first step is the mark to beat
teach=<net.pt>,...  learns also from what these finished nets say together about the same clips
rate= wrong=        the highest learning rate; how much a wrong wake weighs against a missed call
look= every= floor= so many clips of talk are listened to again, every so many steps; the share that an easy one keeps
holes= warp=        holes in time and in pitch a clip; half of the clips up to so much faster, slower, deeper, higher (.1 = 10 %)
seed=               other dice

The net hears one row of 40 numbers per 20 ms and only what came before it: a first layer over 3 rows, then blocks that each
look back over 5 rows, so many rows apart – about 1.7 s in all – and one score per row.
"""
import copy, glob, os, re, struct, sys, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROWS, MELS = 160, 40
BEFORE, AFTER, QUIET = 3, 14, 9  # the score rises from 60 ms before to 280 ms after the words; earlier than 180 ms before them it must not
YES, NO, REAL = 48, 40, 72  # clips of each kind per step: the words, other made-up speech, real talk
WORDS = {"from": "", "teach": "", "rate": 4e-3, "wrong": 1.5, "look": 40000, "every": 2500, "floor": .05, "holes": 1, "warp": 0., "seed": 1}


class Block(nn.Module):
    def __init__(self, wide, step):
        super().__init__()
        self.pad = 4 * step
        self.depth = nn.Conv1d(wide, wide, 5, dilation=step, groups=wide, bias=False)
        self.norm1 = nn.BatchNorm1d(wide)
        self.point = nn.Conv1d(wide, wide, 1, bias=False)
        self.norm2 = nn.BatchNorm1d(wide)

    def forward(self, x):
        y = F.relu(self.norm1(self.depth(F.pad(x, (self.pad, 0)))))
        return x + F.relu(self.norm2(self.point(y)))


class Net(nn.Module):
    def __init__(self, wide=128, steps=(1, 2, 4, 8, 4, 2)):
        super().__init__()
        self.wide, self.steps = wide, tuple(steps)
        self.first = nn.Conv1d(MELS, wide, 3, bias=False)
        self.norm = nn.BatchNorm1d(wide)
        self.blocks = nn.Sequential(*[Block(wide, s) for s in steps])
        self.last = nn.Conv1d(wide, 1, 1)

    def forward(self, x):  # batch, mels, rows
        x = F.relu(self.norm(self.first(F.pad(x, (2, 0)))))
        return self.last(F.dropout(self.blocks(x), .1, self.training))[:, 0]


class Together(nn.Module):
    """Several finished nets as one: the mean of their scores."""

    def __init__(self, nets):
        super().__init__()
        self.nets = nn.ModuleList(nets)

    def forward(self, x):
        return torch.stack([n(x) for n in self.nets]).mean(0)


def load(path):
    old = torch.load(path, map_location="cpu", weights_only=True)
    net = Net(old["wide"], old["steps"])
    net.load_state_dict(old["net"])
    return net


def understood(words):
    """(what holds, the net it goes on from or None, the teachers as one or None)"""
    say = dict(WORDS)
    for word in words:
        key, value = word.split("=", 1)
        say[key] = type(WORDS[key])(value)
    print("words", say, flush=True)
    return (say, load(say["from"]) if say["from"] else None,
            Together([load(p) for p in say["teach"].split(",")]).eval() if say["teach"] else None)


def write(net, path, limit):
    """int16 weights with one scale per tensor; the norms are folded into them."""
    def fold(conv, norm):
        scale = norm.weight / torch.sqrt(norm.running_var + norm.eps)
        return conv.weight * scale[:, None, None], norm.bias - norm.running_mean * scale

    tensors = [*fold(net.first, net.norm)]
    for b in net.blocks:
        tensors += [*fold(b.depth, b.norm1), *fold(b.point, b.norm2)]
    tensors += [net.last.weight, net.last.bias]
    with open(path, "wb") as out:
        out.write(struct.pack("<4sfii", b"HA01", limit, net.wide, len(net.steps)) + struct.pack(f"<{len(net.steps)}i", *net.steps))
        for t in tensors:
            t = t.detach().numpy().astype(np.float64).ravel()
            scale = max(np.abs(t).max(), 1e-9) / 32767
            out.write(struct.pack("<fi", scale, len(t)) + np.round(t / scale).astype("<i2").tobytes())


def save(net, path):
    write(net, path, .85)
    torch.save(dict(net=net.state_dict(), wide=net.wide, steps=net.steps), path + ".pt")


def sets(folder):
    """{name: (rows, about)} of a folder; rows stay on the disk."""
    found = {}
    for path in sorted(glob.glob(f"{folder}/*.npy")):
        if not os.path.exists(path[:-4] + ".u8"):
            continue
        about = np.load(path)
        if len(about):
            found[os.path.basename(path)[:-4]] = (np.memmap(path[:-4] + ".u8", np.uint8, "r", shape=(len(about), ROWS, MELS)), about)
    return found


class Draw:
    """Clips of many sets. German and English get two fifths each, accents (xx-) one, a set by the root of its speakers, however many clips it has."""

    def __init__(self, parts, even=False):
        self.rows, self.about = [p[1][0] for p in parts], [p[1][1] for p in parts]
        self.first = np.cumsum([0] + [len(a) for a in self.about])
        # name_2 and name_3 are pieces of one voice that were spoken side by side: together they count once
        root = [re.sub(r"_[a-z0-9]+", "", p[0]) for p in parts]
        share = np.array([len(a) if even else max(3, len(np.unique(a[:, 1])) ** .5) / root.count(r) for a, r in zip(self.about, root)], np.float64)
        for tongue, much in (("de-", 1), ("en-", 1), ("xx-", .5)) if not even else ():
            mine = np.array([p[0].startswith(tongue) for p in parts])
            share[mine] *= much / max(share[mine].sum(), 1e-9)
        self.share = np.concatenate([np.full(len(a), s / len(a)) for a, s in zip(self.about, share)])
        self.hard = np.ones(len(self.share))
        self.sum()

    def sum(self):
        self.odds = np.cumsum(self.share * self.hard)
        self.odds /= self.odds[-1]

    def pick(self, rng, count):
        return np.minimum(np.searchsorted(self.odds, rng.random(count)), len(self.odds) - 1)

    def get(self, at):
        which = np.searchsorted(self.first, at, "right") - 1
        return (np.stack([self.rows[w][i - self.first[w]] for w, i in zip(which, at)]),
                np.array([self.about[w][i - self.first[w], 0] for w, i in zip(which, at)]))

    def look(self, rng, net, count, floor):
        """Listens to some clips again; those it mistakes for the words come up to 1 / floor times as often as the easy ones."""
        began, at = time.time(), np.sort(rng.choice(len(self.hard), min(count, len(self.hard)), replace=False))
        for i in range(0, len(at), 512):
            self.hard[at[i:i + 512]] = floor + scores(net, self.get(at[i:i + 512])[0]).max(1)
        self.sum()
        bad, odds = at[self.hard[at] > floor + .3], np.diff(self.odds, prepend=0)
        print(f"  listened to {len(at)} of {len(self.hard)} in {time.time() - began:.0f} s: {len(bad)} of them over .3, from now {100 * odds[bad].sum():.1f}% of the draws", flush=True)


def scores(net, rows):
    was = net.training
    net.eval()
    with torch.no_grad():
        p = torch.cat([torch.sigmoid(net(torch.from_numpy(np.asarray(rows[i:i + 256], np.float32) / 64).transpose(1, 2))) for i in range(0, len(rows), 256)])
    net.train(was)
    return F.avg_pool1d(F.pad(p[:, None], (2, 0)), 3, 1)[:, 0].numpy()  # WordEar: the mean of the last three rows


def report(net, test, wanted=(1, 2, 4, 8)):
    """Hits of the choose voices at the limits that give so many wrong ones per hour of talk; the mean at 4 an hour decides."""
    peaks = {}
    for name, (rows, about) in test.items():
        p = scores(net, rows)
        at = np.arange(ROWS)[None] - about[:, :1]
        peaks[name] = np.where((at >= -QUIET) & (at <= 25), p, 0).max(1) if name.endswith("-yes") else p.max(1)
    real = np.sort(np.concatenate([v for k, v in peaks.items() if k.startswith("choose-")]))[::-1]
    hours, best = len(real) * ROWS * .02 / 3600, 0
    for rate in wanted:
        limit = float(real[min(len(real) - 1, int(rate * hours))])
        hits = {k: float((v > limit).mean()) for k, v in peaks.items() if k.endswith("-yes")}
        others = {k: float((v > limit).mean()) for k, v in peaks.items() if not k.endswith("-yes") and not k.startswith("choose-")}
        best = np.mean(list(hits.values())) if rate == 4 else best
        print(f"  {rate}/h of talk ({hours:.1f} h): limit {limit:.3f}, heard {100 * np.mean(list(hits.values())):.1f}% |",
              " ".join(f"{k[:-4]} {100 * v:.1f}" for k, v in hits.items()), "| wrong", " ".join(f"{k} {100 * v:.1f}" for k, v in others.items()), flush=True)
    return best


def warp(rng, rows, end, much):
    """Half of the clips as if said faster or slower and by a longer or shorter throat, up to so much; the words still end at the same row."""
    low, top = (2595 * np.log10(1 + f / 700) for f in (80, 7600))  # the pitch axis of front.py
    gap = (top - low) / (MELS + 1)
    hertz = 700 * (10 ** ((low + gap * np.arange(1, MELS + 1)) / 2595) - 1)
    for i in np.flatnonzero(rng.random(len(rows)) < .5):
        fast, throat = 1 + rng.uniform(-much, much, 2)
        hold = int(end[i]) if 0 <= end[i] < ROWS else ROWS // 2
        t = np.abs(np.rint(hold + (np.arange(ROWS) - hold) * fast).astype(int))  # what is missing at an edge is mirrored
        t = np.where(t >= ROWS, 2 * (ROWS - 1) - t, t)
        m = np.clip((2595 * np.log10(1 + hertz * throat / 700) - low) / gap - 1, 0, MELS - 1)
        a = np.minimum(m.astype(int), MELS - 2)
        clip, part = rows[i][t], (m - a).astype(np.float32)
        rows[i] = clip[:, a] * (1 - part) + clip[:, a + 1] * part


def main(folder, choose, steps, path, wide=128, back="1,2,4,8,4,2", *words):
    say, old, teacher = understood(words)
    steps, rng = int(steps), np.random.default_rng(say["seed"])
    torch.manual_seed(say["seed"])
    found, test = sets(folder), sets(choose)
    parts = lambda *ends: [(k, v) for k, v in found.items() if k.endswith(ends)]
    yes, no = Draw(parts("-yes")), Draw(parts("-no", "-near"))
    real = Draw([(k, v) for k, v in found.items() if k.startswith("train-")], even=True)
    print("clips", len(yes.odds), len(no.odds), len(real.odds), "sets", len(found), "to choose by", len(test), flush=True)
    net = old or Net(int(wide), [int(s) for s in back.split(",")])
    mean, best = copy.deepcopy(net).eval(), 0
    print("weights", sum(p.numel() for p in net.parameters()))
    learn = torch.optim.AdamW(net.parameters(), say["rate"], weight_decay=2e-3)
    if old:  # the rate is reached within 500 steps and falls from there
        plan = torch.optim.lr_scheduler.LambdaLR(learn, lambda s: min(1, (s + 1) / 500) * (1 + np.cos(np.pi * min(1, s / steps))) / 2)
        print("as it came", flush=True)
        best = report(mean, test)
        save(mean, path)
    else:
        plan = torch.optim.lr_scheduler.OneCycleLR(learn, say["rate"], steps, pct_start=.15)
    if teacher:
        print("the teachers together", flush=True)
        report(teacher, test)
    places, began, drawing = torch.arange(ROWS)[None], time.time(), 0
    for step in range(steps):
        if step % say["every"] == 0 and (step or old):
            real.look(rng, mean, say["look"], say["floor"]), no.look(rng, mean, say["look"] // 4, say["floor"])
        start = time.time()
        (a, end), (b, _), (c, _) = yes.get(yes.pick(rng, YES)), no.get(no.pick(rng, NO)), real.get(real.pick(rng, REAL))
        rows = np.concatenate([a, b, c]).astype(np.float32) / 64
        if say["warp"]:
            warp(rng, rows, np.concatenate([end, np.full(NO + REAL, -1)]), say["warp"])
        for row in rows:  # holes in time and pitch
            for _ in range(say["holes"]):
                t, m = rng.integers(0, ROWS - 8), rng.integers(0, MELS - 6)
                row[t:t + rng.integers(0, 6)] = 0
                row[:, m:m + rng.integers(0, 6)] = 0
        drawing += time.time() - start
        end = torch.from_numpy(np.concatenate([end, np.full(NO + REAL, 10 ** 6)]))[:, None]
        out = net(torch.from_numpy(rows).transpose(1, 2))
        at = places - end
        hit = torch.where((at >= -BEFORE) & (at <= AFTER), out, torch.tensor(-1e4))[:YES]
        wrong = torch.where((at < -QUIET) | ((at > 60) & (at < 10 ** 5)), out, torch.tensor(-1e4))
        # the best rows of the window must rise together, and the worst rows elsewhere must not
        loss = F.softplus(-hit.topk(4, 1)[0]).mean() + say["wrong"] * F.softplus(wrong.topk(6, 1)[0]).mean()
        if teacher:  # the rows of a clip where it is furthest from what the teachers say
            with torch.no_grad():
                told = torch.sigmoid(teacher(torch.from_numpy(rows).transpose(1, 2)))
                sure = F.binary_cross_entropy(told, told, reduction="none")
            loss = loss + (F.binary_cross_entropy_with_logits(out, told, reduction="none") - sure).topk(6, 1)[0].mean()
        learn.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 5)
        learn.step()
        plan.step()
        with torch.no_grad():  # the net that counts is the running mean of the one that learns
            keep = .999 if old else min(.999, (step + 1) / (step + 20))
            for m, n in zip(mean.state_dict().values(), net.state_dict().values()):
                m.copy_(m * keep + n * (1 - keep)) if m.is_floating_point() else m.copy_(n)
        if step % 200 == 0:
            print(step, round(loss.item(), 4), round(time.time() - began), flush=True)
        if step % 2500 == 2499 or step == steps - 1:
            print("step", step + 1, f"after {time.time() - began:.0f} s, {drawing:.0f} of them for drawing the clips", flush=True)
            now = report(mean, test)
            if now >= best:
                best = now
                save(mean, path)
    print("kept the one that heard", round(100 * best, 1), "% at 4 an hour", flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "check":
        understood(sys.argv[2:])
    else:
        torch.set_num_threads(int(sys.argv[7]) if len(sys.argv) > 7 else 4)
        main(*sys.argv[1:7], *sys.argv[8:])
