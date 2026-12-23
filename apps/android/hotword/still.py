"""Still sounds without the words: the microphone's own hiss, a quiet room, breaths, coughs, handling the phone, one small sound in stillness.
Owns: which recordings may be used and for which part, and how loud a phone hears them. A phone's 16-bit level is about the loudness
in dB SPL less 112 (Android's definition for speech recognition: 90 dB SPL are -22 dBFS), so a quiet room is near -80 and a breath near -60.
Never: the rows themselves (front.py), rooms (sounds.py).

still.py list <part> <FSD50K.metadata.zip> <FSD50K.ground_truth.zip> <credits .tsv>   what to fetch, as a list for curl
still.py fsd <part> <credits .tsv> <folder of wav> <pools>
still.py coswara <part> <combined_data.csv> <date> <pools>                             a date's tar.gz comes on stdin
still.py coughvid <public_dataset_v3.zip> <pools>                                     for the training only: it does not name its people
still.py train <pools> <base> <kind> <number> <clips> <out>
still.py choose <pools> <base> <kind> <hours> <out>                                    the same sounds as one long recording, and its rows
still.py count <folder of scores> <folder of raw>
still.py try                                                                           made-up recordings through all of it
"""
import csv, glob, hashlib, io, json, os, re, subprocess, sys, tarfile, tempfile, zipfile
import numpy as np
from math import gcd
from scipy.signal import fftconvolve, resample_poly
from front import RATE, HOP
from sounds import CLIP, Out, loud

KINDS = {
    "breath": "Breathing Respiratory_sounds Sigh Gasp",
    "cough": "Cough Sneeze Burping_and_eructation Chewing_and_mastication",
    "handling": "Crumpling_and_crinkling Zipper_(clothing) Tap Thump_and_thud Knock Keys_jangling Computer_keyboard Typing Door Sliding_door Slam "
                "Drawer_open_or_close Cupboard_open_or_close Walk_and_footsteps Scissors Writing Squeak Tearing Packing_tape_and_duct_tape Camera",
    "event": "Drip Raindrop Tick Tick-tock Clock Crackle Crack Rattle Finger_snapping Wood Dishes_and_pots_and_pans Chink_and_clink Coin_(dropping) "
             "Whoosh_and_swoosh_and_swish Water_tap_and_faucet Gurgling Bird Cricket Car_passing_by",
    "steady": "Mechanical_fan Hiss Microwave_oven Boiling Wind Rain",
}
NOT = set("""Speech Conversation Chatter Crowd Male_speech_and_man_speaking Female_speech_and_woman_speaking Child_speech_and_kid_speaking Whispering
Speech_synthesizer Singing Male_singing Female_singing Music Musical_instrument Shout Yell Screaming Laughter Giggle Chuckle_and_chortle Cheering
Crying_and_sobbing Ringtone Alarm Siren""".split())
STILL = re.compile(r"room.?tone|noise.?floor|quiet.?room|silen(ce|t)", re.I)


def rng_of(*words):
    return np.random.default_rng(int.from_bytes(hashlib.sha256(" ".join(map(str, words)).encode()).digest()[:8], "big"))


# ---- recordings

class Pool:
    """<name>.pcm: recordings one behind the other, as loud as 16 bits hold; <name>.npy: where each begins and its length; <name>.txt: which it is."""

    def __init__(self, folder, name):
        os.makedirs(folder, exist_ok=True)
        self.path, self.file, self.at, self.about, self.who = f"{folder}/{name}", open(f"{folder}/{name}.pcm", "wb"), 0, [], []

    def add(self, x, who):
        top = float(np.abs(x).max()) if len(x) else 0
        if len(x) < RATE * .15 or top < 3e-4 or loud(x) < 3e-5:
            return
        self.file.write(np.round(x / top * 30000).astype("<i2").tobytes())
        self.about.append((self.at, len(x)))
        self.who.append(who)
        self.at += len(x)

    def close(self):
        self.file.close()
        np.save(self.path + ".npy", np.array(self.about, np.int64).reshape(-1, 2))
        open(self.path + ".txt", "w", encoding="utf-8").write("".join(w + "\n" for w in self.who))
        print("pool", os.path.basename(self.path), len(self.about), "recordings", round(self.at / RATE / 3600, 2), "h", flush=True)


def read(data, most=20):
    import soundfile
    x, rate = soundfile.read(data, dtype="float32", always_2d=True)
    x = x[:most * rate].mean(1)
    k = gcd(rate, RATE)
    return x if rate == RATE else resample_poly(x, RATE // k, rate // k).astype(np.float32)


def quietest(x, seconds):
    """The stillest stretch of a recording: between two breaths, the room."""
    n = int(seconds * RATE)
    if len(x) < 2 * n:
        return x[:0]
    power = np.concatenate([[0], np.cumsum(np.square(x, dtype=np.float64))])
    at = np.arange(0, len(x) - n, HOP)
    return x[(a := int(at[np.argmin(power[at + n] - power[at])])):a + n]


def fits(address):
    return "publicdomain/zero" in address or "/licenses/by/" in address


def choose_from(part, meta, truth, credits):
    info, found = {}, []
    with zipfile.ZipFile(meta) as z:
        for n in z.namelist():
            if n.endswith("_clips_info_FSD50K.json"):
                info.update(json.loads(z.read(n)))
    with zipfile.ZipFile(truth) as z:
        for half in ("dev", "eval"):
            for row in csv.DictReader(io.StringIO(z.read(f"FSD50K.ground_truth/{half}.csv").decode())):
                one, labels = info[row["fname"]], row["labels"].split(",")
                if not re.fullmatch(r"\d+", row["fname"]) or not fits(one["license"]) or NOT & set(labels):
                    continue
                if (hashlib.sha256(one["uploader"].encode()).digest()[0] % 4 == 0) != (part == "choose"):  # a person is in one part only
                    continue
                kind = next((k for k, v in KINDS.items() if set(v.split()) & set(labels)), None)
                if STILL.search(one["title"] + " " + " ".join(one["tags"])) and kind in (None, "steady"):
                    kind = "room"
                if kind:
                    found.append((kind, half, row["fname"], one["uploader"], one["license"], " ".join(one["title"].split())))
    rng, many, kept, count = rng_of("fsd", part), {}, [], {}
    for i in rng.permutation(len(found)):
        kind, uploader = found[i][0], found[i][3]
        many[kind, uploader] = many.get((kind, uploader), 0) + 1
        count.setdefault(kind, 0)
        if many[kind, uploader] <= 8 and count[kind] < (700 if part == "train" else 400):
            count[kind] += 1
            kept.append(found[i])
    with open(credits, "w", encoding="utf-8", newline="") as f:
        csv.writer(f, delimiter="\t").writerows(kept)
    print("fsd", part, count, file=sys.stderr, flush=True)
    for _, half, name, *_ in kept:
        print(f'url = "https://huggingface.co/datasets/Fhrozen/FSD50k/resolve/ccf1acaff12f3f4a4c10052dddafbb6d22152c9b/clips/{half}/{name}.wav"\noutput = "{name}.wav"')


def fsd(part, credits, folder, pools):
    into, lost = {}, 0
    for kind, half, name, *_ in csv.reader(open(credits, encoding="utf-8", newline=""), delimiter="\t"):
        try:
            x = read(f"{folder}/{name}.wav")
        except Exception:  # not fetched, or no sound in it
            lost += 1
            continue
        into.setdefault(kind, Pool(pools, f"{kind}-fsd")).add(x, "fsd50k:" + name)
    for p in into.values():
        p.close()
    print("fsd not there", lost, flush=True)
    if lost > 300:
        raise SystemExit("too many are missing")


def coswara(part, people, date, pools):
    back = {r["id"] for r in csv.DictReader(open(people, encoding="utf-8")) if r["rU"] == "y"}
    into = {k: Pool(pools, f"{k}-coswara-{date}") for k in ("breath", "cough", "room")}
    seen, left = set(), 0
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|gz") as tar:
        for item in tar:
            m = re.search(r"([^/]+)/(breathing|cough)-(\w+)\.wav$", item.name)
            if not m or not item.isfile():
                continue
            if part == "choose" and m[1] in back:  # may be in the training under another number
                left += 1
                continue
            try:
                x = read(io.BytesIO(tar.extractfile(item).read()))
            except Exception:
                left += 1
                continue
            who = f"coswara:{date}/{m[1]}/{m[2]}-{m[3]}"
            seen.add(m[1])
            into["breath" if m[2] == "breathing" else "cough"].add(x, who)
            into["room"].add(quietest(x, .8), who)
    for p in into.values():
        p.close()
    print("coswara", date, "people", len(seen), "recordings left out", left, flush=True)


def coughvid(path, pools):
    rng, z = rng_of("coughvid"), zipfile.ZipFile(path)
    names = {os.path.basename(n).split(".")[0]: n for n in z.namelist() if n.endswith((".webm", ".ogg", ".wav"))}
    table = next(n for n in z.namelist() if n.endswith("metadata_compiled.csv"))
    rows = [r for r in csv.DictReader(io.StringIO(z.read(table).decode("utf-8"))) if r["uuid"] in names and r["cough_detected"]]
    for kind, fit, most in (("room", lambda p: p < .05, 4000), ("cough", lambda p: p > .9, 3000)):
        some = [r["uuid"] for r in rows if fit(float(r["cough_detected"]))]
        print("coughvid", kind, len(some), flush=True)
        pool = Pool(pools, f"{kind}-coughvid")
        for i in rng.permutation(len(some))[:most]:
            with tempfile.NamedTemporaryFile(suffix=".in") as f:
                f.write(z.read(names[some[i]]))
                f.flush()
                raw = subprocess.run(["ffmpeg", "-v", "quiet", "-nostdin", "-i", f.name, "-t", "12", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"], stdout=subprocess.PIPE).stdout
            pool.add(np.frombuffer(raw[:len(raw) // 2 * 2], "<i2").astype(np.float32) / 32768, "coughvid:" + some[i])
        pool.close()


# ---- what the phone hears

def db(x):
    return 10 ** (x / 20)


def shaped(rng, size, low=-.5, high=1.2):
    """Hiss of any colour, sometimes with a hump."""
    f = np.maximum(np.fft.rfftfreq(size, 1 / RATE), 20)
    curve = f ** -rng.uniform(low, high)
    if rng.random() < .4:
        curve = curve * (rng.uniform(0, .3) + np.exp(-.5 * (np.log2(f / np.exp(rng.uniform(np.log(200), np.log(7000)))) / rng.uniform(.15, 1.5)) ** 2))
    if rng.random() < .3:
        curve = curve * (f < rng.uniform(2500, 7500))
    x = np.fft.irfft(np.fft.rfft(rng.standard_normal(size)) * curve, size)
    return x / loud(x)


def hum(rng, size, base=None):
    t, base = np.arange(size) / RATE, base or rng.choice([50, 60]) * rng.uniform(.998, 1.002)
    x = sum(rng.uniform(0, 1) / k ** rng.uniform(.3, 1.5) * np.sin(2 * np.pi * (base * k * t + rng.random())) for k in range(1, int(rng.integers(3, 24))) if base * k < 7900)
    return x / loud(x)


def fan(rng, size):
    t = np.arange(size) / RATE
    x = shaped(rng, size, .2, 1.2) * (1 + rng.uniform(0, .6) * np.sin(2 * np.pi * rng.uniform(.5, 40) * t)) + hum(rng, size, rng.uniform(60, 400)) * rng.uniform(0, .7)
    return x / loud(x)


def swell(rng, size):
    """How a still sound comes and goes: mostly not at all, or slowly, or at once, as when a fan starts or a phone opens its microphone."""
    kind, t = rng.choice(["even", "slow", "step", "gate"], p=[.4, .25, .25, .1]), np.arange(size)
    if kind == "even":
        return np.ones(size)
    if kind == "slow":
        points = max(3, int(size / RATE * rng.uniform(.4, 1.5)))
        return db(np.interp(t, np.linspace(0, size, points), rng.uniform(-22, 0, points)))
    level, at = np.zeros(size), 0
    for _ in range(int(rng.integers(1, 2 + size // (4 * RATE)))):
        at = int(rng.integers(0, size))
        n = int(np.exp(rng.uniform(np.log(16), np.log(RATE * .6))))
        level += np.interp(t, [at, at + n], [0, 1]) * (rng.uniform(4, 30) * rng.choice([-1, 1]) if kind == "step" else -60 if level[-1] > -30 else 60)
    return db(level - level.max())


class Sounds:
    def __init__(self, pools, base, part):
        self.rooms, self.pools = np.load(f"{base}/rooms-{part}.npy", mmap_mode="r"), {}
        for path in sorted(glob.glob(f"{pools}/*.npy")):
            about = np.load(path)
            if len(about):
                name = os.path.basename(path)[:-4]
                self.pools.setdefault(name.split("-")[0], []).append((np.memmap(path[:-4] + ".pcm", "<i2", mode="r"), about, open(path[:-4] + ".txt", encoding="utf-8").read().split("\n")))
        self.noise = np.memmap(f"{base}/noise-{part}.pcm", "<i2", mode="r")

    def some(self, rng, kind):
        """One recording. A source counts by the root of how much it has, so that the many small sounds of Freesound are not lost beside the breaths of Coswara."""
        if kind == "event" and rng.random() < .35:
            n = RATE * 6
            at = int(rng.integers(0, len(self.noise) - n))
            return self.noise[at:at + n].astype(np.float32) / 32768, f"musan-noise@{at}"
        these = self.pools[kind]
        odds = np.array([len(p[1]) ** .5 for p in these])
        sound, about, who = these[rng.choice(len(these), p=odds / odds.sum())]
        i = int(rng.integers(len(about)))
        a, n = about[i]
        return sound[a:a + n].astype(np.float32) / 32768, who[i]

    def bed(self, rng, kind, size):
        """A steady recording, as long as wanted: there and back again, so that no seam clicks."""
        x, who = self.some(rng, kind)
        begin = int(rng.integers(0, max(1, len(x) - size)))
        x = x[begin:begin + size]
        x = np.tile(np.concatenate([x, x[::-1]]), size // (2 * len(x)) + 1)[:size]
        return x / loud(x), who


def loudest(x):
    """The loudness of its loudest fifth of a second, and where that is."""
    n = RATE // 5
    if len(x) <= n:
        return loud(x), len(x) // 2
    power = np.concatenate([[0], np.cumsum(np.square(x, dtype=np.float64))])
    at = np.arange(0, len(x) - n, HOP // 2)
    each = power[at + n] - power[at]
    k = int(np.argmax(each))
    return float(np.sqrt(max(each[k], 0) / n) + 1e-9), int(at[k]) + n // 2


def curved(rng, x):
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    curve = np.interp(np.log(f + 30), np.linspace(np.log(30), np.log(8030), 7), rng.uniform(-8, 8, 7))
    return np.fft.irfft(np.fft.rfft(x) * db(curve + np.where(f < rng.uniform(40, 200), -20, 0)), len(x))


def happening(rng, sounds, kind, size):
    """A breath, a cough, a rustle: from a short piece of it to all that fits, with soft edges."""
    if kind == "event" and rng.random() < .12:  # a click that nobody recorded
        n = int(rng.integers(30, 2500))
        return np.pad(shaped(rng, 2500)[:n] * np.exp(-np.arange(n) / (n / 5)), (8, 0)), "made"
    x, who = sounds.some(rng, kind)
    n = min(len(x), size, int(np.exp(rng.uniform(np.log(.25), np.log(4))) * RATE))
    peak = loudest(x)[1] if rng.random() < .5 else int(rng.integers(0, len(x)))
    begin = int(np.clip(peak - rng.uniform(.1, .9) * n, 0, len(x) - n))
    x = x[begin:begin + n].copy()
    k = min(n // 3, int(rng.uniform(.004, .06) * RATE))
    x[:k] *= np.linspace(0, 1, k)
    x[-k:] *= np.linspace(1, 0, k)
    return x, who


def scene(rng, sounds, kind, size, mic=None):
    """What the microphone gives for a while, and what is in it. mic: its own noise in dBFS."""
    mic = rng.uniform(-97, -68) if mic is None else mic
    own = rng.standard_normal(size) if rng.random() < .5 else shaped(rng, size, -.3, .6)
    out, about = own * db(mic), [f"mic {mic:.0f}"]
    if kind in ("breath", "cough", "handling") and rng.random() < .25:  # as it was recorded, with the room it had
        x, who = sounds.bed(rng, kind, size)
        level = max(mic + rng.uniform(0, 12), rng.uniform(-78, -22))
        out = out + x / loudest(x)[0] * db(level)
        about.append(f"whole {level:.0f} {who}")
    else:
        floor, what = mic, None
        if kind == "hiss":
            what, floor = rng.choice(["hiss", "hum", "fan", "steady"], p=[.5, .12, .18, .2]), max(mic - 6, rng.uniform(-90, -42))
        elif kind == "room":
            what, floor = "room", max(mic - 3, rng.uniform(-90, -46))
        elif rng.random() < .7:
            what, floor = rng.choice(["hiss", "hum", "fan", "steady", "room"], p=[.35, .1, .1, .1, .35]), rng.uniform(-92, -58)
        if what:
            if what in ("steady", "room"):
                x, who = sounds.bed(rng, what, size)
            else:
                x, who = dict(hiss=shaped, hum=hum, fan=fan)[what](rng, size), "made"
            out = out + x * swell(rng, size) * db(floor)
            about.append(f"{what} {floor:.0f} {who}")
        if kind not in ("hiss", "room"):
            for _ in range(1 + int(rng.integers(0, 1 + round(size / RATE / 6))) if size > CLIP else rng.choice([1, 2], p=[.75, .25])):
                x, who = happening(rng, sounds, kind, size)
                if rng.random() < .5:  # across the room
                    x = fftconvolve(x, sounds.rooms[rng.integers(len(sounds.rooms))].astype(np.float32))[:size]
                if rng.random() < .6:
                    x = curved(rng, x)
                level = max(rng.uniform(-80, -24), max(mic, floor) + rng.uniform(-2, 12))
                x = x / loudest(x)[0] * db(level)
                at = int(rng.integers(-len(x) // 4, size - len(x) // 3))
                a, b = max(0, at), min(size, at + len(x))
                out[a:b] += x[a - at:b - at]
                about.append(f"{kind} {level:.0f} {who} at {a / RATE:.1f}")
    top = np.abs(out).max()
    if top > .98:  # a phone turns itself down rather than clip a cough
        out = out * .98 / top
    return np.round(out * 32768).astype(np.int16), "; ".join(about)


def levels(name, x):
    """The check by numbers: how loud the 20 ms are, what clips, whether a microphone is ever dead."""
    x = x[:len(x) // HOP * HOP].reshape(-1, HOP).astype(np.float64)
    each = 20 * np.log10(np.sqrt(np.square(x).mean(1)) / 32768 + 1e-9)
    print(f"levels {name}: 20 ms at 1/10/50/90/99 %:", *np.round(np.percentile(each, [1, 10, 50, 90, 99])).astype(int), "dBFS; full scale",
          int((np.abs(x) >= 32767).sum()), "samples; dead silent", f"{100 * (np.abs(x).max(1) == 0).mean():.2f}% of them", flush=True)


def train(pools, base, kind, number, clips, out):
    rng, sounds, rows, some = rng_of("train", kind, number), Sounds(pools, base, "train"), Out(out, f"train-still-{kind}{number}"), []
    for i in range(int(clips)):
        x, about = scene(rng, sounds, kind, CLIP)
        rows.add(x.astype(np.float32) / 32768, -1, 0)
        if i < 300:
            some.append(x)
    rows.close()
    levels(f"train {kind}{number} ({clips} clips)", np.concatenate(some))


def choose(pools, base, kind, hours, out):
    rng, sounds, size, all_of, mic = rng_of("choose", kind), Sounds(pools, base, "choose"), RATE * 20, [], None
    os.makedirs(out + "/raw", exist_ok=True)
    with open(f"{out}/raw/{kind}.tsv", "w", encoding="utf-8") as f:
        for i in range(int(float(hours) * 180)):
            if i % 15 == 0:  # a phone for five minutes
                mic = rng.uniform(-97, -70)
            x, about = scene(rng, sounds, kind, size, mic)
            f.write(f"{i * 20}\t{about}\n")
            all_of.append(x)
    x = np.concatenate(all_of)
    x.astype("<i2").tofile(f"{out}/raw/{kind}.raw")
    rows = Out(out + "/choose", f"still-{kind}")
    for at in range(0, len(x) - CLIP, CLIP):
        rows.add(x[at:at + CLIP].astype(np.float32) / 32768, -1, 0)
    rows.close()
    levels(f"choose {kind} ({hours} h)", x)


def count(scores, raw):
    """Wrong hits an hour, as the app would have them: after a hit it hears nothing for 4 seconds."""
    for net in sorted(os.listdir(scores)):
        total, long = {}, 0
        for path in sorted(glob.glob(f"{scores}/{net}/*.tsv")):
            kind, found, seconds = os.path.basename(path)[:-4], [], 0
            for line in open(path):
                _, a, b = line.split("\t")
                if a == "length":
                    seconds = int(b) / RATE
                else:
                    found.append((int(a) / RATE, float(b)))
            scenes = [s.rstrip("\n").split("\t")[1] for s in open(f"{raw}/{kind}.tsv", encoding="utf-8")]
            long += seconds
            say = f"{net} {kind} {seconds / 3600:.1f} h:"
            for limit in (.3, .56, .66, .8):
                hits, last = [], -9
                for at, score in found:
                    if score >= limit and at - last > 4:
                        hits.append(at)
                        last = at
                total[limit] = total.get(limit, 0) + len(hits)
                say += f"  {limit}: {len(hits)} = {len(hits) / seconds * 3600:.2f}/h"
                if limit == .56:
                    for at in hits:
                        print("hit", net, kind, f"{at:.1f}", f"{max(s for t, s in found if at <= t < at + 4):.2f}", scenes[min(len(scenes) - 1, int(at // 20))], sep="\t")
            print(say, flush=True)
        print(f"{net} ALL {long / 3600:.1f} h:", *(f"  {k}: {v} = {v / long * 3600:.2f}/h" for k, v in total.items()), flush=True)


def attempt():
    with tempfile.TemporaryDirectory() as d:
        rng = np.random.default_rng(1)
        for part in ("train", "choose"):
            np.save(f"{d}/rooms-{part}.npy", (rng.standard_normal((3, RATE)) * np.exp(-np.arange(RATE) / 2000)).astype(np.float16))
            (rng.standard_normal(RATE * 30) * 3000).astype("<i2").tofile(f"{d}/noise-{part}.pcm")
        for kind in list(KINDS) + ["room"]:
            for source in "ab":
                pool = Pool(d + "/pools", f"{kind}-{source}")
                for n in (3000, 13000, 90000, 320000):
                    pool.add(rng.standard_normal(n) * np.linspace(0, .1, n), f"{source}{n}")
                pool.close()
        for kind in ("hiss", "room", "breath", "cough", "handling", "event"):
            train(d + "/pools", d, kind, 1, 60, d + "/train")
            choose(d + "/pools", d, kind, .1, d + "/out")
            a, n = np.load(f"{d}/train/train-still-{kind}1.npy"), os.path.getsize(f"{d}/train/train-still-{kind}1.u8")
            assert len(a) == 60 and n == 60 * 6400 and (a == [-1, 0]).all(), (kind, len(a), n)
            os.makedirs(d + "/scores/net", exist_ok=True)
            open(f"{d}/scores/net/{kind}.tsv", "w").write(f"{kind}\t16000\t.6\n{kind}\t17024\t.7\n{kind}\t160000\t.57\n{kind}\tlength\t{os.path.getsize(f'{d}/out/raw/{kind}.raw') // 2}\n")
        count(d + "/scores", d + "/out/raw")


if __name__ == "__main__":
    dict(list=choose_from, fsd=fsd, coswara=coswara, coughvid=coughvid, train=train, choose=choose, count=count)[sys.argv[1]](*sys.argv[2:]) if sys.argv[1] != "try" else attempt()
