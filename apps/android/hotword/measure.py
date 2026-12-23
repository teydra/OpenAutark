"""Counts how often the detector misses the words and how often it reacts to anything else, every net in the same way.
Owns: what stands around a call (room, television, music), the limits, the recognizer's reading of each take, the tables.
Never: training, or a sound of the final part before the net and its limits stand (split.py says which is which).

measure.py calls <voices of others.py> <sound folder> <part> <work> <most of each set> [<surroundings>]   work/clips/*.raw and work/clips.tsv
measure.py hours <archive> <out.raw> <hours>                                             talk as one long sound
measure.py limit <net.bin> <out.bin> <limit>                                             the same net at another limit
measure.py limits <work> <old net's lit> <its locked>     from work/scores/<net>/set-*.tsv: the new net's limits at as many wrong ones
measure.py read <recognizer folder> <work>                work/texts.tsv: wav TAB text, for every take with a voice in it
measure.py count <work> <out folder>                      table.md and results.json

Ear.java does the listening. work/hits/<net>@<limit>/ holds clips.tsv (mode clips) and set-<name>.tsv (mode stream).
"""
import collections, glob, hashlib, json, os, struct, sys, time, wave
import numpy as np

RATE = 16000
EARLY, LATE = .2, .5  # a hit from 0.2 s before to 0.5 s after the end of the words answers them
PAUSE = 4 * RATE  # the app's own cycle after a hit: its take ends 1.5 s later, then 2.5 s until it listens again
BEHIND = dict(tv10=("tv", 10), tv5=("tv", 5), music10=("music", 10), music5=("music", 5))
NAMES = dict(quiet="quiet, close", room="quiet, in a room", tv10="television 10 dB below", tv5="television 5 dB below",
             music10="music 10 dB below", music5="music 5 dB below")


def lines(path):
    return [l.split("\t") for l in open(path, encoding="utf-8").read().split("\n") if l] if os.path.exists(path) else []


def calls(voices, sounds, part, work, most, hows=",".join(NAMES)):
    from scipy.signal import fftconvolve
    from sounds import Place, loud
    from speak import clips
    os.makedirs(f"{work}/clips", exist_ok=True)
    rng, place = np.random.default_rng(20261223), Place(sounds, part)
    with open(f"{work}/clips.tsv", "w", encoding="utf-8") as to:
        for path in sorted(glob.glob(f"{voices}/*-yes.npy")):
            name = os.path.basename(path)[:-8]
            tells, told = clips(f"{voices}/{name}-tell") if os.path.exists(f"{voices}/{name}-tell.npy") else (None, np.zeros((0, 4), int))
            for kind in ("yes", "near"):
                if not os.path.exists(f"{voices}/{name}-{kind}.npy"):  # ways.py speaks calls only
                    continue
                sound, about = clips(f"{voices}/{name}-{kind}")
                read = dict((int(l[0]), l[1] if len(l) > 1 else "") for l in lines(f"{voices}/{name}-{kind}.txt"))
                for k in np.sort(rng.permutation(len(about))[:int(most)]):
                    a, n, end, who = (int(v) for v in about[k])
                    said, begin = n if end < 0 else end, int(rng.uniform(1.6, 2.6) * RATE)
                    clean = np.zeros(begin + n + int(4.2 * RATE), np.float32)
                    x = sound[a:a + n].astype(np.float32) / 32768
                    clean[begin:begin + n] = x / loud(x[:said])
                    mine = told[told[:, 3] == who]
                    if len(mine) and rng.random() < .5:  # half of them go on talking
                        b, m, _, _ = (int(v) for v in mine[rng.integers(len(mine))])
                        at = begin + n + int(rng.uniform(.1, .5) * RATE)
                        y = tells[b:b + m].astype(np.float32)[:len(clean) - at] / 32768
                        clean[at:at + len(y)] = y / loud(y)
                    for how in hows.split(",") if kind == "yes" else ("quiet", "room"):
                        y = clean if how == "quiet" else fftconvolve(clean, place.room(rng))[:len(clean)]
                        y = y / loud(y[begin:begin + said])
                        if how in BEHIND:
                            what, below = BEHIND[how]
                            back = place.some(rng, "music", len(y))
                            if what == "tv":
                                back = place.some(rng, "talk", len(y)) + .5 * back
                            back = fftconvolve(back, place.room(rng))[:len(y)]
                            y = y + back / loud(back) * 10 ** (-below / 20)
                        y = y * 10 ** (-32 / 20) + rng.standard_normal(len(y)) * 10 ** (-75 / 20)
                        clip = f"{name}-{kind}-{k:05d}-{how}"
                        np.clip(np.round(y * 32768), -32768, 32767).astype("<i2").tofile(f"{work}/clips/{clip}.raw")
                        to.write("\t".join(map(str, (clip, name, who, kind, how, begin + said, f"{name}-{kind}-{k}", read.get(int(k), "")))) + "\n")
            print(name, "in its rooms", flush=True)
        for path in sorted(glob.glob(f"{voices}/old/*.tsv")):  # the clips of the measurement before this one, as they were
            voice = os.path.basename(path)[:-4]
            name = ("de" if voice == "kerstin" else "en") + "-old." + voice
            for clip, end, _, who, _ in lines(path):
                os.replace(f"{voices}/old/{clip}.raw", f"{work}/clips/{clip}.raw")
                to.write("\t".join((clip, name, who, "yes", clip.rsplit("-", 1)[1], end, clip.rsplit("-", 1)[0], "")) + "\n")
            print(name, "as before", flush=True)


def hours(path, out, most):
    from sounds import listen, loud
    seconds, files = 0, 0
    with open(out, "wb") as to:
        for x in listen(path):
            if loud(x) < 1e-4:
                continue
            to.write(np.clip(np.round(x / loud(x) * .05 * 32768), -32768, 32767).astype("<i2").tobytes())
            seconds, files = seconds + len(x) / RATE, files + 1
            if seconds > float(most) * 3600:
                break
    print(os.path.basename(out), files, "recordings", round(seconds / 3600, 2), "h", flush=True)


def limit(net, out, value):
    b = bytearray(open(net, "rb").read())
    struct.pack_into("<f", b, 4, float(value))
    open(out, "wb").write(b)


def reactions(rows, at_least):
    """How often the app would have reacted: a hit, then nothing until it listens again."""
    n, free = 0, 0
    for at, score in rows:
        if score >= at_least and at >= free:
            n, free = n + 1, at + PAUSE
    return n


def limits(work, lit, locked):
    """work/limits.tsv: net, name of the limit, limit. A new net may react as often as the old one does, not more."""
    found, long = {}, {}
    for net in sorted(os.listdir(f"{work}/scores")):
        found[net], long[net] = [], 0
        for path in sorted(glob.glob(f"{work}/scores/{net}/set-*.tsv")):
            rows = lines(path)
            long[net] += sum(int(r[2]) for r in rows if r[1] == "length")
            found[net].append([(int(r[1]), float(r[2])) for r in rows if r[1] != "length"])
    assert long["old"] > 0 and len(set(long.values())) == 1, long
    much = long["old"] / RATE / 3600
    wrong = lambda net, value: sum(reactions(rows, value) for rows in found[net]) / much
    print(f"{much:.1f} hours to choose by")
    for net in found:
        print(net, "wrong ones an hour:", " ".join(f"{v:.2f}:{wrong(net, v):.2f}" for v in np.arange(.3, .99, .05)))
    with open(f"{work}/limits.tsv", "w") as to:
        for name, value in (("lit", float(lit)), ("locked", float(locked))):
            allowed = wrong("old", value)
            to.write(f"old\t{name}\t{value:.2f}\n")
            for net in found:
                if net != "old":
                    mine = next((v for v in np.arange(.2, .995, .01) if wrong(net, v) <= allowed), .99)
                    to.write(f"{net}\t{name}\t{mine:.2f}\n")
                    print(f"{name}: old {value:.2f} = {allowed:.2f}/h, {net} {mine:.2f} = {wrong(net, mine):.2f}/h", flush=True)


def read(engine, work):
    import sherpa_onnx
    ear = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=4, sample_rate=RATE, feature_dim=80, model_type="nemo_transducer")
    known, began, n = {}, time.time(), 0
    with open(f"{work}/texts.tsv", "w", encoding="utf-8") as to:
        for path in sorted(glob.glob(f"{work}/hits/*/*.tsv")):
            for row in lines(path):
                if "voice" not in row:
                    continue
                with wave.open(row[-1]) as w:
                    data = w.readframes(w.getnframes())
                key = hashlib.sha256(data).digest()
                if key not in known:
                    stream = ear.create_stream()
                    stream.accept_waveform(RATE, np.frombuffer(data, "<i2").astype(np.float32) / 32768)
                    ear.decode_stream(stream)
                    known[key] = " ".join(stream.result.text.split())
                    if len(known) % 500 == 0:
                        print(len(known), "takes read", round(time.time() - began), "s", flush=True)
                to.write(f"{row[-1]}\t{known[key]}\n")
                n += 1
    print("takes", n, "different ones", len(known), round(time.time() - began), "s", flush=True)


def an_hour(n, much):
    """n an hour, with the range a count like this allows (95%)."""
    from scipy.stats import chi2
    low = chi2.ppf(.025, 2 * n) / 2 if n else 0
    return f"{n / much:.2f} ({low / much:.2f}–{chi2.ppf(.975, 2 * n + 2) / 2 / much:.2f})"


def count(work, out):
    os.makedirs(out, exist_ok=True)
    about = {l[0]: l for l in lines(f"{work}/clips.tsv")}
    passed = {p: t == "true" for p, t in lines(f"{work}/judged.tsv")}  # by the app's own WakeWord.heard
    clear = {p for p, t in lines(f"{work}/clear.tsv") if t == "true"}  # the clip without any room, understood as the words
    nets = sorted(os.path.basename(p) for p in glob.glob(f"{work}/hits/*"))
    voices, near, talk = collections.defaultdict(dict), collections.defaultdict(dict), collections.defaultdict(dict)
    for net in nets:
        for clip, hits, begin, cut, wav in lines(f"{work}/hits/{net}/clips.tsv"):
            _, name, who, kind, how, end, key, _ = about[clip]
            first = int(hits.split(",")[0]) if hits else None
            kept = cut == "voice" and passed.get(wav, False)
            if kind == "near":
                n = near[name, how].setdefault(net, [0, 0, 0])
                n[0] += 1; n[1] += first is not None; n[2] += first is not None and kept
                continue
            early = 1 if "-real" in name else EARLY  # a real microphone hisses on after the word, so where that ends is a guess there
            heard = first is not None and -early * RATE <= first - int(end) <= LATE * RATE
            for which in ("all", "clear") if key in clear else ("all",):
                n = voices[which, name, how].setdefault(net, [0, 0, 0])
                n[0] += 1; n[1] += not heard; n[2] += not (heard and kept)
        for path in sorted(glob.glob(f"{work}/hits/{net}/set-*.tsv")):
            rows = lines(path)
            much = next(int(r[1]) for r in rows if r[0] == "length") / RATE / 3600
            app = [r for r in rows if r[0] == "app"]
            talk[os.path.basename(path)[4:-4]][net] = (much, len(app), sum(r[3] == "voice" and passed.get(r[4], False) for r in app))
    text = ["Missed of all calls: by the ear alone / after the text check.", "", "| Voices | Around them | Calls | " + " | ".join(nets) + " |", "|---" * (3 + len(nets)) + "|"]
    share = lambda n: f"{n[1]} = {100 * n[1] / n[0]:.1f}% / {n[2]} = {100 * n[2] / n[0]:.1f}%"
    for (which, name, how), by in sorted(voices.items(), key=lambda v: (v[0][0], v[0][1], list(NAMES).index(v[0][2]))):
        text.append(f"| {name}{'' if which == 'all' else ', clearly spoken'} | {NAMES[how]} | {next(iter(by.values()))[0]} | " + " | ".join(share(by[n]) for n in nets) + " |")
    text += ["", "Look-alikes taken for the words: by the ear alone / after the text check.", "", "| Voices | Around them | Said | " + " | ".join(nets) + " |", "|---" * (3 + len(nets)) + "|"]
    for (name, how), by in sorted(near.items()):
        text.append(f"| {name} | {NAMES[how]} | {next(iter(by.values()))[0]} | " + " | ".join(share(by[n]) for n in nets) + " |")
    text += ["", "Wrong reactions an hour (95% range): by the ear alone / after the text check.", "", "| Sound | Hours | " + " | ".join(nets) + " |", "|---" * (2 + len(nets)) + "|"]
    sums = collections.defaultdict(dict)
    for name, by in talk.items():
        for net, (much, ear, kept) in by.items():
            was = sums["all music" if "music" in name else "all talk"].get(net, (0, 0, 0))
            sums["all music" if "music" in name else "all talk"][net] = (was[0] + much, was[1] + ear, was[2] + kept)
    for name, by in [*sorted(talk.items()), *sorted(sums.items())]:
        text.append(f"| {name} | {next(iter(by.values()))[0]:.1f} | " + " | ".join(f"{an_hour(by[n][1], by[n][0])} / {an_hour(by[n][2], by[n][0])}" for n in nets) + " |")
    open(f"{out}/table.md", "w", encoding="utf-8").write("\n".join(text) + "\n")
    json.dump(dict(voices={"|".join(k): v for k, v in voices.items()}, near={"|".join(k): v for k, v in near.items()}, talk=talk), open(f"{out}/results.json", "w"), indent=1)
    print("\n".join(text))


if __name__ == "__main__":
    dict(calls=calls, hours=hours, limit=limit, limits=limits, read=read, count=count)[sys.argv[1]](*sys.argv[2:])
