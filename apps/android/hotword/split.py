"""Owns: which voice, person, room and hour of sound trains the detector, which chooses its limit, and which only tests it.
Never: a source whose licence forbids use in an open source app, or one source in two of the three.

Written before the first training (22 December 2026). train: the net learns from it. choose: the limit and the choice between
nets. final: opened once, at the end, for the table in README.md. old: the voices of the measurement before this one, to compare.
A test voice comes from another speech engine than the training voices, or is at least a person the training never heard.
"""
HF = "https://huggingface.co"
PIPER = HF + "/rhasspy/piper-voices/resolve/main/"
SLR = "https://openslr.elda.org/resources/"
CV = HF + "/datasets/fsicoli/common_voice_17_0/resolve/main/"
YODAS = HF + "/datasets/espnet/yodas/resolve/main/data/"
VOX = HF + "/datasets/facebook/voxpopuli/resolve/main/"
FLEURS = HF + "/datasets/google/fleurs/resolve/main/data/"
WORDS = HF + "/datasets/MLCommons/ml_spoken_words/resolve/main/data/"

# Piper voices: path, language, and the speaker numbers of each part
PIPERS = dict(
    thorsten=("de/de_DE/thorsten/medium/de_DE-thorsten-medium", "de", dict(train=(0, 1))),
    emotional=("de/de_DE/thorsten_emotional/medium/de_DE-thorsten_emotional-medium", "de", dict(train=(0, 8))),
    eva=("de/de_DE/eva_k/x_low/de_DE-eva_k-x_low", "de", dict(train=(0, 1))),
    ramona=("de/de_DE/ramona/low/de_DE-ramona-low", "de", dict(train=(0, 1))),
    mls=("de/de_DE/mls/medium/de_DE-mls-medium", "de", dict(train=(0, 200), choose=(200, 236))),
    vctk=("en/en_GB/vctk/medium/en_GB-vctk-medium", "en", dict(train=(0, 99), old=(99, 109))),
    libritts=("en/en_US/libritts/high/en_US-libritts-high", "en", dict(train=(0, 750), choose=(750, 800), old=(800, 904))),
    kerstin=("de/de_DE/kerstin/medium/de_DE-kerstin-medium", "de", dict(old=(0, 1))),
)

# Engines that speak with the voice of a real person from a few seconds of them. The people are Common Voice's, whose own
# train, dev and test parts share nobody.
CLONES = dict(
    moss=dict(engine="MOSS-TTS-Nano", licence="Apache-2.0", people="train", part="train"),
    chatterbox=dict(engine="Chatterbox Multilingual", licence="MIT", people="test", part="final"),
)

# Engines with voices of their own.
OTHERS = dict(
    supertonic=dict(engine="Supertonic 3", licence="OpenRAIL-M, for the test only", part="choose"),
    kokoro=dict(engine="Kokoro 82M", licence="Apache-2.0", part="final"),
)

# Talk that is not the words: archives of each part. YODAS is what people put on YouTube under CC BY: the television of the test.
TALK = dict(
    train=[f"{YODAS}{lang}000/audio/{n:08d}.tar.gz" for lang in ("de", "en") for n in range(6)]
    + [f"{FLEURS}{lang}/audio/train.tar.gz" for lang in ("de_de", "en_us")]
    + [f"{VOX}{lang}/train-{n:05d}-of-{of:05d}.parquet" for lang, of in (("de", 16), ("en", 29)) for n in range(2)],
    choose=[f"{YODAS}{lang}000/audio/00000100.tar.gz" for lang in ("de", "en")]
    + [f"{FLEURS}{lang}/audio/dev.tar.gz" for lang in ("de_de", "en_us")],
    final=[f"{YODAS}{lang}000/audio/{n:08d}.tar.gz" for lang in ("de", "en") for n in (200, 201)]
    + [f"{VOX}{lang}/test-00000-of-00001.parquet" for lang in ("de", "en")],
)


def musan(name):
    """The part a MUSAN file belongs to, by its number: music-fma-0042 and noise-free-sound-0042 alike."""
    n = int(name.rsplit("-", 1)[1].split(".")[0]) % 10
    return "train" if n < 6 else "choose" if n < 7 else "final"


def room(name):
    """The part a measured or computed room of SLR28 belongs to: whole databases, so no room is in two."""
    if "simulated_rirs" in name:
        return "train"
    if "RWCP" in name:
        return "train"
    if "RVB2014" in name:
        return "choose"
    if "air" in name.lower():
        return "final"
    return None
