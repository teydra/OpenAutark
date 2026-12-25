"""Trains the detector on the rows of sounds.py and writes the weights WordEar.java reads.
Owns: the shape of the net, what counts as a hit, which step of the training is kept (by the choose folder).
Never: the final test. It is not in either folder.

train.py <train folder> <choose folder> <steps> <out.bin> [channels] [looks back, e.g. 1,2,4,8,4,2] [threads] [<word>=<value>...]
train.py check <steps> <channels> <looks back> [<word>=<value>...]: whether it knows the words and can open what they name, before hours of mixing

Words, one for each thing a variant does differently (WORDS holds what is so without them):
from=<net.pt>       goes on from this finished net: its shape, no steep start, and its report before the first step is the mark to beat
teach=<net.pt>,...  learns also from what these finished nets say together about the same clips
rate= wrong=        the highest learning rate; how much a wrong wake weighs against a missed call
look= every= floor= so many clips of talk are listened to again, every so many steps; the share that an easy one keeps
holes= warp=        holes in time and in pitch a clip; half of the clips up to so much faster, slower, deeper, higher (.1 = 10 %)
seed=               other dice
keep=               so many seconds at most between two states: beside the net, <out.bin>.state holds all that a cut training needs
                    to go on. It is gone when the training is through
on=<out.bin.state>  goes on from there as if nothing had been, with the same words, nets and clips as before; it stops if they differ

The net hears one row of 40 numbers per 20 ms and only what came before it: a first layer over 3 rows, then blocks that each
look back over 5 rows, so many rows apart – about 1.7 s in all – and one score per row.
"""
import copy, glob, os, re, struct, sys, time, zlib
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROWS, MELS = 160, 40
BEFORE, AFTER, QUIET = 3, 14, 9  # the score rises from 60 ms before to 280 ms after the words; earlier than 180 ms before them it must not
YES, NO, REAL = 48, 40, 72  # clips of each kind per step: the words, other made-up speech, real talk
WORDS = {"from": "", "teach": "", "rate": 4e-3, "wrong": 1.5, "look": 40000, "every": 2500, "floor": .05, "near": 0, "easy": 0., "fair": 0, "plain": 1., "holes": 1, "warp": 0., "seed": 1, "keep": 300, "on": ""}


# near: how many of the look-alikes are listened to again (0: a quarter of look), easy: their floor (0: the same as floor), fair: 1 = clips nobody listened to yet
# count like the average of those listened to. Without it they keep the full share, and beside a small floor nearly all draws are theirs, not the mistaken ones'
# plain: so many times as often come the calls said plainly, beside the hurried, short, slow, swallowed, joined and pocketed ones of the same language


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


def sign(*arrays):
    """One number for what is in them."""
    crc = 0
    for a in arrays:
        crc = zlib.crc32(np.ascontiguousarray(a).tobytes(), crc)
    return crc


def understood(steps, wide, back, words):
    """(what holds, the net it goes on from or None, the teachers as one or None, what makes this training the one it is, the state it goes on from or None)"""
    say = dict(WORDS)
    for word in words:
        key, value = word.split("=", 1)
        say[key] = type(WORDS[key])(value)
    print("words", say, flush=True)
    old = load(say["from"]) if say["from"] else None
    teacher = Together([load(p) for p in say["teach"].split(",")]).eval() if say["teach"] else None
    same = {k: v for k, v in say.items() if k not in ("on", "keep")} | {"steps": int(steps), "channels": int(wide), "looks back": back}
    for key, net in (("from", old), ("teach", teacher)):  # the nets themselves: a file of the same name may hold another one
        same[key] = sign(*(v.numpy() for v in net.state_dict().values())) if net else 0
    was = torch.load(say["on"], map_location="cpu", weights_only=True) if say["on"] else None
    if was:
        alike("words", was["same"], same)
        print(f"goes on from step {was['step']} of {steps}", flush=True)
    return say, old, teacher, same, was


def alike(what, before, now):
    """A second half is only one with the same words, nets and clips as the first; anything else is a training nobody asked for."""
    other = [f"{k}: {before.get(k, 'none')} before, {now.get(k, 'none')} now" for k in sorted(before.keys() | now.keys()) if before.get(k) != now.get(k)]
    if other:
        sys.exit(f"CANNOT GO ON: other {what} than in the first half: " + "; ".join(other[:8]) + (f"; and {len(other) - 8} more" if other[8:] else ""))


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


def whole(make, path):
    """The file is the old one or the new one, never half of it, whenever this is killed."""
    make(path + ".new")
    with open(path + ".new", "rb+") as f:
        os.fsync(f.fileno())
    os.replace(path + ".new", path)


def save(net, path):
    whole(lambda p: write(net, p, .85), path)
    whole(lambda p: torch.save(dict(net=net.state_dict(), wide=net.wide, steps=net.steps), p), path + ".pt")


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

    def __init__(self, parts, even=False, plain=1.):
        self.rows, self.about = [p[1][0] for p in parts], [p[1][1] for p in parts]
        self.first = np.cumsum([0] + [len(a) for a in self.about])
        # name_2 and name_3 are pieces of one voice that were spoken side by side: together they count once
        # the same voices in a loud room ("_loud", sounds.py) count half as much beside them, so that a third of all clips is loud
        root = [re.sub(r"_(?!loud)[a-z0-9]+", "", p[0]) for p in parts]
        share = np.array([len(a) if even else max(3, len(np.unique(a[:, 1])) ** .5) / root.count(r) * (.5 if "_loud" in r else 1) for a, r in zip(self.about, root)], np.float64)
        share[[not re.search("hurried|short|slow|lost|alter|joined|pocket", p[0]) for p in parts]] *= plain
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

    def look(self, rng, net, count, floor, fair=0):
        """Listens to some clips again; those it mistakes for the words come up to 1 / floor times as often as the easy ones."""
        began, at, new = time.time(), np.sort(rng.choice(len(self.hard), min(count, len(self.hard)), replace=False)), fair and (self.hard == 1).all()
        for i in range(0, len(at), 512):
            self.hard[at[i:i + 512]] = floor + scores(net, self.get(at[i:i + 512])[0]).max(1)
        if new:
            rest = np.ones(len(self.hard), bool)
            rest[at] = False
            self.hard[rest] = self.hard[at].mean()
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
    say, old, teacher, same, was = understood(steps, wide, back, words)
    steps, rng = int(steps), np.random.default_rng(say["seed"])
    torch.manual_seed(say["seed"])
    found, test = sets(folder), sets(choose)
    parts = lambda *ends: [(k, v) for k, v in found.items() if k.endswith(ends)]
    yes, no = Draw(parts("-yes"), plain=say["plain"]), Draw(parts("-no", "-near"))
    real = Draw([(k, v) for k, v in found.items() if k.startswith("train-")], even=True)
    clips = {k: sign(about, rows[::max(1, len(rows) // 20)]) for part in (found, test) for k, (rows, about) in part.items()}
    if was:
        alike("clips", was["clips"], clips)
    print("clips", len(yes.odds), len(no.odds), len(real.odds), "sets", len(found), "to choose by", len(test), flush=True)
    print("of 100 drawn calls:", " ".join(f"{name[:-4]} {100 * yes.share[a:b].sum() / yes.share.sum():.2f}" for (name, _), a, b in zip(parts("-yes"), yes.first, yes.first[1:])), flush=True)
    net = old or Net(int(wide), [int(s) for s in back.split(",")])
    mean, best, chosen = copy.deepcopy(net).eval(), 0, None
    print("weights", sum(p.numel() for p in net.parameters()))
    learn = torch.optim.AdamW(net.parameters(), say["rate"], weight_decay=2e-3)
    if old:  # the rate is reached within 500 steps and falls from there
        plan = torch.optim.lr_scheduler.LambdaLR(learn, lambda s: float(min(1, (s + 1) / 500) * (1 + np.cos(np.pi * min(1, s / steps))) / 2))
        if not was:
            print("as it came", flush=True)
            best, chosen = report(mean, test), copy.deepcopy(mean.state_dict())
            save(mean, path)
    else:
        plan = torch.optim.lr_scheduler.OneCycleLR(learn, say["rate"], steps, pct_start=.15)
    if teacher and not was:
        print("the teachers together", flush=True)
        report(teacher, test)
    places, began, drawing, first = torch.arange(ROWS)[None], time.time(), 0, 0

    def keep_state(step):
        """All that the steps from this one on depend on. Whoever adds something to the loop that lasts longer than a step adds it here and below."""
        now = dict(same=same, clips=clips, step=step, best=float(best), chosen=chosen, net=net.state_dict(), mean=mean.state_dict(),
                    learn=learn.state_dict(), plan=plan.state_dict(), hard=[torch.from_numpy(d.hard) for d in (yes, no, real)],
                    dice=rng.bit_generator.state, luck=torch.get_rng_state(), spent=[time.time() - began, drawing])

        def make(p):
            torch.save(now, p)
            torch.load(p, weights_only=True)  # one that cannot be read again (a number of numpy is enough) must fail now, not when it is needed

        whole(make, path + ".state")

    if was:
        first, best, chosen = was["step"], was["best"], was["chosen"]
        if chosen:  # the best net so far, so that this half has it too when no later one is better
            mean.load_state_dict(chosen)
            save(mean, path)
        net.load_state_dict(was["net"]), mean.load_state_dict(was["mean"])
        learn.load_state_dict(was["learn"]), plan.load_state_dict(was["plan"])
        for draw, hard in zip((yes, no, real), was["hard"]):
            draw.hard = hard.numpy().copy()
            draw.sum()
        rng.bit_generator.state = was["dice"]
        torch.set_rng_state(was["luck"])
        began, drawing = time.time() - was["spent"][0], was["spent"][1]
        keep_state(first)
    kept = time.time()
    for step in range(first, steps):
        if step % say["every"] == 0 and (step or old):
            real.look(rng, mean, say["look"], say["floor"], say["fair"]), no.look(rng, mean, say["near"] or say["look"] // 4, say["easy"] or say["floor"], say["fair"])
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
                best, chosen = now, copy.deepcopy(mean.state_dict())
                save(mean, path)
        if step < steps - 1 and time.time() - kept >= say["keep"]:
            keep_state(step + 1)
            kept = time.time()
            print("state kept after step", step + 1, "of", steps, flush=True)
    if os.path.exists(path + ".state"):  # it is through: nothing to go on with
        os.remove(path + ".state")
    print("kept the one that heard", round(100 * best, 1), "% at 4 an hour", flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "check":
        understood(*sys.argv[2:5], sys.argv[5:])
    else:
        torch.set_num_threads(int(sys.argv[7]) if len(sys.argv) > 7 else 4)
        main(*sys.argv[1:7], *sys.argv[8:])
