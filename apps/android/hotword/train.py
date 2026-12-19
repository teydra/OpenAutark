"""Trains the detector on the clips of sounds.py and writes the weights WordEar.java reads.

train.py <data folder> <steps> <out.bin> [threads]

The net hears one row of 40 numbers per 20 ms and only what came before it: a first layer over 3 rows, then blocks that
each look back over 5 rows 1, 2, 4, 8 and 4 rows apart – about 1.6 s in all – and one score per row.
"""
import glob, os, struct, sys, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROWS, MELS, CHANNELS, STEPS = 160, 40, 64, (1, 2, 4, 8, 4)
BEFORE, AFTER, QUIET = 3, 14, 9  # the score rises from 60 ms before to 280 ms after the words; earlier than 180 ms before them it must not
HELD = {"vctk": 99}  # speakers from here on are never trained on
TEST_VOICES = ("kerstin",)
SHARE = {"vctk": 2}  # of the steps; the others 1
YES, NO, REAL = 36, 26, 42  # clips of each kind per step


class Block(nn.Module):
    def __init__(self, step):
        super().__init__()
        self.pad = 4 * step
        self.depth = nn.Conv1d(CHANNELS, CHANNELS, 5, dilation=step, groups=CHANNELS, bias=False)
        self.norm1 = nn.BatchNorm1d(CHANNELS)
        self.point = nn.Conv1d(CHANNELS, CHANNELS, 1, bias=False)
        self.norm2 = nn.BatchNorm1d(CHANNELS)

    def forward(self, x):
        y = F.relu(self.norm1(self.depth(F.pad(x, (self.pad, 0)))))
        return x + F.relu(self.norm2(self.point(y)))


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.first = nn.Conv1d(MELS, CHANNELS, 3, bias=False)
        self.norm = nn.BatchNorm1d(CHANNELS)
        self.blocks = nn.Sequential(*[Block(s) for s in STEPS])
        self.last = nn.Conv1d(CHANNELS, 1, 1)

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
        out.write(struct.pack("<4sfii", b"HA01", limit, CHANNELS, len(STEPS)) + struct.pack(f"<{len(STEPS)}i", *STEPS))
        for t in tensors:
            t = t.detach().numpy().astype(np.float64).ravel()
            scale = max(np.abs(t).max(), 1e-9) / 32767
            out.write(struct.pack("<fi", scale, len(t)) + np.round(t / scale).astype("<i2").tobytes())


def load(folder):
    """(train yes, train no, train real speech), and the held-out sets by name."""
    yes, no, real, test = [], [], [], {}
    for path in sorted(glob.glob(f"{folder}/*.npy")):
        name = os.path.basename(path)[:-4]
        about = np.load(path)
        rows = np.fromfile(path[:-4] + ".u8", np.uint8)[:len(about) * ROWS * MELS].reshape(-1, ROWS, MELS)
        voice = name.rsplit("-", 1)[0].split(".")[0]
        if name.startswith("train-"):
            real.append(rows)
        elif name.startswith("dev-") or voice in TEST_VOICES:
            test[name] = (rows, about)
        else:
            held = about[:, 1] >= HELD.get(voice, 10 ** 6)
            if held.any():
                test[name] = (rows[held], about[held])
            (yes if name.endswith("-yes") else no).append((rows[~held], about[~held], SHARE.get(voice, 1)))

    def join(parts):  # a voice is drawn by its share, however many clips it has
        odds = np.concatenate([np.full(len(p[0]), p[2] / len(p[0])) for p in parts])
        odds /= odds.sum()
        return np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts]), odds

    return join(yes), join(no), np.concatenate(real), test


def scores(net, rows):
    net.eval()
    with torch.no_grad():
        out = [torch.sigmoid(net(torch.from_numpy(rows[i:i + 256].astype(np.float32) / 64).transpose(1, 2))) for i in range(0, len(rows), 256)]
    net.train()
    p = torch.cat(out)
    return F.avg_pool1d(F.pad(p[:, None], (2, 0)), 3, 1)[:, 0].numpy()  # WordEar: the mean of the last three rows


def report(net, test):
    peaks = {}
    for name, (rows, about) in test.items():
        p = scores(net, rows)
        if name.endswith("-yes"):
            at = np.arange(ROWS)[None] - about[:, :1]
            peaks[name] = np.where((at >= -QUIET) & (at <= 25), p, 0).max(1)
        else:
            peaks[name] = p.max(1)
    real = np.concatenate([v for k, v in peaks.items() if k.startswith("dev-")])
    hours = len(real) * ROWS * .02 / 3600
    for limit in (.5, .7, .8, .9, .95, .98):
        print(limit, " ".join(f"{k} {100 * (v > limit).mean():.1f}%" for k, v in peaks.items() if not k.startswith("dev-")),
              f"real speech {(real > limit).sum() / hours:.1f}/h", flush=True)


def main(folder, steps, path):
    rng = np.random.default_rng(1)
    torch.manual_seed(1)
    yes, no, real, test = load(folder)
    print("clips", len(yes[0]), len(no[0]), len(real), flush=True)
    net = Net()
    print("weights", sum(p.numel() for p in net.parameters()))
    learn = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3)
    plan = torch.optim.lr_scheduler.OneCycleLR(learn, 4e-3, steps)
    hard = np.ones(len(real))
    places, began = torch.arange(ROWS)[None], time.time()
    for step in range(steps):
        if step and step % 1500 == 0:  # look harder at the speech it still mistakes
            hard = .05 + scores(net, real).max(1)
        a, b = rng.choice(len(yes[0]), YES, p=yes[2]), rng.choice(len(no[0]), NO, p=no[2])
        c = rng.choice(len(real), REAL, p=hard / hard.sum())
        rows = np.concatenate([yes[0][a], no[0][b], real[c]]).astype(np.float32) / 64
        for row in rows:  # holes in time and pitch
            t, m = rng.integers(0, ROWS - 6), rng.integers(0, MELS - 5)
            row[t:t + rng.integers(0, 4)] = 0
            row[:, m:m + rng.integers(0, 5)] = 0
        end = torch.from_numpy(np.concatenate([yes[1][a, 0], np.full(NO + REAL, 10 ** 6)]))[:, None]
        out = net(torch.from_numpy(rows).transpose(1, 2))
        at = places - end
        hit = torch.where((at >= -BEFORE) & (at <= AFTER), out, torch.tensor(-1e4))[:YES]
        quiet = (at < -QUIET) | ((at > 60) & (at < 10 ** 5))
        wrong = torch.where(quiet, out, torch.tensor(-1e4))
        # the best three rows of the window must rise together, and the worst rows elsewhere must not
        loss = F.softplus(-hit.topk(4, 1)[0]).mean() + 1.5 * F.softplus(wrong.topk(6, 1)[0]).mean()
        learn.zero_grad()
        loss.backward()
        learn.step()
        plan.step()
        if step % 100 == 0:
            print(step, round(loss.item(), 4), round(time.time() - began), flush=True)
        if step % 1000 == 999 or step == steps - 1:
            report(net, test)
            write(net, path, .85)
            torch.save(net.state_dict(), path + ".pt")


if __name__ == "__main__":
    torch.set_num_threads(int(sys.argv[4]) if len(sys.argv) > 4 else 2)
    main(sys.argv[1], int(sys.argv[2]), sys.argv[3])
