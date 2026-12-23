"""Speaks the words with engines that never train the detector: for the choice between nets, and for the final test.
Owns: the test's own sentences and look-alikes, which clips are usable, where the words end in them, what a recognizer reads there.
Never: a voice of the training (speak.py), rooms and noise (sounds.py), or the counting.

others.py supertonic <model folder> <de|en|xx> <out folder>   xx: accents, the voices read as in other languages
others.py kokoro <model folder> <en|xx> <out folder> [marvin]   xx: its Spanish, Hindi, Italian, Japanese, Portuguese and Chinese voices
others.py real <Speech Commands .tar.gz> <out folder>       a word real people recorded
others.py chatterbox <folder of speak.py people> <de|en|xx> <out folder> <seconds of work>   real people's voices, cloned; xx: people of
                                                            other languages, who take their accent along into German and English
others.py read <recognizer folder> <out folder> [<most of each>] [<threads>]   <name>.txt beside each -yes and -near: clip number TAB what was understood
others.py sure <out folder>                                 stops when a recognizer reads too little in the calls of a -yes: a voice
                                                            that does not say the words must never test a net
others.py keep <folder> <name> <judged> <out folder>        <name>.npy without the calls that are cut off or that nobody would understand:
                                                            judged is clip number TAB true|false, by the app's own text check

Writes <lang>-<engine>-yes, -near and -tell as speak.py does (.pcm and .npy). -tell is what the same voice says afterwards.
"""
import glob, os, sys, time
import numpy as np
from speak import Dry, RATE, clips, even, spoken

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


# The accents to choose by: Supertonic told to read as in these languages. It speaks no Chinese; the training and the final test have it
ACCENTS = dict(
    fr=["Hé Autark !", "Hey Aoutark."], es=["Hey Autark.", "Jei Autark."], it=["Ehi Autark!", "Hey Autark."], pt=["Hey Autark.", "Ei Autark!"],
    pl=["Hej Autark!", "Hey Autark."], cs=["Hej Autark!", "Hey Autark."], hu=["Hé Autark!", "Hej Autark."], ro=["Hei Autark!", "Hey Autark."],
    tr=["Hey Autark!", "Hey Autark."], nl=["Hé Autark!", "Hey Autark."], fi=["Hei Autark!", "Hey Autark."], ru=["Эй, Аутарк!", "Хей Аутарк."],
    uk=["Гей, Аутарк!", "Хей Аутарк."], ko=["헤이 아우타크!", "헤이, 아우타르크."], ja=["ヘイ、アウターク！", "ヘイ、アウタルク。"], hi=["हे आउटार्क!", "हे, आउटार्क।"])

# Kokoro looks each word up and leaves out what it does not find, so what its lexicon-us-en.txt lacks stands here in that file's notation.
# The call in the four ways English speakers read it, each as a word of its own, because a word has one entry: au-TARK, OW-tark, OR-tark, AW-tark
CALLS = ("autarkow", "autarkou", "autarkor", "autarkaw")
SOUNDS = """autarkow ˌ W t ˈ ɑ ɹ k
autarkou ˈ W t ˌ ɑ ɹ k
autarkor ˈ ɔ ɹ t ˌ ɑ ɹ k
autarkaw ˈ ɔ t ˌ ɑ ɹ k
marvin m ˈ ɑ ɹ v ɪ n
marlon m ˈ ɑ ɹ l ə n
garvin ɡ ˈ ɑ ɹ v ɪ n
marcus m ˈ ɑ ɹ k ə s
darwin d ˈ ɑ ɹ w ɪ n
minutes m ˈ ɪ n ə t s
that's ð æ t s
"""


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
        with open(at("own.txt"), "w", encoding="utf-8") as to:
            to.write(SOUNDS)
        own = dict(kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
            model=at("model.onnx"), voices=at("voices.bin"), tokens=at("tokens.txt"), data_dir=at("espeak-ng-data"), lexicon=at("lexicon-us-en.txt") + "," + at("own.txt")))
        people = range(28)  # the first 28 are the American and British ones
    tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(num_threads=4, **own)))
    print(kind, "speakers", tts.num_speakers, flush=True)

    def say(text, who, speed, tongue=lang):
        if kind == "supertonic":
            how = sherpa_onnx.GenerationConfig()
            how.sid, how.num_steps, how.speed = who, 8, speed
            how.extra["lang"] = tongue
            made = tts.generate(text, how)
        else:
            made = tts.generate(text, sid=who, speed=speed)
        return even(made.samples, made.sample_rate)

    all_of = Voices(out, f"{lang}-{kind}" + ("" if which == "autark" else "." + which), .35 if which == "autark" else .25)
    if lang == "xx" and kind == "supertonic":
        for who in people:
            for k, (tongue, calls) in enumerate(ACCENTS.items()):
                for speed, text in zip((.85, 1.05), calls):
                    all_of.words(say(text, who, speed, tongue), who)
                all_of.near.add(say(NEAR["en"][(who + k) % 10], who, 1., tongue if tongue not in ("ru", "uk", "ko", "ja", "hi") else "en"), -1, who)
            for text in TELL["en"]:
                all_of.tell.add(say(text, who, 1., "en"), -1, who)
        return all_of.close()
    if lang == "xx":
        lang, people = "en", [who for who in range(28, 53) if who != 30]  # 30 is SIWIS, whose recordings a voice of the training has
    for who in people:
        for j, speed in enumerate((.8, .9, 1., 1.1)):
            for k, text in enumerate(WORDS[which]):  # each voice of Kokoro says each of the four ways three times
                all_of.words(say(text.replace("Autark", CALLS[(j + k) % 4]) if kind == "kokoro" else text, who, speed), who)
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
        say = lambda text, tongue=lang: even(model.generate(text, language_id=tongue)[0].numpy(), model.sr)
        both = ("de", "en") if lang == "xx" else (lang, lang)
        for k in range(2):
            all_of.words(say(WORDS["autark"][(who + k) % 3], both[k]), who)
        all_of.near.add(say(NEAR[both[who % 2]][who // 2 % 10], both[who % 2]), -1, who)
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


def read(engine, out, most=10 ** 6, threads=4):
    import sherpa_onnx
    ear = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=int(threads), sample_rate=RATE, feature_dim=80, model_type="nemo_transducer")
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


def sure(out):
    """Six letters are "hey" and three more, or "Marvin". Where the voices say the words, 95 to 100 of 100 calls read that long; with
    Kokoro before it had "Autark" in its lexicon it was 7 of 100."""
    for path in sorted(glob.glob(f"{out}/*-yes.txt")):
        with open(path, encoding="utf-8") as f:
            texts = [l.split("\t", 1)[1] for l in f.read().split("\n") if l]
        long = sum(sum(c.isalpha() for c in t) >= 6 for t in texts)
        print(os.path.basename(path)[:-4], "read as whole words:", long, "of", len(texts), flush=True)
        if not texts or long * 2 < len(texts):
            sys.exit(f"{path}: these voices do not say the words")


def keep(folder, name, judged, out):
    """The sound stays where it is; only the list of its clips gets shorter. Every voice is counted, so that one which is
    hardly ever understood shows."""
    about = np.load(f"{folder}/{name}.npy")
    lines = [l.split("\t") for l in open(judged, encoding="utf-8").read().split("\n") if l]
    good = np.zeros(len(about), bool)
    good[[int(k) for k, t in lines if t == "true"]] = True
    whole = (about[:, 2] > 0) & (about[:, 2] <= about[:, 1])  # the words end inside the clip
    os.makedirs(out, exist_ok=True)
    np.save(f"{out}/{name}.npy", about[good & whole])
    share = [float((good & whole)[about[:, 3] == who].mean()) for who in np.unique(about[:, 3])]
    print(name, "kept", int((good & whole).sum()), "of", len(about), "| not understood", int((~good).sum()), "cut off", int((~whole).sum()),
          "| speakers", len(share), "with under a quarter kept", sum(s < .25 for s in share), flush=True)


if __name__ == "__main__":
    kind = sys.argv[1]
    if kind in ("supertonic", "kokoro"):
        ready(*sys.argv[1:])
    else:
        dict(chatterbox=chatterbox, real=real, read=read, sure=sure, keep=keep)[kind](*sys.argv[2:])
