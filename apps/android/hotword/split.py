"""Owns: which voice, person, room and hour of sound trains the detector, which chooses its limit, and which only tests it.
Never: a source whose licence forbids use in an open source app, or one source in two of the three.

Written before the first training (22 December 2026). train: the net learns from it. choose: the limit and the choice between
nets. final: opened once, at the end, for the table in README.md. old: the voices of the measurement before this one, to compare.
A test voice comes from another speech engine than the training voices, or is at least a person the training never heard.

split.py piper <part> <de|en>   one line a voice: name, folder on the server, first speaker, after the last
split.py foreign                the same for the voices of other languages, all for the training
split.py talk <part>            one line an archive: name, address
split.py sentence <part>        name TAB address of its voice TAB text
"""
import os
import sys

HF = "https://huggingface.co"
PIPER = HF + "/rhasspy/piper-voices/resolve/main/"
YODAS = HF + "/datasets/espnet/yodas/resolve/main/data/"
VOX = HF + "/datasets/facebook/voxpopuli/resolve/main/"
FLEURS = HF + "/datasets/google/fleurs/resolve/main/data/"

# Piper voices: path, language, and the speaker numbers of each part
PIPERS = dict(
    thorsten=("de/de_DE/thorsten/medium/de_DE-thorsten-medium", "de", dict(train=(0, 1))),
    emotional=("de/de_DE/thorsten_emotional/medium/de_DE-thorsten_emotional-medium", "de", dict(train=(0, 8))),
    eva=("de/de_DE/eva_k/x_low/de_DE-eva_k-x_low", "de", dict(train=(0, 1))),
    ramona=("de/de_DE/ramona/low/de_DE-ramona-low", "de", dict(train=(0, 1))),
    # de_DE-mls-medium (236 speakers) is left out: a recognizer found the words in 14 of 200 of its clips, in 46 of 50 of thorsten's
    vctk=("en/en_GB/vctk/medium/en_GB-vctk-medium", "en", dict(train=(0, 99), old=(99, 109))),
    libritts=("en/en_US/libritts/high/en_US-libritts-high", "en", dict(train=(0, 750), choose=(750, 800), old=(800, 904))),
    kerstin=("de/de_DE/kerstin/medium/de_DE-kerstin-medium", "de", dict(old=(0, 1))),
)

# Accents: Piper's voices of other languages say the call in their own spelling (words.FOREIGN). Only voices whose recordings are
# CC0, CC BY, Apache-2.0, Unlicense or public domain and whose base model is so too: none that was built on "lessac" or "ryan"
# (research only), on non-commercial or share-alike recordings, or on ones without a licence. How many speakers each has.
FOREIGN = {
    "ar_JO-clartts": 1, "bg_BG-dimitar": 1, "cs_CZ-jirka": 1, "cy_GB-bu_tts": 7, "el_GR-rapunzelina": 1, "es_ES-carlfm": 1, "es_ES-davefx": 1,
    "es_ES-sharvard": 2, "es_MX-ald": 1, "et_EE-news": 4, "eu_ES-antton": 1, "eu_ES-maider": 1, "fa_IR-amir": 1, "fa_IR-reza_ibrahim": 1,
    "fi_FI-harri": 1, "fr_FR-siwis": 1, "hu_HU-anna": 1, "hu_HU-berta": 1, "hu_HU-imre": 1, "is_IS-talromur": 4, "it_IT-paola": 1, "it_IT-serena": 1,
    "ja_JP-kokoro": 1, "ne_NP-chitwan": 1, "nl_BE-nathalie": 1, "nl_BE-rdh": 1, "nl_NL-alex": 1, "nl_NL-pim": 1, "nl_NL-ronnie": 1, "no_NO-nvcc": 10,
    "no_NO-talesyntese": 1, "pl_PL-darkman": 1, "pl_PL-gosia": 1, "pl_PL-mc_speech": 1, "pt_BR-cadu": 1, "pt_BR-edresson": 1, "pt_BR-faber": 1,
    "pt_BR-jeff": 1, "ro_RO-mihai": 1, "ru_RU-denis": 1, "ru_RU-dmitri": 1, "ru_RU-natasha": 1, "sk_SK-lili": 1, "sq_AL-edon": 1, "sv_SE-nst": 1,
    "uk_UA-lada": 1, "vi_VN-vais1000": 1, "zh_CN-chaowen": 1,
}

# Pocket TTS speaks German (kyutai, CC BY 4.0) with the voices of these recordings: VCTK and Alba MacKenna (CC BY 4.0), voice
# donations and LibriVox (CC0). Left out: cosette and jean (non-commercial), azelma (an old test voice), and those whose source or licence is not written down.
POCKET = ["anna", "vera", "fantine", "charles", "paul", "eponine", "george", "mary", "jane", "michael", "eve", "alba", "marius", "javert", "bill_boerst",
          "peter_yearsley", "stuart_bell", "caro_davy", "estelle"]

# Real people, heard for a few seconds in Common Voice (CC0), whose own train, dev and test parts share nobody. Training clips
# are turned into the voices of its train people by OpenVoice V2 (MIT); its test people speak the final test through another
# engine, Chatterbox Multilingual (MIT). MOSS-TTS-Nano (Apache-2.0) was tried for the training and says "Autark" wrong.
PEOPLE = dict(openvoice=("train", "train"), chatterbox=("test", "final"))

# Engines with voices of their own: Supertonic 3 (OpenRAIL-M) and Kokoro 82M (Apache-2.0). Neither trains. Accents to choose by:
# Supertonic, told to read as in another language. Accents of the final test: Kokoro's Spanish, French, Hindi, Italian, Japanese,
# Portuguese and Chinese voices speaking English, and Chatterbox with test people of Common Voice in other languages.
OTHERS = dict(supertonic="choose", kokoro="final")

# Talk that is not the words. YODAS is what people put on YouTube under CC BY: the television of the test.
TALK = dict(
    train=[f"{FLEURS}{lang}/audio/train.tar.gz" for lang in ("de_de", "en_us")]
    + [f"{YODAS}{lang}000/audio/{n:08d}.tar.gz" for n in range(6) for lang in ("de", "en")]
    + [f"{VOX}{lang}/train-{n:05d}-of-{of:05d}.parquet" for n in range(2) for lang, of in (("de", 16), ("en", 30))],
    choose=[f"{FLEURS}{lang}/audio/dev.tar.gz" for lang in ("de_de", "en_us")]
    + [f"{YODAS}{lang}000/audio/00000100.tar.gz" for lang in ("de", "en")],
    final=[f"{YODAS}{lang}000/audio/{n:08d}.tar.gz" for lang in ("de", "en") for n in (200, 201)]
    + [f"{VOX}{lang}/test-00000-of-00001.parquet" for lang in ("de", "en")],
)


# One whole sentence that is not the words, as a row of its own: name, Piper voice, text. Today's net took the final one for the call several
# times (Voice Builder, December 2026). Neither its voice nor its words come up before the final test, so the choice has another sentence.
SENTENCE = dict(
    choose=("de-sentence.thorsten", "thorsten", "Meine Nachbarin wartet heute auf ein Paket und hört dabei ein wenig Musik."),
    final=("de-balkon.kerstin", "kerstin", "Meine Schwester sucht gerade eine Wohnung mit Balkon und findet einfach nichts."),
)


def musan(name):
    """The part a MUSAN file belongs to, by its number: music-fma-0042 and noise-free-sound-0042 alike. None: a song whose own
    licence does not clearly allow a net to be made from it and given away (musan-left-out.txt). The test only listens to such songs."""
    name = name.split(".")[0]
    n = int(name.rsplit("-", 1)[1]) % 10
    part = "train" if n < 6 else "choose" if n < 7 else "final"
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "musan-left-out.txt"), encoding="utf-8") as f:
        return None if part != "final" and name in {line.split(" ")[0] for line in f} else part


def room(name):
    """The part a measured or computed room of SLR28 belongs to: whole databases, so no room is in two."""
    if "simulated_rirs" in name or "RWCP" in name:
        return "train"
    if "RVB2014" in name:
        return "choose"
    return "final" if "air" in name.lower() else None


if __name__ == "__main__":
    if sys.argv[1] == "piper":
        for name, (path, lang, parts) in PIPERS.items():
            if lang == sys.argv[3] and sys.argv[2] in parts:
                print(f"{lang}-{name}", PIPER + path, *parts[sys.argv[2]])
    elif sys.argv[1] == "foreign":
        for name, many in FOREIGN.items():
            place, who = name.split("-")
            print(f"xx-{place[:2]}.{who.replace('_', '')}", f"{PIPER}{place[:2]}/{place}/{who}/medium/{name}-medium", 0, many)
    elif sys.argv[1] == "sentence":
        name, who, text = SENTENCE[sys.argv[2]]
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")
        print(name, PIPER + PIPERS[who][0], text, sep="\t")
    else:
        for url in TALK[sys.argv[2]]:
            source = "fleurs" if "fleurs" in url else "yodas" if "yodas" in url else "vox"
            lang = url.split("/main/")[1].removeprefix("data/")[:2]
            print(f"{sys.argv[2]}-{source}-{lang}-{url.rsplit('/', 1)[1].split('.')[0].split('-of-')[0].replace('-', '')}", url)
