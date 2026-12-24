"""Makes the sound every net is measured on, chooses the limits and reads the takes; every net in the same way.
Owns: what stands around a call (room, television, music), the limits, the recognizer's reading of each take.
Never: training, the counting (tally.py), or a sound of the final part before the net and its limits stand (split.py says which is which).

measure.py calls <voices of others.py> <sound folder> <part> <work> <most of each set> <k/n> [<surroundings>]   work/clips/*.raw and work/about/<voices>.tsv
measure.py sentence <Piper voice> <name> <count> <out folder> <text>                      one sentence as a voice set of its own
measure.py hours <archive> <out.raw> <hours>                                             talk as one long sound
measure.py limit <net.bin> <out.bin> <limit>                                             the same net at another limit
measure.py limits <work> <old net's lit> <its locked>     from work/scores/<net>/set-*.tsv: the new net's limits at as many wrong ones
measure.py read <recognizer folder> <folder of wavs> <out.tsv> <k/n>                     name TAB text, for every n-th of them

A call sounds the same in every job: what stands around it hangs on its name, not on what was made before it. So a measurement
can be cut into pieces (k/n: every n-th call, archives apart) and tally.py puts them together. Ear.java does the listening.
"""
import glob, hashlib, os, struct, sys, time, wave
import numpy as np
from tally import BEHIND, NAMES, RATE, lines

PAUSE = 4 * RATE  # the app's own cycle after a hit: its take ends 1.5 s later, then 2.5 s until it listens again


def chance(name):
    return np.random.default_rng(int.from_bytes(hashlib.sha256(name.encode()).digest()[:8], "big"))


def mine(k, piece):
    which, of = (int(v) for v in piece.split("/"))
    return k % of == which - 1


def calls(voices, sounds, part, work, most, piece="1/1", hows=",".join(NAMES)):
    from scipy.signal import fftconvolve
    from sounds import Place, loud
    from speak import clips
    from still import shaped
    os.makedirs(f"{work}/clips", exist_ok=True)
    os.makedirs(f"{work}/about", exist_ok=True)
    place = Place(sounds, part)
    with open(f"{work}/about/{os.path.basename(voices)}.tsv", "w", encoding="utf-8") as to:
        def write(clip, data, *rest):
            assert not os.path.exists(f"{work}/clips/{clip}.raw"), f"two sets make {clip}"
            open(f"{work}/clips/{clip}.raw", "wb").write(data)
            to.write("\t".join(map(str, (clip, *rest, hashlib.sha256(data).hexdigest()[:12]))) + "\n")

        for path in sorted(glob.glob(f"{voices}/*-yes.npy") + glob.glob(f"{voices}/*-near.npy")):
            name, _, kind = os.path.basename(path)[:-4].rpartition("-")
            tells, told = clips(f"{voices}/{name}-tell") if os.path.exists(f"{voices}/{name}-tell.npy") else (None, np.zeros((0, 4), np.int64))
            sound, about = clips(path[:-4])
            read = dict((int(l[0]), l[1] if len(l) > 1 else "") for l in lines(path[:-4] + ".txt"))
            for i, k in enumerate(np.sort(chance(f"{name}-{kind}").permutation(len(about))[:int(most)])):
                if not mine(i, piece):
                    continue
                key = f"{name}-{kind}-{k}"
                rng, (a, n, end, who) = chance(key), (int(v) for v in about[k])
                said, begin = n if end < 0 else end, int(rng.uniform(1.6, 2.6) * RATE)
                clean = np.zeros(begin + n + int(4.2 * RATE), np.float32)
                x = sound[a:a + n].astype(np.float32) / 32768
                clean[begin:begin + n] = x / loud(x[:said])
                own = told[told[:, 3] == who]
                if len(own) and rng.random() < .5:  # half of them go on talking
                    b, m, _, _ = (int(v) for v in own[rng.integers(len(own))])
                    at = begin + n + int(rng.uniform(.1, .5) * RATE)
                    y = tells[b:b + m].astype(np.float32)[:len(clean) - at] / 32768
                    clean[at:at + len(y)] = y / loud(y)
                for how in hows.split(",") if kind == "yes" else ("quiet", "room"):
                    y = clean if how == "quiet" else fftconvolve(clean, place.room(rng))[:len(clean)]
                    y = y / loud(y[begin:begin + said])
                    if how in BEHIND:
                        what, below = BEHIND[how]
                        back = shaped(rng, len(y), .2, 1.2) if what == "noise" else place.some(rng, "music", len(y))
                        if what == "tv":
                            back = place.some(rng, "talk", len(y)) + .5 * back
                        back = fftconvolve(back, place.room(rng))[:len(y)]
                        y = y + back / loud(back) * 10 ** (-below / 20)
                    y = y * 10 ** (-32 / 20) + rng.standard_normal(len(y)) * 10 ** (-75 / 20)
                    write(f"{name}-{kind}-{k:05d}-{how}", np.clip(np.round(y * 32768), -32768, 32767).astype("<i2").tobytes(),
                          name, who, kind, how, begin + said, key, read.get(int(k), ""))
            print(name, kind, "in its rooms", flush=True)
        for path in sorted(glob.glob(f"{voices}/old/*.tsv")):  # the clips of the measurement before this one, as they were
            voice = os.path.basename(path)[:-4]
            name = ("de" if voice == "kerstin" else "en") + "-old." + voice
            for i, (clip, end, _, who, _) in enumerate(lines(path)):
                if mine(i, piece):
                    write(clip, open(f"{voices}/old/{clip}.raw", "rb").read(), name, who, "yes", clip.rsplit("-", 1)[1], end, clip.rsplit("-", 1)[0], "")
            print(name, "as before", flush=True)


def sentence(voice, name, count, out, text):
    """One whole sentence in a Piper voice, slow and fast, as look-alikes of a voice set: is it taken for the words? speak.Dry would
    cut it short. The voice's own noise has no seed, so it is spoken once (stage ground) and every piece hears the same sound."""
    from speak import engine, resample_poly
    rng, (piper, how) = chance(name), engine(voice, include_alignments=True)
    ids = piper.phonemes_to_ids([p for line in piper.phonemize(text) for p in line])
    os.makedirs(out, exist_ok=True)
    about, at = [], 0
    with open(f"{out}/{name}-near.pcm", "wb") as to:
        for _ in range(int(count)):
            sound, _ = piper.phoneme_ids_to_audio(ids, how(length_scale=float(rng.uniform(.72, 1.35)), noise_scale=float(rng.uniform(.3, .85)),
                                                           noise_w_scale=float(rng.uniform(.2, .95))), include_alignments=True)
            sound = resample_poly(sound, RATE // 50, piper.config.sample_rate // 50)
            to.write(np.round(sound / np.abs(sound).max() * 30000).astype("<i2").tobytes())
            about.append((at, len(sound), -1, 0))
            at += len(sound)
    np.save(f"{out}/{name}-near.npy", np.array(about, np.int64))
    with open(f"{out}/{name}-near.txt", "w", encoding="utf-8") as to:
        to.write("".join(f"{i}\t{text}\n" for i in range(len(about))))
    print(name, len(about), "times", round(at / RATE), "s", flush=True)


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


def read(engine, wavs, out, piece="1/1"):
    import sherpa_onnx
    ear = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=1, sample_rate=RATE, feature_dim=80, model_type="nemo_transducer")
    began, n = time.time(), 0
    with open(out, "w", encoding="utf-8") as to:
        for k, name in enumerate(sorted(os.listdir(wavs))):
            if not mine(k, piece):
                continue
            with wave.open(f"{wavs}/{name}") as w:
                data = w.readframes(w.getnframes())
            stream = ear.create_stream()
            stream.accept_waveform(RATE, np.frombuffer(data, "<i2").astype(np.float32) / 32768)
            ear.decode_stream(stream)
            to.write(f"{name[:-4]}\t{' '.join(stream.result.text.split())}\n")
            n += 1
    print("read", n, "pieces in", round(time.time() - began), "s", flush=True)


if __name__ == "__main__":
    dict(calls=calls, sentence=sentence, hours=hours, limit=limit, limits=limits, read=read)[sys.argv[1]](*sys.argv[2:])
