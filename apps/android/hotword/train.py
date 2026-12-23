"""Trains the detector on the rows of sounds.py and writes the weights WordEar.java reads.
Owns: the shape of the net, what counts as a hit, which step of the training is kept (by the choose folder).
Never: the final test. It is not in either folder.

train.py <train folder> <choose folder> <steps> <out.bin> [channels] [looks back, e.g. 1,2,4,8,4,2] [threads]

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
LOOK = 40000  # so many clips of talk are listened to again to find the ones it still mistakes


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

    def look(self, rng, net, count):
        """Listens to some clips again; those it mistakes for the words come up to 20 times as often."""
        at = np.sort(rng.choice(len(self.hard), min(count, len(self.hard)), replace=False))
        for i in range(0, len(at), 512):
            self.hard[at[i:i + 512]] = .05 + scores(net, self.get(at[i:i + 512])[0]).max(1)
        self.sum()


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


def main(folder, choose, steps, path, wide=128, back="1,2,4,8,4,2"):
    steps, rng = int(steps), np.random.default_rng(1)
    torch.manual_seed(1)
    found, test = sets(folder), sets(choose)
    parts = lambda *ends: [(k, v) for k, v in found.items() if k.endswith(ends)]
    yes, no = Draw(parts("-yes")), Draw(parts("-no", "-near"))
    real = Draw([(k, v) for k, v in found.items() if k.startswith("train-")], even=True)
    print("clips", len(yes.odds), len(no.odds), len(real.odds), "sets", len(found), "to choose by", len(test), flush=True)
    net = Net(int(wide), [int(s) for s in back.split(",")])
    mean, best = copy.deepcopy(net).eval(), 0
    print("weights", sum(p.numel() for p in net.parameters()))
    learn = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=2e-3)
    plan = torch.optim.lr_scheduler.OneCycleLR(learn, 4e-3, steps, pct_start=.15)
    places, began = torch.arange(ROWS)[None], time.time()
    for step in range(steps):
        if step and step % 2500 == 0:
            real.look(rng, mean, LOOK), no.look(rng, mean, LOOK // 4)
        (a, end), (b, _), (c, _) = yes.get(yes.pick(rng, YES)), no.get(no.pick(rng, NO)), real.get(real.pick(rng, REAL))
        rows = np.concatenate([a, b, c]).astype(np.float32) / 64
        for row in rows:  # holes in time and pitch
            t, m = rng.integers(0, ROWS - 8), rng.integers(0, MELS - 6)
            row[t:t + rng.integers(0, 6)] = 0
            row[:, m:m + rng.integers(0, 6)] = 0
        end = torch.from_numpy(np.concatenate([end, np.full(NO + REAL, 10 ** 6)]))[:, None]
        out = net(torch.from_numpy(rows).transpose(1, 2))
        at = places - end
        hit = torch.where((at >= -BEFORE) & (at <= AFTER), out, torch.tensor(-1e4))[:YES]
        wrong = torch.where((at < -QUIET) | ((at > 60) & (at < 10 ** 5)), out, torch.tensor(-1e4))
        # the best rows of the window must rise together, and the worst rows elsewhere must not
        loss = F.softplus(-hit.topk(4, 1)[0]).mean() + 1.5 * F.softplus(wrong.topk(6, 1)[0]).mean()
        learn.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 5)
        learn.step()
        plan.step()
        with torch.no_grad():  # the net that counts is the running mean of the one that learns
            keep = min(.999, (step + 1) / (step + 20))
            for m, n in zip(mean.state_dict().values(), net.state_dict().values()):
                m.copy_(m * keep + n * (1 - keep)) if m.is_floating_point() else m.copy_(n)
        if step % 200 == 0:
            print(step, round(loss.item(), 4), round(time.time() - began), flush=True)
        if step % 2500 == 2499 or step == steps - 1:
            print("step", step + 1, flush=True)
            now = report(mean, test)
            if now >= best:
                best = now
                write(mean, path, .85)
                torch.save(dict(net=mean.state_dict(), wide=mean.wide, steps=mean.steps), path + ".pt")
    print("kept the one that heard", round(100 * best, 1), "% at 4 an hour", flush=True)


if __name__ == "__main__":
    torch.set_num_threads(int(sys.argv[7]) if len(sys.argv) > 7 else 4)
    main(*sys.argv[1:7])
