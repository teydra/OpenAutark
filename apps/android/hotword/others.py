"""Speaks the words with engines that never train the detector: for the choice between nets, and for the final test.
Owns: the test's own sentences and look-alikes, which clips are usable, where the words end in them, what a recognizer reads there.
Never: a voice of the training (speak.py), rooms and noise (sounds.py), or the counting.

others.py supertonic <model folder> <de|en> <out folder>
others.py kokoro <model folder> en <out folder> [marvin]
others.py real <Speech Commands .tar.gz> <out folder>       a word real people recorded
others.py chatterbox <folder of speak.py people> <de|en> <out folder> <seconds of work>   real people's voices, cloned
others.py read <recognizer folder> <out folder> [<most of each>]   <name>.txt beside each -yes and -near: clip number TAB what was understood

Writes <lang>-<engine>-yes, -near and -tell as speak.py does (.pcm and .npy). -tell is what the same voice says afterwards.
"""
import glob, math, os, sys, time
import numpy as np
from scipy.signal import resample_poly
from speak import Dry, RATE, clips

WORDS = dict(autark=["Hey Autark.", "Hey Autark!", "Hey, Autark!"], marvin=["Marvin.", "Marvin!", "Marvin?"])
# None of these stands in words.py: the net must not be tested on a sentence it learned
TELL = dict(
    de=["Wie viel Uhr ist es?", "Leg einen Termin für Freitag an.", "Lies mir die letzte Nachricht vor.", "Was hat Julia geschrieben?",
        "Mach die Musik leiser.", "Übersetze das ins Englische.", "Starte den Timer auf zehn Minuten.", "Wer hat vorhin angerufen?"],
    en=["What time is it?", "Book a table for Friday.", "Read me the last message.", "What did Julia write?",
        "Make the music quieter.", "Translate this into German.", "Set a timer for ten minutes.", "Who called earlier?"])
NEAR = dict(
    de=["Hey Artur, bist du da?", "Hey, auf dem Markt!", "Heute starten wir.", "Hey Auktion.", "Er ist autark geworden.", "Hey, auch stark!",
        "Hey Aufzug.", "Hallo Arthur.", "Hey, der Park!", "Hey August."],
    en=["Hey Archer, look here.", "Hey, out of the dark.", "Hey, what a lark.", "Hey Auckland.", "They sought a park.", "Hey, outdoor talk.",
        "Hey Stark.", "Hey, autumn park.", "Hey, that's dark.", "Hello Arthur."],
    marvin=["Marlon.", "Marching.", "Garvin.", "Marvellous.", "Mavis.", "Harding.", "Parking.", "Marcus.", "Mild wind.", "Darwin."])


def even(sound, rate):
    by = math.gcd(RATE, rate)
    return resample_poly(np.asarray(sound, np.float32), RATE // by, rate // by).astype(np.float32)


def spoken(x):
    """First and last sample of the voice: frames of 10 ms no more than 30 dB below the loudest."""
    n = RATE // 100
    level = np.sqrt(np.mean(x[:len(x) // n * n].reshape(-1, n) ** 2, 1) + 1e-12)
    on = np.flatnonzero(level > level.max() * 10 ** -1.5)
    return int(on[0]) * n, int(on[-1] + 1) * n


class Voices:
    def __init__(self, out, name, least=.35):
        self.yes, self.near, self.tell = (Dry(out, f"{name}-{k}") for k in ("yes", "near", "tell"))
        self.least, self.dropped = least, 0

    def words(self, x, who):
        if len(x) < RATE // 5:
            self.dropped += 1
            return
        first, last = spoken(x)
        if self.least < (last - first) / RATE < 1.35:
            begin = max(0, first - RATE // 20)  # and 0.15 s after the end: the k of "Autark" is quieter than the vowels
            self.yes.add(x[begin:last + RATE * 15 // 100], last - begin, who)
        else:
            self.dropped += 1

    def close(self):
        for one in (self.yes, self.near, self.tell):
            one.close()
        print("not usable, too short or too long:", self.dropped, flush=True)


def ready(kind, folder, lang, out, which="autark"):
    """The two engines of sherpa-onnx, with voices of their own."""
    import sherpa_onnx
    at = lambda name: f"{folder}/{name}"
    if kind == "supertonic":
        own = dict(supertonic=sherpa_onnx.OfflineTtsSupertonicModelConfig(
            duration_predictor=at("duration_predictor.int8.onnx"), text_encoder=at("text_encoder.int8.onnx"), vector_estimator=at("vector_estimator.int8.onnx"),
            vocoder=at("vocoder.int8.onnx"), tts_json=at("tts.json"), unicode_indexer=at("unicode_indexer.bin"), voice_style=at("voice.bin")))
        people = range(10)
    else:
        own = dict(kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
            model=at("model.onnx"), voices=at("voices.bin"), tokens=at("tokens.txt"), data_dir=at("espeak-ng-data"), lexicon=at("lexicon-us-en.txt")))
        people = range(28)  # the first 28 are the American and British ones
    tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(num_threads=4, **own)))
    print(kind, "speakers", tts.num_speakers, flush=True)

    def say(text, who, speed):
        if kind == "supertonic":
            how = sherpa_onnx.GenerationConfig()
            how.sid, how.num_steps, how.speed = who, 8, speed
            how.extra["lang"] = lang
            made = tts.generate(text, how)
        else:
            made = tts.generate(text, sid=who, speed=speed)
        return even(made.samples, made.sample_rate)

    all_of = Voices(out, f"{lang}-{kind}" + ("" if which == "autark" else "." + which), .35 if which == "autark" else .25)
    for who in people:
        for speed in (.8, .9, 1., 1.1):
            for text in WORDS[which]:
                all_of.words(say(text, who, speed), who)
        for text in NEAR[lang if which == "autark" else which]:
            all_of.near.add(say(text, who, 1.), -1, who)
        for text in TELL[lang]:
            all_of.tell.add(say(text, who, 1.), -1, who)
    all_of.close()


def chatterbox(folder, lang, out, seconds):
    """Two calls and one look-alike a person; what follows is the person's own recording, so nothing of it is made up."""
    import soundfile, torch
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    torch.manual_seed(7)
    model, all_of, began = ChatterboxMultilingualTTS.from_pretrained(device="cpu"), Voices(out, f"{lang}-chatterbox"), time.time()
    files = sorted(glob.glob(f"{folder}/*.wav"), key=lambda p: os.path.basename(p)[::-1])  # high and low voices mixed
    for who, path in enumerate(files):
        if time.time() - began > float(seconds):
            break
        model.prepare_conditionals(path)
        say = lambda text: even(model.generate(text, language_id=lang)[0].numpy(), model.sr)
        for k in range(2):
            all_of.words(say(WORDS["autark"][(who + k) % 3]), who)
        all_of.near.add(say(NEAR[lang][who % len(NEAR[lang])]), -1, who)
        x, rate = soundfile.read(path, dtype="float32")
        x = even(x, rate)
        first, last = spoken(x)
        all_of.tell.add(x[first:last], -1, who)
        print("person", who, round(time.time() - began), "s", flush=True)
    all_of.close()


def real(tar, out):
    """Marvin, said by real people into their own microphones: one clip a person, as it was recorded."""
    import io, soundfile, tarfile
    all_of, seen = Voices(out, "en-real.marvin", .25), {}
    with tarfile.open(tar, "r:gz") as t:
        for item in t:
            folder, _, name = item.name.removeprefix("./").partition("/")
            if folder != "marvin" or not name.endswith(".wav") or name.split("_")[0] in seen:
                continue
            seen[name.split("_")[0]] = len(seen)
            x, rate = soundfile.read(io.BytesIO(t.extractfile(item).read()), dtype="float32")
            all_of.yes.add(x, spoken(x)[1], len(seen))
    for one in (all_of.near, all_of.tell):  # nothing of theirs but the word
        one.add(np.ones(RATE, np.float32) * .01, -1, 0)
    all_of.close()


def read(engine, out, most=10 ** 6):
    import sherpa_onnx
    ear = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=4, sample_rate=RATE, feature_dim=80, model_type="nemo_transducer")
    for path in sorted(glob.glob(f"{out}/*-yes.npy") + glob.glob(f"{out}/*-near.npy")):
        sound, about = clips(path[:-4])
        with open(path[:-4] + ".txt", "w", encoding="utf-8") as to:
            for k, (a, n, _, who) in enumerate(about[:int(most)]):
                stream, quiet = ear.create_stream(), np.zeros(RATE // 2, np.float32)
                stream.accept_waveform(RATE, np.concatenate([quiet, sound[a:a + n].astype(np.float32) / 32768, quiet]))
                ear.decode_stream(stream)
                text = " ".join(stream.result.text.split())
                to.write(f"{k}\t{text}\n")
                if k < 30:
                    print(os.path.basename(path)[:-4], who, round(n / RATE, 2), "s |", text, flush=True)


if __name__ == "__main__":
    kind = sys.argv[1]
    if kind in ("supertonic", "kokoro"):
        ready(*sys.argv[1:])
    else:
        dict(chatterbox=chatterbox, real=real, read=read)[kind](*sys.argv[2:])
