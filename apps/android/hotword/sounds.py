"""Makes the sounds the detector learns from: "Hey Autark" in many made-up voices, look-alikes, and real speech.

sounds.py say <voice folder> <name> <count> <out folder> <pool.npy>
sounds.py near <voice folder> <name> <count> <out folder> <pool.npy>    near misses only: the words with one part changed
sounds.py speech <out folder> <name> <copies> [pool.npy to write] < a tar.gz of wav files
"""
import io, os, sys, tarfile
import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, resample_poly
from front import RATE, HOP, WINDOW, features

ROWS = 160
CLIP = (ROWS - 1) * HOP + WINDOW

DE = dict(
    hey=["hˈeɪ", "hˈɛɪ", "hˈaɪ", "hˈeː", "heɪ", "hɛɪ", "ˈeɪ", "hˈɛ"],
    name=["ˈaʊtaɾk", "ˈaʊtaːk", "aʊtˈaɾk", "aʊtˈaːɾk", "aʊtˈaːk", "ˈoːtaɾk", "oːtˈaːk", "ɔtˈaːk", "ˈɔtaɾk", "oːtˈaɾk", "ˈaʊtaːɾk", "aʊtˈak"],
    then=["was steht heute an?", "schreib Mama, dass ich später komme.", "wie wird das Wetter morgen?", "mach bitte das Licht aus.",
          "ich brauche eine Liste für den Einkauf.", "kannst du mir kurz helfen?", "erinnere mich um acht an den Termin.", "such die Rechnung von gestern.",
          "öffne die Mails.", "ruf Peter an.", "neue Aufgabe.", "wo bist du?", "bitte antworte ihm, dass es passt."],
    other=["Hey Arthur, komm mal her.", "Hey Alter, was geht?", "Hey Autor, schreib weiter.", "Hey Auto.", "Hey Mark!", "Hey, auch dabei?", "Hey Anton.",
           "autark", "Das Haus ist völlig autark.", "Wir leben autark auf dem Land.", "eine autarke Versorgung", "Die Autarkie der Insel", "Autark ist eine App.",
           "Hey Siri, stell den Wecker.", "Hey Google, spiel Musik.", "Alexa, wie spät ist es?", "Hey du, hast du kurz Zeit?", "Hey, hallo!", "Hey Leute, los geht's.",
           "heute Abend", "Heute dann auch im Park.", "Er hat auch Talk gehört.", "Hi Outlook.", "bei Aldi im Park", "Hey, der Quark ist alt.", "ein Infarkt", "Hey Attacke!",
           "der Markt am Montag", "Frei ab Dezember.", "Bleib stark!", "Hey, bleib stark.", "Autobahn", "Hey, au, das tat weh.", "Heiratsantrag", "im Automaten", "Hey Tag.",
           "Drei Autos parken dort.", "Wir haben heute viel zu tun.", "Ich komme später nach Hause.", "Das Wetter wird morgen besser.", "Kannst du mir das Salz geben?"])
EN = dict(
    hey=["hˈeɪ", "heɪ", "hˈeɪ", "ˈeɪ", "hˈaɪ"],
    name=["ˈɔːɾɑːɹk", "ˈɔːtɑːɹk", "ˈaʊtɑːɹk", "aʊtˈɑːɹk", "ɔːtˈɑːɹk", "oʊtˈɑːɹk", "ˈoʊtɑːɹk", "ˈaʊtɑːk", "ɔːtˈɑːk", "ˈɑːtɑːɹk", "ˈɔːtæk"],
    then=["what is next?", "write to mum that I will be late.", "how is the weather tomorrow?", "turn off the light please.", "I need a shopping list.",
          "can you help me?", "remind me at eight.", "find the invoice from yesterday.", "open my mail.", "call Peter.", "new task.", "where are you?"],
    other=["Hey Arthur, come here.", "Hey, out there!", "Hey Utah.", "Hey Mark!", "Hey, auto mode.", "Hey Otto.", "Hey Oscar.", "autark", "an autarkic state", "Autarky is rare.",
           "Hey Siri, set an alarm.", "Hey Google, play music.", "Alexa, what time is it?", "Hey you, got a minute?", "Hey, hello!", "Hey guys, let's go.", "Hey, what talk?",
           "They taught art.", "Hey, talk to me.", "a day at the park", "They ought to ask.", "Hey doctor.", "Hey, the dark side.", "the outer arc", "Hey, our talk went well.",
           "an automatic car", "Say it out loud.", "Hey Olaf.", "It is dark outside.", "He got a tart.", "We have a lot to do today.", "I will be home later.", "Can you pass me the salt?"])

# "hey", the first vowel, the consonant, the second vowel, the end: what each may not be. One wrong part makes another word.
WRONG = (["jˈaː", "ˈʊnt", "dˈeːɾ", "mˈaɪn", "ʃˈoːn", "nˈɔx", "dˈuː", "zˈoː"], ["iː", "uː", "ɪ", "eː", "yː"],
         ["p", "b", "k", "ɡ", "s", "ʃ", "m", "n", "l", "f", "st", "ks"], ["iː", "uː", "oː", "ɪ", "ʊ", "ɛ", "eː"],
         ["n", "s", "l", "m", "f", "ʃ", "nt", "st", "tɪst", "tɪk", "nə", "mə"])
WRONG_EN = (["mˈaɪ", "ðə", "sˈoʊ", "ænd", "nˈaʊ", "jʊɹ", "wˈʌn"], ["iː", "uː", "ɪ", "iː", "ɛ"],
            ["p", "b", "k", "ɡ", "s", "ʃ", "m", "n", "l", "f", "st", "ks"], ["iː", "uː", "oʊ", "ɪ", "ʊ", "ɛ", "eɪ"],
            ["n", "s", "l", "m", "f", "ʃ", "nt", "st", "tɪst", "tɪk", "nɚ", "mə"])


def pick(rng, items):
    return items[rng.integers(len(items))]


def part(rng, pool, size):
    at = rng.integers(0, len(pool) - size)
    return pool[at:at + size].astype(np.float32)


def loud(x):
    return float(np.sqrt(np.mean(x ** 2)) + 1e-9)


def noise(rng, size, pool):
    kind = rng.integers(6)
    out = np.zeros(size, np.float32)
    if kind == 0 and pool is not None:  # people talking in the room
        for _ in range(rng.integers(1, 6)):
            out += part(rng, pool, size) * rng.uniform(.3, 1)
        return out
    if kind == 1:  # music, more or less
        step = int(RATE * rng.uniform(.15, .6))
        for at in range(0, size, step):
            t = np.arange(min(step, size - at)) / RATE
            for _ in range(rng.integers(1, 5)):
                pitch = 110 * 2 ** (rng.integers(0, 48) / 12)
                out[at:at + step] += (np.sin(2 * np.pi * pitch * t) * np.exp(-t * rng.uniform(1, 8))).astype(np.float32)
        return out
    hertz = np.maximum(np.fft.rfftfreq(size, 1 / RATE), 20)
    out = np.fft.irfft(np.fft.rfft(rng.standard_normal(size)) * hertz ** -rng.uniform(0, 1.2), size)  # white to brown: wind, fan, car
    if kind == 2:
        out *= np.interp(np.arange(size), np.linspace(0, size, 12), rng.uniform(0, 1, 12) ** 2)
    if kind == 3:  # knocks and clicks
        top = np.abs(out).max()
        out *= .05
        for at in rng.integers(0, size, rng.integers(2, 15)):
            n = min(size - at, int(rng.integers(40, 1200)))
            out[at:at + n] += rng.standard_normal(n) * np.exp(-np.arange(n) / (n / 5)) * top
    return out.astype(np.float32)


def worn(rng, sound, pool):
    """The same sound as a phone in a room would hear it."""
    x = sound
    if rng.random() < .6:
        n = int(RATE * rng.uniform(.08, .5))
        room = rng.standard_normal(n) * np.exp(-6.9 * np.arange(n) / n) * rng.uniform(.01, .12)
        room[0] = 1
        x = fftconvolve(x, room)[:len(x)]
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    curve = np.interp(np.log(f + 30), np.linspace(np.log(30), np.log(8030), 7), rng.uniform(-8, 8, 7))
    curve = curve + np.where(f < rng.uniform(50, 250), -20, 0) + np.where(f > rng.uniform(3600, 12000), -30, 0)
    x = np.fft.irfft(np.fft.rfft(x) * 10 ** (curve / 20), len(x))
    if rng.random() < .85:
        n = noise(rng, len(x), pool)
        x = x + n / loud(n) * loud(x) * 10 ** (-rng.uniform(0, 35) / 20)
    x = x / loud(x) * 10 ** (rng.uniform(-55, -14) / 20)
    x = x + rng.standard_normal(len(x)) * 10 ** (rng.uniform(-90, -68) / 20)
    return np.clip(np.round(x * 32768), -32768, 32767).astype(np.float32) / 32768


class Out:
    """<name>.u8 holds the clips, <name>.npy for each the row where the words end (-1: none) and the speaker."""

    def __init__(self, folder, name):
        os.makedirs(folder, exist_ok=True)
        self.rows, self.about, self.name = open(f"{folder}/{name}.u8", "wb"), [], f"{folder}/{name}.npy"

    def add(self, sound, end, who):
        self.rows.write(features(sound[:CLIP])[:ROWS].tobytes())
        self.about.append((end, who))
        if len(self.about) % 600 == 0:  # so that a run cut short is still of use
            self.save()

    def save(self):
        self.rows.flush()
        np.save(self.name, np.array(self.about, np.int32))

    def close(self):
        self.save()
        self.rows.close()


def miss(rng, words, wrong):
    """The words with one part of five, sometimes two, changed."""
    parts = [pick(rng, words["hey"]), pick(rng, ["aʊ", "ɔː", "oː", "ɑː", "a"]), "t", pick(rng, ["aː", "ɑː", "a"]), pick(rng, ["k", "ɾk", "ɹk"])]
    for k in rng.choice(5, 1 if rng.random() < .75 else 2, replace=False):
        parts[k] = pick(rng, wrong[k])
    at = rng.integers(2)
    parts[1 if at else 3] = "ˈ" + parts[1 if at else 3]
    return list(parts[0] + " " + "".join(parts[1:]))


def say(folder, name, count, out, pool, near=False):
    import onnxruntime
    from piper_tts import PiperVoice
    from piper_tts.config import SynthesisConfig
    rng = np.random.default_rng(sum(map(ord, name)) + near)
    one = onnxruntime.SessionOptions()
    one.intra_op_num_threads = 1  # several of these run side by side; more threads each only wait for each other
    onnxruntime.SessionOptions = lambda: one
    voice = PiperVoice.load(f"{folder}/v.onnx", include_alignments=True)
    words, wrong = (DE, WRONG) if voice.config.espeak_voice.startswith("de") else (EN, WRONG_EN)
    then = [voice.phonemize(t)[0] for t in words["then"]]
    other = [voice.phonemize(t)[0] for t in words["other"]]
    people = max(1, voice.config.num_speakers)
    pool = np.load(pool, mmap_mode="r")
    yes, no = None if near else Out(out, name + "-yes"), Out(out, name + (".near-no" if near else "-no"))

    def speak(phonemes, who):
        how = SynthesisConfig(speaker_id=who if people > 1 else None, length_scale=float(rng.uniform(.75, 1.3)),
                              noise_scale=float(rng.uniform(.3, .75)), noise_w_scale=float(rng.uniform(.2, .8)))
        sound, lengths = voice.phoneme_ids_to_audio(voice.phonemes_to_ids(phonemes), how, include_alignments=True)
        # played faster or slower the same voice is a smaller or larger person: few German voices become many
        rate = round(voice.config.sample_rate * rng.uniform(.84, 1.2) / 50)
        return resample_poly(sound, RATE // 50, rate).astype(np.float32), np.cumsum(lengths) * (RATE // 50) / rate

    def other_words(phonemes, who, copies):
        sound, _ = speak(phonemes, who)
        for _ in range(copies):
            full, begin = np.zeros(CLIP, np.float32), int(rng.integers(0, CLIP // 2))
            piece = sound[:CLIP - begin]
            full[begin:begin + len(piece)] = piece
            no.add(worn(rng, full, pool), -1, who)

    for i in range(count if near else 0):
        tail = list(pick(rng, [", ", " "])) + pick(rng, then) if rng.random() < .4 else ["."]
        other_words(miss(rng, words, wrong) + tail, int(rng.integers(people)), 3)
        if i % 500 == 499:
            print(name, "near", i + 1, flush=True)
    if near:
        return no.close()
    i = 0
    while i < count:
        who = int(rng.integers(people))
        head = list(pick(rng, words["hey"]) + pick(rng, [" ", " ", " ", ", "]) + pick(rng, words["name"]))
        tail = list(pick(rng, [", ", " ", ". "])) + pick(rng, then) if rng.random() < .6 else list(pick(rng, [".", "!", "?", ""]))
        sound, ends = speak(head + tail, who)
        end = int(ends[min(len(ends) - 1, 1 + 2 * len(head))])  # the ids are ^ _ and then each phoneme with a _ after it
        if not .35 < (end - ends[1]) / RATE < 1.3:  # dragged or swallowed: nobody says it like that
            continue
        i += 1
        for _ in range(3):
            at = int(rng.integers(75, 150)) * HOP
            full, begin = np.zeros(CLIP, np.float32), at - end
            a, b = max(0, begin), min(CLIP, begin + len(sound))
            full[a:b] = sound[a - begin:b - begin]
            stop = begin - int(rng.uniform(.02, .5) * RATE)
            if stop > 2000 and rng.random() < .5:  # somebody was already talking
                before = part(rng, pool, stop)
                full[:stop] = before / loud(before) * loud(sound) * rng.uniform(.3, 1.2)
            yes.add(worn(rng, full, pool), at // HOP, who)
        kind = rng.random()
        if kind < .7:
            phonemes = pick(rng, other)
        elif kind < .8:
            phonemes = list(pick(rng, words["hey"]) + ", ") + pick(rng, then)
        elif kind < .9:
            phonemes = list(pick(rng, words["name"]) + " ") + pick(rng, then)
        else:
            phonemes = pick(rng, then)
        other_words(phonemes, who, 2)
        if i % 500 == 0:
            print(name, i, flush=True)
    yes.close(), no.close()


def speech(out, name, copies, keep):
    rng = np.random.default_rng(sum(map(ord, name)))
    no, pool, kept, seconds = Out(out, name), None, [], 0
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|gz") as tar:
        for item in tar:
            if not item.name.endswith(".wav"):
                continue
            rate, x = wavfile.read(io.BytesIO(tar.extractfile(item).read()))
            if rate != RATE or x.ndim != 1:
                raise ValueError("16 kHz mono wanted")
            x = x.astype(np.float32)
            if loud(x) < 1e-4:
                continue
            seconds += len(x) / RATE
            x = x / loud(x) * .05
            if len(kept) < 120:
                kept.append(x.astype(np.float16))
                if len(kept) in (20, 120):
                    pool = np.concatenate(kept)
            for at in range(0, len(x) - CLIP // 2, CLIP):
                piece = np.zeros(CLIP, np.float32)
                piece[:len(x[at:at + CLIP])] = x[at:at + CLIP]
                for _ in range(copies):
                    no.add(worn(rng, piece, pool), -1, 0)
    no.close()
    if keep:
        np.save(keep, pool)
    print(name, "hours", round(seconds / 3600, 2), "clips", len(no.about), flush=True)


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[0] in ("say", "near"):
        say(a[1], a[2], int(a[3]), a[4], a[5], a[0] == "near")
    else:
        speech(a[1], a[2], int(a[3]), a[4] if len(a) > 4 else None)
