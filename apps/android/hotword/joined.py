"""Makes the call out of two words real people said: "hey" of one, "autark" of another whose voice is about as high.
Owns: finding and cutting the two words, and joining them so that the cut itself is no sign of the words.
Never: the measurement. A joined clip has a cut no real call has, so the net is only ever tested on calls that were never joined.

joined.py find <list> <part, e.g. de100> <number> <archive> <captions> <out folder>   the recordings with one of the words, from one archive of YODAS
joined.py join <recognizer folder> <found folder> <out folder> <copies>               de-joined_1-yes and -near, as speak.py writes them

YODAS (CC BY 3.0) is what people put on YouTube. <list> holds one line a recording with "autark" in its caption: part, archive, id.
The look-alikes are made in the same way out of other words of the same recordings, so both have the same cuts.
"""
import collections, glob, io, os, re, sys, tarfile
import numpy as np
from speak import Dry, RATE, even, pitch, spoken

HEY, WORD = re.compile(r"^(hey|hei|hej)$"), re.compile(r"^autark$")
STEP = RATE // 100


def find(listed, part, number, archive, captions, out):
    import soundfile
    wanted = {l.split()[2] for l in open(listed, encoding="utf-8") if l.split()[:2] == [part, number]}
    for line in open(captions, encoding="utf-8", errors="replace"):
        name, _, text = line.rstrip("\n").partition(" ")
        if re.search(r"\bhey\b", text, re.I):
            wanted.add(name)
    os.makedirs(out, exist_ok=True)
    n = 0
    with tarfile.open(archive, "r|gz") as tar:
        for item in tar:
            name = os.path.basename(item.name).rsplit(".", 1)[0]
            if item.isfile() and name in wanted:
                x, rate = soundfile.read(io.BytesIO(tar.extractfile(item).read()), dtype="float32")
                x = x if x.ndim == 1 else x.mean(1)
                if .3 < len(x) / rate < 30:
                    np.save(f"{out}/{name}.npy", np.round(np.clip(even(x, rate), -1, 1) * 32767).astype(np.int16))
                    n += 1
    print(part, number, "found", n, "of", len(wanted), flush=True)


def words(ear, x):
    """[(word, first sample, last sample)] as the recognizer places them, moved to the quietest point nearby."""
    stream = ear.create_stream()
    stream.accept_waveform(RATE, np.concatenate([x, np.zeros(RATE // 2, np.float32)]))
    ear.decode_stream(stream)
    found = []  # word, when it begins, when its last piece begins
    for piece, at in zip(stream.result.tokens, stream.result.timestamps):
        if piece.startswith((" ", "▁")) or not found:
            found.append([piece.strip(" ▁"), at, at])
        else:
            found[-1][0] += piece
            found[-1][2] = at if piece.strip(".,!?") else found[-1][2]
    size = len(x) // STEP
    if size < 20:
        return []
    level = np.sqrt(np.mean(x[:size * STEP].reshape(size, STEP) ** 2, axis=1))
    level = np.convolve(level, np.ones(3) / 3, "same")

    def quiet(a, b):
        a, b = int(np.clip(a * 100, 0, size - 2)), int(np.clip(b * 100, 1, size - 1))
        return a + int(np.argmin(level[a:max(a + 1, b)]))

    out = []
    for k, (word, first, last) in enumerate(found):
        after = found[k + 1][1] if k + 1 < len(found) else last + .45
        out.append((word.lower().strip(".,!?"), quiet(first - .14, first + .04) * STEP, quiet(last + .1, min(after + .04, last + .45)) * STEP))
    return out


def join(rng, a, b, high_a, high_b):
    """b after a, a brought to about the height of b; the two overlap a little, touch, or leave a short pause."""
    ratio = float(np.clip(high_b / high_a, .87, 1.15)) if high_a and high_b else 1.
    a = even(a, max(1, round(RATE * ratio / 50)) * 50)
    a, b = a / (np.sqrt(np.mean(a ** 2)) + 1e-6), b / (np.sqrt(np.mean(b ** 2)) + 1e-6)
    soft = int(rng.uniform(.008, .025) * RATE)
    for x in (a, b):
        x[:soft] *= np.linspace(0, 1, soft)
        x[-soft:] *= np.linspace(1, 0, soft)
    gap = int(rng.uniform(-.02, .12) * RATE)
    out = np.zeros(max(0, len(a) + gap) + len(b), np.float32)
    out[:len(a)] += a * 10 ** (rng.uniform(-3, 4) / 20)
    out[len(out) - len(b):] += b
    return out / np.abs(out).max() * .5


def main(engine, found, out, copies):
    import sherpa_onnx
    ear = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=4, sample_rate=RATE, feature_dim=80, model_type="nemo_transducer")
    rng = np.random.default_rng(1222)
    heys, calls, others = [], [], collections.defaultdict(list)
    for path in sorted(glob.glob(f"{found}/*.npy")):
        x = np.load(path).astype(np.float32) / 32768
        who, high = os.path.basename(path)[:11], None
        for word, a, b in words(ear, x):
            long, piece = (b - a) / RATE, x[a:b].copy()
            if len(piece) < RATE // 10 or np.sqrt(np.mean(piece ** 2)) < .003:
                continue
            high = pitch(x, RATE) if high is None else high
            if HEY.match(word) and .12 < long < .6:
                heys.append((who, high, piece))
            elif WORD.match(word) and .3 < long < 1.1:
                calls.append((who, high, piece))
            elif len(word) > 4 and .3 < long < .9 and len(others[who]) < 4:
                others[who].append((who, high, piece))
    others = [o for of in others.values() for o in of]
    people = {who: k for k, who in enumerate(sorted({c[0] for c in calls}))}
    print("hey:", len(heys), "of", len({h[0] for h in heys}), "videos | autark:", len(calls), "of", len(people), "videos | other words:", len(others), flush=True)
    yes, near = Dry(out, "de-joined_1-yes"), Dry(out, "de-joined_1-near")

    def near_in_height(high):
        few = [heys[i] for i in rng.integers(0, len(heys), 12)]
        return min(few, key=lambda h: abs(np.log((h[1] or 150) / (high or 150))))

    for who, high, piece in calls:
        for _ in range(int(copies)):
            hey = near_in_height(high)
            x = join(rng, hey[2], piece.copy(), hey[1], high)
            yes.add(x, spoken(x)[1], 30000 + people[who])
            other = others[rng.integers(len(others))]
            hey = near_in_height(other[1])
            near.add(join(rng, hey[2], other[2].copy(), hey[1], other[1]), -1, 30000 + people[who])
    yes.close(), near.close()


if __name__ == "__main__":
    dict(find=find, join=main)[sys.argv[1]](*sys.argv[2:])
