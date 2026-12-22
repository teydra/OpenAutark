"""Computer voices saying "Hey Autark, <a command>" for the misses (throwaway, ci/hey-autark-ear-*).

voices.py <hotword folder> <voice folder> <name> <count> <out folder> <people.raw> <music.raw>
The words, voices and the room are hotword/sounds.py's own (DE/EN, worn); the commands are new ones, never trained on. Each
sentence is written four times with the same voice: quiet, room, music10 and music5 (music that much quieter, in dB, than the
voice). <name>-<n>-<condition>.raw and one line each in <name>.tsv: clip, the sample where the words end, the level of the
whole clip in dBFS, speaker, sentence.
"""
import os, sys
import numpy as np
from scipy.signal import resample_poly

hot, folder, name, count, out, people, music = sys.argv[1:]
sys.path.insert(0, hot)
try:
    import piper_tts
except ImportError:
    import piper, piper.config
    sys.modules["piper_tts"], sys.modules["piper_tts.config"] = piper, piper.config
from piper_tts import PiperVoice
from piper_tts.config import SynthesisConfig
import sounds
from sounds import RATE, loud, pick, worn

TELL = dict(
    de=["ruf Thomas an.", "tritt der Besprechung bei.", "schick das an Autark.", "wie viele Termine habe ich morgen?", "stell einen Wecker auf sieben Uhr.",
        "lies mir die letzte Nachricht vor.", "was hat Anna geschrieben?", "buch einen Tisch für vier Personen.", "wann fährt der nächste Zug nach Wien?",
        "fass das Dokument kurz zusammen.", "sag dem Team, dass ich krank bin.", "wie lange brauche ich zum Flughafen?", "leg eine Notiz an.",
        "verschieb das Treffen auf Freitag.", "übersetz das bitte ins Englische."],
    en=["call Thomas.", "join the meeting.", "send this to the manager.", "how many meetings do I have on Friday?", "set a timer for ten minutes.",
        "read me the last message.", "what did Anna write?", "book a table for four people.", "when does the next train to London leave?",
        "summarise the document.", "tell the team that I am sick.", "how long is the drive to the airport?", "make a note.",
        "move the appointment to Monday.", "translate this into German please."])

voice = PiperVoice.load(f"{folder}/v.onnx", include_alignments=True)
german = voice.config.espeak_voice.startswith("de")
words, tell = (sounds.DE, TELL["de"]) if german else (sounds.EN, TELL["en"])
tails = [voice.phonemize(t)[0] for t in tell]
speakers = max(1, voice.config.num_speakers)
lowest = 99 if name == "vctk" else 0  # the net was trained on VCTK's speakers 0 to 98
rng = np.random.default_rng(20261222 + sum(map(ord, name)))
pool = np.fromfile(people, "<i2", count=RATE * 1200).astype(np.float32) / 32768
songs = np.memmap(music, "<i2", mode="r")
os.makedirs(out, exist_ok=True)


def song(size):
    """A part of the music that is not a pause."""
    while True:
        at = int(rng.integers(0, len(songs) - size))
        x = songs[at:at + size].astype(np.float32) / 32768
        if loud(x) > .01:
            return x


def keep(clip, x):
    np.clip(np.round(x * 32768), -32768, 32767).astype("<i2").tofile(f"{out}/{clip}.raw")
    return round(20 * np.log10(loud(x)), 1)


n = 0
with open(f"{out}/{name}.tsv", "w", encoding="utf-8") as about:
    while n < int(count):
        who = int(rng.integers(lowest, speakers)) if speakers > 1 else 0
        which = int(rng.integers(len(tails)))
        head = list(pick(rng, words["hey"]) + pick(rng, [" ", " ", " ", ", "]) + pick(rng, words["name"]))
        how = SynthesisConfig(speaker_id=who if speakers > 1 else None, length_scale=float(rng.uniform(.75, 1.3)),
                              noise_scale=float(rng.uniform(.3, .75)), noise_w_scale=float(rng.uniform(.2, .8)))
        ids = voice.phonemes_to_ids(head + list(pick(rng, [", ", " ", ". "])) + tails[which])
        sound, lengths = voice.phoneme_ids_to_audio(ids, how, include_alignments=True)
        rate = round(voice.config.sample_rate * rng.uniform(.84, 1.2) / 50)  # sounds.py: a smaller or larger person
        said, ends = resample_poly(sound, RATE // 50, rate).astype(np.float32), np.cumsum(lengths) * (RATE // 50) / rate
        end = int(ends[1 + 2 * len(head)])
        if not .35 < (end - ends[1]) / RATE < 1.3:
            continue
        lead = int(RATE * rng.uniform(1.0, 2.5))
        size = max(lead + len(said) + RATE // 2, lead + end + int(2.5 * RATE))  # the take ends 1.5 s after the hit
        full = np.zeros(size, np.float32)
        full[lead:lead + len(said)] = said / loud(said) * .05
        hiss = rng.standard_normal(size) * 10 ** (-75 / 20)
        made = dict(quiet=full + hiss, room=worn(rng, full, pool))
        back = song(size)
        for db in (10, 5):  # the same music, once louder
            made[f"music{db}"] = full + hiss + back / loud(back) * .05 * 10 ** (-db / 20)
        for how_said, x in made.items():
            clip = f"{name}-{n:03d}-{how_said}"
            about.write(f"{clip}\t{lead + end}\t{keep(clip, x)}\t{who}\t{tell[which]}\n")
        n += 1
print(name, n, "sentences, speakers", speakers, flush=True)
