"""Speaks what the detector learns from, dry: no room and no noise yet, so those can change without speaking again.
Owns: the voices (Piper, Pocket TTS, Qwen3-TTS), the change into other people's voices (OpenVoice) and ways of speaking, where in
each clip the words end.
Never: rooms, noise or the numbers the net sees (sounds.py).

speak.py piper <voice folder> <name> <first speaker> <after the last> <count> <out folder> [autark|marvin]
speak.py foreign <voice folder> <name> <first speaker> <after the last> <count> <out folder>   a Piper voice of another language
speak.py pocket <name> <count> <out folder> [<model> <seconds>]              Pocket TTS, texts instead of sounds
speak.py people <Common Voice .tsv> <its .tar> <out folder> <count> [<share>/<shares> <folder of .tsv>]
    a few seconds of so many people, half of them high voices. The shares have nobody in common, and nobody in those .tsv is taken
speak.py turn <converter folder> <people folder> <folder> <name> <copies> <out folder> <seconds of work> [<tag>]
    name's clips in their voices; with MANNER=<0 to 1> so many of them are first said in another way
speak.py clone <people folder> <de|en|own> <k>/<of> <tag> <out folder> <seconds of work>   Qwen3-TTS: they say it themselves

Writes <name>-yes, <name>-no and <name>-near: .pcm (16 kHz, 16 bit, one clip after the other) and .npy, for each clip its first
sample, its length, the sample in it where the words end (-1: none) and the speaker.
"""
import csv, glob, io, math, os, sys, tarfile, time, zlib
import numpy as np
from scipy.signal import resample_poly
from words import DE, EN, FOREIGN, WRITTEN, WRITTEN_EN, lists, miss, near_written, pick
import split

RATE, LONGEST = 16000, 16000 * 32 // 10


class Dry:
    def __init__(self, folder, name):
        os.makedirs(folder, exist_ok=True)
        self.out, self.about, self.at, self.path = open(f"{folder}/{name}.pcm", "wb"), [], 0, f"{folder}/{name}"

    def add(self, sound, end, who):
        sound = sound[:LONGEST if end < 0 else end + RATE * 13 // 10]
        top = float(np.abs(sound).max())
        if top < 1e-4:
            return
        self.out.write(np.round(sound / top * 30000).astype("<i2").tobytes())
        self.about.append((self.at, len(sound), end, who))
        self.at += len(sound)

    def close(self):
        self.out.close()
        np.save(self.path + ".npy", np.array(self.about, np.int64).reshape(-1, 4))
        print(os.path.basename(self.path), len(self.about), "clips", round(self.at / RATE / 3600, 2), "h", flush=True)


def clips(path):
    """The clips of one .pcm: (sound as floats, end, speaker)."""
    sound = np.memmap(path + ".pcm", "<i2", mode="r")
    return sound, np.load(path + ".npy")


def engine(folder, **how):
    import onnxruntime
    try:
        from piper import PiperVoice
        from piper.config import SynthesisConfig
    except ImportError:
        from piper_tts import PiperVoice
        from piper_tts.config import SynthesisConfig
    one = onnxruntime.SessionOptions()
    one.intra_op_num_threads = 1  # several of these run side by side; more threads each only wait for each other
    onnxruntime.SessionOptions = lambda: one
    return PiperVoice.load(f"{folder}/v.onnx", **how), SynthesisConfig


def piper(folder, name, first, last, count, out, which="autark"):
    rng = np.random.default_rng(sum(map(ord, name + which)))
    voice, SynthesisConfig = engine(folder, include_alignments=True)
    words, right, wrong = lists(which, voice.config.espeak_voice.startswith("de"))
    say = lambda text: [p for line in voice.phonemize(text) for p in line]
    then, other, whole = [say(t) for t in words["then"]], [say(t) for t in words["other"]], [p for p in say(words["whole"]) if p not in ".!?,"]
    many = voice.config.num_speakers > 1
    yes, no, near = Dry(out, name + "-yes"), Dry(out, name + "-no"), Dry(out, name + "-near")

    def speak(phonemes, who):
        how = SynthesisConfig(speaker_id=who if many else None, length_scale=float(rng.uniform(.72, 1.35)),
                              noise_scale=float(rng.uniform(.3, .85)), noise_w_scale=float(rng.uniform(.2, .95)))
        sound, lengths = voice.phoneme_ids_to_audio(voice.phonemes_to_ids(phonemes), how, include_alignments=True)
        # played faster or slower the same voice is a smaller or larger person: few German voices become many
        rate = round(voice.config.sample_rate * rng.uniform(.84, 1.2) / 50)
        return resample_poly(sound, RATE // 50, rate).astype(np.float32), np.cumsum(lengths) * (RATE // 50) / rate

    kept = tried = 0
    while kept < int(count):
        tried += 1
        who = int(rng.integers(int(first), int(last)))
        head = whole if rng.random() < .25 else list((pick(rng, words["hey"]) + pick(rng, [" ", " ", " ", ", "])).lstrip(" ,") + pick(rng, words["name"]))
        tail = list(pick(rng, [", ", " ", ". "])) + pick(rng, then) if rng.random() < .6 else list(pick(rng, [".", "!", "?", ""]))
        sound, ends = speak(head + tail, who)
        end = int(ends[min(len(ends) - 1, 1 + 2 * len(head))])  # the ids are ^ _ and then each phoneme with a _ after it
        long = (end - ends[1]) / RATE
        if not (.35 if which == "autark" else .25) < long < 1.35:  # dragged or swallowed: nobody says it like that
            if tried > 20 * int(count) + 100:
                raise RuntimeError(f"{name}: almost nothing it says is of a usable length")
            continue
        kept += 1
        yes.add(sound, end, who)
        kind = rng.random()
        if kind < .7:
            phonemes = pick(rng, other)
        elif kind < .8 and words["hey"][0]:
            phonemes = list(pick(rng, words["hey"]) + ", ") + pick(rng, then)
        elif kind < .9 and words["hey"][0]:
            phonemes = list(pick(rng, words["name"]) + " ") + pick(rng, then)
        else:
            phonemes = pick(rng, then)
        no.add(speak(phonemes, who)[0], -1, who)
        if kept % 2:
            tail = list(pick(rng, [", ", " "])) + pick(rng, then) if rng.random() < .4 else ["."]
            near.add(speak(miss(rng, words, right, wrong) + tail, who)[0], -1, who)
        if kept % 1000 == 0:
            print(name, kept, "of", tried, flush=True)
    yes.close(), no.close(), near.close()


def even(sound, rate):
    by = math.gcd(RATE, rate)
    return resample_poly(np.asarray(sound, np.float32), RATE // by, rate // by).astype(np.float32)


def spoken(x):
    """First and last sample of the voice: frames of 10 ms no more than 30 dB below the loudest."""
    n = RATE // 100
    level = np.sqrt(np.mean(x[:len(x) // n * n].reshape(-1, n) ** 2, 1) + 1e-12)
    on = np.flatnonzero(level > level.max() * 10 ** -1.5)
    return int(on[0]) * n, int(on[-1] + 1) * n


def alone(name, count, out, rng, people, speak, call, near_text, other_text, then=DE["then"], seconds=1e9):
    """For engines that do not say when a word ends: the call is spoken by itself, and what may follow is a clip of its own.
    speak(text, who, size); the last three give a text each time they are asked."""
    yes, no, near = Dry(out, name + "-yes"), Dry(out, name + "-no"), Dry(out, name + "-near")
    began, dropped = time.time(), 0
    for k in range(int(count)):
        if time.time() - began > seconds:
            break
        who, size = int(pick(rng, people)), float(rng.uniform(.84, 1.2))
        x = speak(call(), who, size)
        first, last = spoken(x)
        if not .35 < (last - first) / RATE < 1.35:
            dropped += 1
            continue
        x = x[max(0, first - RATE // 20):last + RATE * 15 // 100]
        end = last - max(0, first - RATE // 20)
        if rng.random() < .5:
            y = speak(pick(rng, then), who, size)
            x = np.concatenate([x, np.zeros(int(rng.uniform(0, .45) * RATE), np.float32), y[spoken(y)[0]:]])
        yes.add(x, end, 20000 + who)
        if k % 2:
            near.add(speak(near_text(), who, size), -1, 20000 + who)
        else:
            no.add(speak(other_text(), who, size), -1, 20000 + who)
        if k % 100 == 0:
            print(name, k, round(time.time() - began), "s, dropped", dropped, flush=True)
    yes.close(), no.close(), near.close()
    print(name, "not of a usable length:", dropped, "of", k + 1, flush=True)


def pocket(name, count, out, which="german_24l", seconds=1e9):
    import torch
    from pocket_tts import TTSModel
    seed = sum(map(ord, name))
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    torch.set_num_threads(1)  # four of these run side by side
    model = TTSModel.load_model(language=which, temp=.6)
    states = [model.get_state_for_audio_prompt(who) for who in split.POCKET]

    def speak(text, who, size):
        with torch.no_grad():
            x = model.generate_audio(states[who], text).numpy()
        return even(x, round(model.sample_rate / size / 100) * 100)

    calls, near, other, then = texts(rng, which[:2].replace("ge", "de").replace("sp", "es").replace("po", "pt").replace("du", "nl"))
    alone(name, count, out, rng, range(len(states)), speak, calls, near, other, then, float(seconds))


def texts(rng, lang):
    """What a voice of that language says: (calls, near misses, other talk: a new one each time; what may follow a call)."""
    if lang in ("de", "en"):
        words = DE if lang == "de" else EN
        return (lambda: pick(rng, WRITTEN if lang == "de" else WRITTEN_EN), lambda: near_written(rng),
                lambda: pick(rng, words["other"] if rng.random() < .8 else words["then"]), words["then"])
    calls, wrong = FOREIGN.get(lang, (WRITTEN, None))
    return (lambda: pick(rng, calls), lambda: pick(rng, wrong) if wrong else near_written(rng),
            lambda: pick(rng, wrong) if wrong and rng.random() < .4 else pick(rng, (DE if rng.random() < .5 else EN)["other"]), DE["then"])


def foreign(folder, name, first, last, count, out):
    """A voice of another language: the call in its own spelling, and German and English read as somebody of that language would."""
    rng = np.random.default_rng(sum(map(ord, name)))
    voice, SynthesisConfig = engine(folder)
    calls, wrong = FOREIGN[voice.config.espeak_voice.split("-")[0]]

    def speak(text, who, size):
        how = SynthesisConfig(speaker_id=who if voice.config.num_speakers > 1 else None, length_scale=float(rng.uniform(.75, 1.3)),
                              noise_scale=float(rng.uniform(.3, .8)), noise_w_scale=float(rng.uniform(.2, .9)))
        x = np.concatenate([part.audio_float_array for part in voice.synthesize(text, how)])
        return even(x, round(voice.config.sample_rate / size / 100) * 100)

    alone(name, count, out, rng, range(int(first), int(last)), speak, lambda: pick(rng, calls), lambda: pick(rng, wrong) if wrong else near_written(rng),
          lambda: pick(rng, wrong) if wrong and rng.random() < .4 else pick(rng, (DE if rng.random() < .5 else EN)["other"]))

def pitch(x, rate):
    """The middle pitch of a voice in hertz: the strongest repeat of each loud 80 ms."""
    n, found, top = int(rate * .04), [], np.sqrt(np.mean(x ** 2))
    for at in range(0, len(x) - 2 * n, n):
        a = x[at:at + 2 * n] - np.mean(x[at:at + 2 * n])
        if np.sqrt(np.mean(a ** 2)) < top:
            continue
        same = np.fft.irfft(np.abs(np.fft.rfft(a, 4 * n)) ** 2)[:2 * n]
        low, high = int(rate / 400), int(rate / 65)
        k = low + int(np.argmax(same[low:high]))
        if same[k] > .4 * same[0]:
            found.append(rate / k)
    return float(np.median(found)) if len(found) > 8 else 0.


def people(tsv, tar, out, count, share="0/1", never=None):
    """One recording each. Who they are stays out: the files carry a number, no name and none of Common Voice's own ids.
    A training names in never the lists of the test's people; then what each says is written beside the recording."""
    import soundfile
    os.makedirs(out, exist_ok=True)
    csv.field_size_limit(10 ** 7)
    with open(tsv, encoding="utf-8") as f:
        said = {r["path"]: (r["client_id"], r["sentence"]) for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE)}
    mine, shares = map(int, share.split("/"))
    who = {path: person for path, (person, _) in said.items() if zlib.crc32(person.encode()) % shares == mine}
    tested = set()
    if never:
        for path in glob.glob(f"{never}/*.tsv"):
            with open(path, encoding="utf-8") as f:
                tested.update(r["client_id"] for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE))
        if len(tested) < 1000:
            raise RuntimeError(f"only {len(tested)} people of the test in {never}: the lists are not there")
        both = len({p for p in who.values() if p in tested})
        who = {path: person for path, person in who.items() if person not in tested}
        print("of the test:", len(tested), "people, left out here:", both, flush=True)
    seen, kinds, half = set(), dict(high=0, low=0), (int(count) + 1) // 2
    with tarfile.open(tar, "r|") as t:
        for item in t:
            person = who.get(os.path.basename(item.name))
            if min(kinds.values()) >= half:
                break
            if not person or person in seen:
                continue
            x, rate = soundfile.read(io.BytesIO(t.extractfile(item).read()), dtype="float32")
            x = x if x.ndim == 1 else x[:, 0]
            if not 3 < len(x) / rate < 12 or np.sqrt(np.mean(x ** 2)) < .005:
                continue
            f = pitch(x, rate)
            kind = "high" if f > 165 else "low"
            if not 70 < f < 330 or kinds[kind] >= half:
                continue
            seen.add(person)
            soundfile.write(f"{out}/{kind}-{kinds[kind]:04d}.wav", resample_poly(x, 22050 // 50, rate // 50), 22050)
            if never:
                with open(f"{out}/{kind}-{kinds[kind]:04d}.txt", "w", encoding="utf-8") as f:
                    f.write(said[os.path.basename(item.name)][1])
            kinds[kind] += 1
    if seen & tested:
        raise RuntimeError("somebody of the test was taken")
    print("people", kinds, "of", len(set(who.values())), "in this share of the list; of the test:", len(seen & tested) if never else "not asked", flush=True)


def manner(rng, x, end):
    """The same clip said in another way: melody flat or lively and bent, tempo uneven, breath in the voice, falling off towards the
    end with a swallowed last sound. end moves along. World (pyworld, MIT) takes the voice apart and puts it together again."""
    import pyworld
    x, step = x.astype(np.float64), RATE // 200
    f0, at = pyworld.dio(x, RATE)
    f0 = pyworld.stonemask(x, f0, at, RATE)
    shape, breath = pyworld.cheaptrick(x, f0, at, RATE), pyworld.d4c(x, f0, at, RATE)
    n, on = len(f0), f0 > 0
    if on.sum() < 10:
        return x.astype(np.float32), end
    last = min(n - 1, end // step if end > 0 else n - 1)
    first = min(last - 1, spoken(x[:last * step])[0] // step)
    if rng.random() < .7:
        middle = np.exp(np.mean(np.log(f0[on])))
        wide = rng.uniform(.2, .7) if rng.random() < .5 else rng.uniform(1.2, 1.8)
        bend = np.interp(np.arange(n), [first, (first + last) / 2, last], [*rng.uniform(-2, 2, 2), rng.uniform(-5, 5)]) / 12
        f0[on] = np.clip(middle * (f0[on] / middle) ** wide * 2 ** bend[on], 60, 500)
    if rng.random() < .7:
        knots = np.linspace(0, n - 1, n // 20 + 2)  # every tenth of a second has its own tempo
        slow = rng.uniform(.75, 1.35) * np.exp(np.interp(np.arange(n), knots, rng.normal(0, .18, len(knots))))
        when = np.concatenate([[0], np.cumsum(slow)])[:n]
        if end < 0 or .36 < (when[last] - when[first]) / 200 < 1.3:
            k = np.round(np.interp(np.arange(int(when[-1])), when, np.arange(n))).astype(int)
            f0, shape, breath, first = f0[k], shape[k], breath[k], int(when[first])
            end = end if end < 0 else int(when[last] * step)
    if rng.random() < .4:
        breath = breath + (1 - breath) * rng.uniform(.15, .6)
    y = pyworld.synthesize(np.ascontiguousarray(f0), np.ascontiguousarray(shape), np.ascontiguousarray(breath), RATE)
    if end > 0 and rng.random() < .7:
        fall, rest = rng.uniform(0, 12), rng.uniform(.06, .13) * RATE
        gone = fall + (rng.uniform(6, 20) if rng.random() < .6 else 0)
        y *= 10 ** (-np.interp(np.arange(len(y)), [first * step, end - rest, end - rest * .6, end, end + RATE // 10], [0, fall, gone, gone, 0]) / 20)
    return y.astype(np.float32), end


def turn(folder, voices, source, name, copies, out, seconds, tag=""):
    """The same clips spoken by other people. The converter keeps the timing, so the words end where they did. A tag goes into the
    name before its first "_": the training counts that as a voice of its own. An accent goes to people of its language, if any are there."""
    import types
    import torch, soundfile
    text = types.ModuleType("openvoice.text")  # only its text side needs these packages
    text.text_to_sequence = None
    sys.modules["openvoice.text"] = text
    if not hasattr(torch.jit, "script"):  # gone from newer torch; the converter used it for speed alone
        torch.jit.script = lambda f, *a, **k: f
    from openvoice.api import OpenVoiceBaseClass
    from openvoice.mel_processing import spectrogram_torch
    torch.set_num_threads(int(os.environ.get("THREADS", 1)))
    tool = OpenVoiceBaseClass(f"{folder}/config.json", device="cpu")
    tool.load_ckpt(f"{folder}/checkpoint.pth")
    h = tool.hps.data
    began, rng = time.time(), np.random.default_rng(sum(map(ord, name + out + tag)))
    changed, new_name = float(os.environ.get("MANNER", 0)), name.replace("_", tag + "_", 1)

    def spectrum(x):
        return spectrogram_torch(torch.from_numpy(x.astype(np.float32))[None], h.filter_length, h.sampling_rate, h.hop_length, h.win_length, center=False)

    with torch.no_grad():
        kind = lambda x: tool.model.ref_enc(spectrum(x).transpose(1, 2)).unsqueeze(-1)
        files = sorted(glob.glob(f"{voices}/*.wav"))
        theirs = [k for k, p in enumerate(files) if name.startswith("xx-") and f"-{name[3:5]}-" in os.path.basename(p)] or list(range(len(files)))
        them = {k: kind(soundfile.read(files[k], dtype="float32")[0]) for k in theirs}
        print(name, "into", len(them), "people", flush=True)
        for part in ("yes", "no", "near"):
            sound, about = clips(f"{source}/{name}-{part}")
            new, share = Dry(out, f"{new_name}.turned-{part}"), dict(yes=.6, no=.2, near=.2)[part]
            until, done = time.time() + share * float(seconds), 0
            own = {}
            for who in np.unique(about[:, 3]):  # what the made-up voice itself sounds like: from a few of its clips
                mine = about[about[:, 3] == who][:4]
                own[who] = kind(resample_poly(np.concatenate([sound[a:a + n] for a, n, _, _ in mine]) / 32768, 441, 320))
            for k in np.concatenate([rng.permutation(len(about)) for _ in range(int(copies))]):
                if time.time() > until:
                    break
                a, n, end, who = about[k]
                x = sound[a:a + n] / 32768
                if changed and rng.random() < changed:
                    x, end = manner(rng, x, int(end))
                x = resample_poly(x, 441, 320)
                spec, to = spectrum(x), int(pick(rng, theirs))
                y = tool.model.voice_conversion(spec, torch.LongTensor([spec.size(-1)]), sid_src=own[who], sid_tgt=them[to], tau=float(rng.uniform(.2, .5)))[0][0, 0].numpy()
                new.add(resample_poly(y, 320, 441), int(end), 10000 + to)
                done += 1
            new.close()
    print(name, "took", round(time.time() - began), "s", flush=True)


# The languages Qwen3-TTS can be told to speak. People of any other language say it as German, after their own recording.
QWEN = dict(de="German", en="English", es="Spanish", fr="French", it="Italian", pt="Portuguese", ru="Russian", zh="Chinese", ja="Japanese")


def clone(voices, said, part, tag, out, seconds):
    """Real people say it themselves: Qwen3-TTS goes on from a recording of each, with that voice, accent and way of speaking.
    said: German, English, or their own language and German by turns. Every language becomes a set of its own."""
    import resource, torch, soundfile
    from qwen_tts import Qwen3TTSModel
    mine, of = map(int, part.split("/"))
    rng = np.random.default_rng(sum(map(ord, said + tag)) + mine)
    torch.manual_seed(int(rng.integers(1 << 30)))
    torch.set_num_threads(int(os.environ.get("THREADS", 4)))
    model = Qwen3TTSModel.from_pretrained(os.environ["QWEN"], device_map="cpu", dtype=torch.float32)
    codec = model.model.speech_tokenizer
    whole = codec.decode

    def decode(items):  # one after the other: a whole batch at once takes more memory than the machine has
        return [whole([one])[0][0] if len(one["audio_codes"]) else np.zeros(2400, np.float32) for one in items], 24000

    codec.decode = decode
    files, sets, began, tried, kept = sorted(glob.glob(f"{voices}/*.wav"))[mine::of], {}, time.time(), 0, 0
    def say(what, limit):  # what: (text, language, prompt). A batch takes as long as its longest text, so short ones go together
        with torch.no_grad():
            made, rate = model.generate_voice_clone(text=[w[0] for w in what], language=[QWEN[w[1]] for w in what],
                                                    voice_clone_prompt=[w[2] for w in what], max_new_tokens=limit)
        return [even(y, rate) for y in made]

    while time.time() - began < float(seconds):
        order = rng.permutation(len(files))
        for some in (order[i:i + 4] for i in range(0, len(order), 4)):
            if time.time() - began > float(seconds):
                break
            short, long, them = [], [], []
            for k in some:
                home = os.path.basename(files[k]).split("-")[1]
                lang = said if said != "own" else home if home in QWEN and rng.random() < .5 else "de"
                call, near, other, then = texts(rng, "cmn" if lang == "zh" else lang)
                x, rate = soundfile.read(files[k], dtype="float32")
                with open(files[k][:-3] + "txt", encoding="utf-8") as f:
                    text = f.read()
                with torch.no_grad():  # with the recording before it the way of speaking goes along, without it only the voice
                    prompt = model.create_voice_clone_prompt(ref_audio=(x, rate), ref_text=text, x_vector_only_mode=bool(rng.random() < .25))[0]
                short += [(t, lang, prompt) for t in (call(), call(), call(), call(), call(), near())]
                long += [(t, lang, prompt) for t in (pick(rng, then), other())]
                name = f"{said}-qwen{tag}_{mine}" if said != "own" else f"xx-{home}.qwen{tag}_{mine}"
                if name not in sets:
                    sets[name] = [Dry(out, f"{name}-{part}") for part in ("yes", "no", "near")]
                them.append((sets[name], 40000 + int(k) * of + mine))
            short, long = say(short, 28), say(long, 60)  # 12.5 a second
            for i, ((yes, no, wrong), who) in enumerate(them):
                request, other = long[2 * i:2 * i + 2]
                for y in short[6 * i:6 * i + 5]:
                    tried += 1
                    if len(y) < RATE // 5 or np.abs(y).max() < .003:
                        continue
                    first, last = spoken(y)
                    if not .35 < (last - first) / RATE < 1.35:
                        continue
                    kept += 1
                    start = max(0, first - RATE // 20)
                    y = y[start:last + RATE * 15 // 100]
                    if rng.random() < .5 and len(request) > RATE // 5:
                        y = np.concatenate([y[:last - start + RATE // 50], np.zeros(int(rng.uniform(0, .45) * RATE), np.float32), request[spoken(request)[0]:]])
                    yes.add(y, last - start, who)
                for y, to in ((short[6 * i + 5], wrong), (other, no), (request, no)):
                    if len(y) > RATE // 5:
                        to.add(y, -1, who)
            print("clone", part, tried, "calls, of a usable length", kept, round(time.time() - began), "s, at most",
                  round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2 ** 20, 1), "GB", flush=True)
    for three in sets.values():
        for one in three:
            one.close()


if __name__ == "__main__":
    dict(piper=piper, foreign=foreign, pocket=pocket, people=people, turn=turn, clone=clone)[sys.argv[1]](*sys.argv[2:])
