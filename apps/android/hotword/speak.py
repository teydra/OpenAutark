"""Speaks what the detector learns from, dry: no room and no noise yet, so those can change without speaking again.
Owns: the voices (Piper, Pocket TTS), the change into other people's voices (OpenVoice), where in each clip the words end.
Never: rooms, noise or the numbers the net sees (sounds.py).

speak.py piper <voice folder> <name> <first speaker> <after the last> <count> <out folder> [autark|short|hurried|slow|marvin]
speak.py foreign <voice folder> <name> <first speaker> <after the last> <count> <out folder>   a Piper voice of another language
speak.py pocket <name> <count> <out folder>                                  Pocket TTS, German, texts instead of sounds
speak.py people <Common Voice .tsv> <its .tar> <out folder> <count>          a few seconds of so many people, half of them high voices
speak.py turn <converter folder> <people folder> <folder> <name> <copies> <out folder> <seconds of work>   name's clips in their voices

Writes <name>-yes, <name>-no and <name>-near: .pcm (16 kHz, 16 bit, one clip after the other) and .npy, for each clip its first
sample, its length, the sample in it where the words end (-1: none) and the speaker.
"""
import csv, glob, io, math, os, sys, tarfile, time
import numpy as np
from scipy.signal import resample_poly
from words import DE, EN, FOREIGN, WRITTEN, lists, miss, near_written, pick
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
    many, pace, gap, least = voice.config.num_speakers > 1, words.get("pace", (.72, 1.35)), words.get("gap", [" ", " ", " ", ", "]), words.get("least", .35)
    most = words.get("most", 1.35)
    yes, no, near = Dry(out, name + "-yes"), Dry(out, name + "-no"), Dry(out, name + "-near")

    def speak(phonemes, who):
        how = SynthesisConfig(speaker_id=who if many else None, length_scale=float(rng.uniform(*pace)),
                              noise_scale=float(rng.uniform(.3, .85)), noise_w_scale=float(rng.uniform(.2, .95)))
        sound, lengths = voice.phoneme_ids_to_audio(voice.phonemes_to_ids(phonemes), how, include_alignments=True)
        # played faster or slower the same voice is a smaller or larger person: few German voices become many
        rate = round(voice.config.sample_rate * rng.uniform(.84, 1.2) / 50)
        return resample_poly(sound, RATE // 50, rate).astype(np.float32), np.cumsum(lengths) * (RATE // 50) / rate

    kept = tried = 0
    while kept < int(count):
        tried += 1
        who = int(rng.integers(int(first), int(last)))
        head = whole if whole and rng.random() < .25 else list((pick(rng, words["hey"]) + pick(rng, gap)).lstrip(" ,") + pick(rng, words["name"]))
        tail = list(pick(rng, [", ", " ", ". "])) + pick(rng, then) if rng.random() < .6 else list(pick(rng, [".", "!", "?", ""]))
        sound, ends = speak(head + tail, who)
        end = int(ends[min(len(ends) - 1, 1 + 2 * len(head))])  # the ids are ^ _ and then each phoneme with a _ after it
        long = (end - ends[1]) / RATE
        if not least < long < most:  # dragged or swallowed: nobody says it like that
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
        else:  # the name alone is in neither list: it may wake the phone, and after a swallowed "hey" it is all that is left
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


def alone(name, count, out, rng, people, speak, call, near_text, other_text):
    """For engines that do not say when a word ends: the call is spoken by itself, and what may follow is a clip of its own.
    speak(text, who, size); the last three give a text each time they are asked."""
    yes, no, near = Dry(out, name + "-yes"), Dry(out, name + "-no"), Dry(out, name + "-near")
    began, dropped = time.time(), 0
    for k in range(int(count)):
        who, size = int(pick(rng, people)), float(rng.uniform(.84, 1.2))
        x = speak(call(), who, size)
        first, last = spoken(x)
        if not .35 < (last - first) / RATE < 1.35:
            dropped += 1
            continue
        x = x[max(0, first - RATE // 20):last + RATE * 15 // 100]
        end = last - max(0, first - RATE // 20)
        if rng.random() < .5:
            y = speak(pick(rng, DE["then"]), who, size)
            x = np.concatenate([x, np.zeros(int(rng.uniform(0, .45) * RATE), np.float32), y[spoken(y)[0]:]])
        yes.add(x, end, 20000 + who)
        if k % 2:
            near.add(speak(near_text(), who, size), -1, 20000 + who)
        else:
            no.add(speak(other_text(), who, size), -1, 20000 + who)
        if k % 100 == 0:
            print(name, k, round(time.time() - began), "s, dropped", dropped, flush=True)
    yes.close(), no.close(), near.close()
    print(name, "not of a usable length:", dropped, "of", count, flush=True)


def pocket(name, count, out):
    import torch
    from pocket_tts import TTSModel
    seed = sum(map(ord, name))
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    model = TTSModel.load_model(language="german_24l", temp=.6)
    states = [model.get_state_for_audio_prompt(who) for who in split.POCKET]

    def speak(text, who, size):
        with torch.no_grad():
            x = model.generate_audio(states[who], text).numpy()
        return even(x, round(model.sample_rate / size / 100) * 100)

    alone(name, count, out, rng, range(len(states)), speak, lambda: pick(rng, WRITTEN), lambda: near_written(rng),
          lambda: pick(rng, DE["other"] if rng.random() < .8 else DE["then"]))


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


def people(tsv, tar, out, count):
    """One recording each. Who they are stays out: the files carry a number, no name and none of Common Voice's own ids."""
    import soundfile
    os.makedirs(out, exist_ok=True)
    csv.field_size_limit(10 ** 7)
    with open(tsv, encoding="utf-8") as f:
        who = {r["path"]: r["client_id"] for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE)}
    seen, kinds, half = set(), dict(high=0, low=0), (int(count) + 1) // 2
    with tarfile.open(tar, "r|") as t:
        for item in t:
            person = who.get(os.path.basename(item.name))
            if not person or person in seen or min(kinds.values()) >= half:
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
            kinds[kind] += 1
    print("people", kinds, "of", len(set(who.values())), "in the list", flush=True)


def turn(folder, voices, source, name, copies, out, seconds):
    """The same clips spoken by other people. The converter keeps the timing, so the words end where they did."""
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
    began, rng = time.time(), np.random.default_rng(sum(map(ord, name + out)))

    def spectrum(x):
        return spectrogram_torch(torch.from_numpy(x.astype(np.float32))[None], h.filter_length, h.sampling_rate, h.hop_length, h.win_length, center=False)

    with torch.no_grad():
        kind = lambda x: tool.model.ref_enc(spectrum(x).transpose(1, 2)).unsqueeze(-1)
        them = [kind(soundfile.read(p, dtype="float32")[0]) for p in sorted(glob.glob(f"{voices}/*.wav"))]
        print(name, "into", len(them), "people", flush=True)
        for part in ("yes", "no", "near"):
            sound, about = clips(f"{source}/{name}-{part}")
            new, share = Dry(out, f"{name}.turned-{part}"), dict(yes=.6, no=.2, near=.2)[part]
            until, done = time.time() + share * float(seconds), 0
            own = {}
            for who in np.unique(about[:, 3]):  # what the made-up voice itself sounds like: from a few of its clips
                mine = about[about[:, 3] == who][:4]
                own[who] = kind(resample_poly(np.concatenate([sound[a:a + n] for a, n, _, _ in mine]) / 32768, 441, 320))
            for k in np.concatenate([rng.permutation(len(about)) for _ in range(int(copies))]):
                if time.time() > until:
                    break
                a, n, end, who = about[k]
                x = resample_poly(sound[a:a + n] / 32768, 441, 320)
                spec, to = spectrum(x), int(rng.integers(len(them)))
                y = tool.model.voice_conversion(spec, torch.LongTensor([spec.size(-1)]), sid_src=own[who], sid_tgt=them[to], tau=float(rng.uniform(.2, .5)))[0][0, 0].numpy()
                new.add(resample_poly(y, 320, 441), int(end), 10000 + to)
                done += 1
            new.close()
    print(name, "took", round(time.time() - began), "s", flush=True)


if __name__ == "__main__":
    dict(piper=piper, foreign=foreign, pocket=pocket, people=people, turn=turn)[sys.argv[1]](*sys.argv[2:])
