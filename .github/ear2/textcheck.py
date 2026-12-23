"""Owns: the text check after the net, measured on kept sound: every hit's surroundings (keep), what the recognizer writes for
many cuts of them (read). Throwaway, ci/hey-autark-ear2-*. Never: the rule itself - that is the app's own Java (WakeWord, WakeCheck).

textcheck.py keep <root> <out>    <root>/<group>/{clips.tsv,clips/*.raw,hits/<limit>/{clips.tsv,set-*.tsv}} and <root>/hours/*.raw
                                  -> index.jsonl and sound.flac: -3.0 s to +4.5 s around each different hit
textcheck.py read <engine> <takes> <out> <shard>/<of> <groups> <most wrong ones, 0 all> <cut,...>
    a cut: app (what the app sends today) | <from>:<to> in ms from the hit | p<from>:<to> behind a clean call | t<from>:<to> twice;
    x<score> behind it: read with the words as hotwords of that strength
"""
import glob, hashlib, json, multiprocessing, os, re, sys, time, wave
import numpy as np

RATE, BEFORE, AFTER = 16000, 48000, 72000
HUSH = np.zeros(RATE // 4, np.int16)
WORDS = ("Hey Autark", "Hey, Autark", "hey Autark", "He Autark")


def lines(path):
    return [l.split("\t") for l in open(path, encoding="utf-8").read().split("\n") if l] if os.path.exists(path) else []


def piece(path, at, n):
    size = os.path.getsize(path) // 2
    out, a, b = np.zeros(n, "<i2"), max(0, at), min(size, at + n)
    if b > a:
        out[a - at:b - at] = np.fromfile(path, "<i2", b - a, offset=2 * a)
    return out


def keep(root, out):
    import soundfile
    takes = {}
    for path in sorted(glob.glob(f"{root}/*/hits/*/*.tsv")):
        group, limit, what = path.split("/")[-4], path.split("/")[-2], os.path.basename(path)[:-4]
        about = {l[0]: l for l in lines(f"{root}/{group}/clips.tsv")}
        for r in lines(path):
            if what == "clips":
                if not r[1]:
                    continue
                source, hit, begin, voice, wav, more = f"{root}/{group}/clips/{r[0]}.raw", int(r[1].split(",")[0]), int(r[2]), r[3], r[4], r[0]
            elif r[0] == "app":
                source, hit, begin, voice, wav, more = f"{root}/hours/{what[4:]}.raw", int(r[1]), int(r[2]), r[3], r[4], what
            else:
                continue
            one = takes.setdefault((group, more, hit, begin), dict(group=group, of=more, hit=hit, begin=begin - hit, limits=[], source=source, voice=voice, wav=wav))
            one["limits"].append(limit)
            if what == "clips":
                _, name, who, kind, how, end, key, clean = about[r[0]]
                one.update(name=name, who=who, kind=kind, how=how, end=int(end) - hit, key=key, clean=clean)
            else:
                one["kind"] = "talk"
    os.makedirs(out, exist_ok=True)
    with open(f"{out}/index.jsonl", "w", encoding="utf-8") as to, \
            soundfile.SoundFile(f"{out}/sound.flac", "w", RATE, 1, "PCM_16") as sound:
        for n, (_, one) in enumerate(sorted(takes.items())):
            x = piece(one.pop("source"), one["hit"] - BEFORE, BEFORE + AFTER)
            wav, one["app"] = one.pop("wav"), None
            if one.pop("voice") == "voice":  # where in the take the app's own cut begins and ends
                with wave.open(wav) as w:
                    cut = np.frombuffer(w.readframes(w.getnframes()), "<i2")
                whole = np.concatenate([x[BEFORE + one["begin"]:], np.zeros(RATE * 5, "<i2")])
                for at in np.flatnonzero(whole[:4 * RATE] == cut[0]):
                    if np.array_equal(whole[at:at + len(cut)], cut):
                        one["app"] = [one["begin"] + int(at), one["begin"] + int(at) + len(cut)]
                        break
                else:
                    one["app"] = [one["begin"], one["begin"] + 4 * RATE]
                    print("cut not found", one, flush=True)
            sound.write(x)
            to.write(json.dumps(dict(n=n, **one), ensure_ascii=False) + "\n")
    print("kept", len(takes), "takes", flush=True)


def spec(cut):
    m = re.fullmatch(r"(app|([pt]?)(-?\d+):(-?\d+))(?:x(\d+))?", cut)
    if not m:
        raise SystemExit(f"no cut {cut}")
    return m


def piece_of(cut, one, x, call):
    """The samples of this cut; None: the app sends nothing."""
    m = spec(cut)
    if m[1] == "app":
        return x[BEFORE + one["app"][0]:BEFORE + one["app"][1]] if one["app"] else None
    a, b = max(int(m[3]) * 16, one["begin"]), int(m[4]) * 16
    y = np.concatenate([x[BEFORE + a:BEFORE + b], HUSH])
    return np.concatenate([call, HUSH, y]) if m[2] == "p" else np.concatenate([y, y]) if m[2] == "t" else y


def ear(engine, beam):
    import sherpa_onnx
    more = dict(decoding_method="modified_beam_search", modeling_unit="bpe", bpe_vocab=f"{engine}/bpe.vocab") if beam else {}
    return sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=1, sample_rate=RATE, feature_dim=80, model_type="nemo_transducer", **more)


def start(engine, takes, cuts):
    global EARS, SOUND, CUTS, CALL
    EARS = {}
    if any(not spec(c)[5] for c in cuts):
        EARS[False] = ear(engine, False)
    if any(spec(c)[5] for c in cuts):
        EARS[True] = ear(engine, True)
    SOUND, CUTS = np.load(f"{takes}/sound.npy", mmap_mode="r"), cuts
    with wave.open(os.environ["CALL"]) as w:
        CALL = np.frombuffer(w.readframes(w.getnframes()), "<i2")


def work(one):
    x, out = np.array(SOUND[one["n"] * (BEFORE + AFTER):(one["n"] + 1) * (BEFORE + AFTER)]), []
    for cut in CUTS:
        y, m = piece_of(cut, one, x, CALL), spec(cut)
        if y is None or not len(y):
            out.append(dict(n=one["n"], cut=cut, text="", none=True))
            continue
        began, e = time.time(), EARS[bool(m[5])]
        stream = e.create_stream(hotwords="/".join(f"{w} :{m[5]}.0" for w in WORDS)) if m[5] else e.create_stream()
        stream.accept_waveform(RATE, y.astype(np.float32) / 32768)
        e.decode_stream(stream)
        r = stream.result
        out.append(dict(n=one["n"], cut=cut, text=" ".join(r.text.split()), tokens=list(r.tokens), times=[round(t, 2) for t in r.timestamps],
                        logp=[round(float(p), 2) for p in getattr(r, "ys_log_probs", [])], s=round(time.time() - began, 2)))
    return out


def read(engine, takes, out, shard, groups, most, cuts):
    import soundfile
    np.save(f"{takes}/sound.npy", soundfile.read(f"{takes}/sound.flac", dtype="int16")[0])
    with open(f"{engine}/tokens.txt", encoding="utf-8") as f, open(f"{engine}/bpe.vocab", "w", encoding="utf-8") as to:
        for line in f:  # a BPE model's pieces stand in the order they were joined, so the place is the score
            token, number = line.rstrip("\n").rsplit(" ", 1)
            if token and not token.startswith("<"):
                to.write(f"{token}\t{-int(number)}\n")
    rows = [json.loads(l) for l in open(f"{takes}/index.jsonl", encoding="utf-8")]
    luck = lambda r: hashlib.sha256(f"{r['group']} {r['of']} {r['hit']}".encode()).digest()
    mine = []
    for g in groups.split(","):
        calls = [r for r in rows if r["group"] == g and r["kind"] != "talk"]
        talk = sorted((r for r in rows if r["group"] == g and r["kind"] == "talk"), key=luck)
        mine += calls + (talk[:int(most)] if int(most) else talk)
    i, of = map(int, shard.split("/"))
    mine, cuts = sorted(mine, key=luck)[i - 1::of], cuts.split(",")
    print(len(mine), "takes,", len(cuts), "cuts", flush=True)
    began, spent = time.time(), {}
    with multiprocessing.get_context("fork").Pool(4, start, (engine, takes, cuts)) as pool, open(f"{out}/texts.jsonl", "w", encoding="utf-8") as to:
        for k, got in enumerate(pool.imap_unordered(work, mine, 2), 1):
            for r in got:
                to.write(json.dumps(r, ensure_ascii=False) + "\n")
                spent.setdefault(r["cut"], []).append(r.get("s", 0))
            if k % 100 == 0:
                print(k, "takes", round(time.time() - began), "s", flush=True)
    for cut, s in spent.items():
        print(cut, "mean", round(sum(s) / len(s), 2), "s on one core")


def wavs(takes, out, groups, calls, talk):
    """A few takes as WAV files for a recognizer elsewhere: of each group so many calls of each surrounding, so many wrong ones."""
    import soundfile
    sound = soundfile.read(f"{takes}/sound.flac", dtype="int16")[0]
    rows = [r for r in map(json.loads, open(f"{takes}/index.jsonl", encoding="utf-8")) if r["group"] in groups.split(",") and ("0.66" in r["limits"] or r["kind"] == "talk")]
    rows.sort(key=lambda r: hashlib.sha256(f"plan {r['of']} {r['hit']}".encode()).digest())
    left, got = {}, []
    for r in rows:
        if r["kind"] == "yes" and not -RATE // 2 <= r["end"] <= RATE // 5:
            continue
        key = r["group"], r["how"] if r["kind"] == "yes" else r["kind"]
        left.setdefault(key, int(calls) if r["kind"] == "yes" else int(talk))
        if left[key] > 0:
            left[key] -= 1
            got.append(r)
    with open(f"{out}/index.jsonl", "w", encoding="utf-8") as to:
        for r in got:
            soundfile.write(f"{out}/{r['n']}.wav", sound[r["n"] * (BEFORE + AFTER):(r["n"] + 1) * (BEFORE + AFTER)], RATE, "PCM_16")
            to.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(len(got), "takes as WAV", flush=True)


if __name__ == "__main__":
    dict(keep=keep, read=read, wavs=wavs)[sys.argv[1]](*sys.argv[2:])
