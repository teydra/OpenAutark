# The ear that hears "Hey Autark"

Owns: how `app/src/main/res/raw/hey_autark.bin` is made, what it was made from, and how well it hears. The phone runs it
in `phoneuse/WordEar.java`; nothing here is in the app. The last section is about the second small net, `silero_vad.bin`. Never: sound or voices in the repository beyond the test clips.

Tested on computer voices and recorded reading only. **No person's recording of "Hey Autark" was available**: how well it
hears a real person on a real phone is not measured.

## What it is

One row of 40 numbers every 20 ms (`front.py`; `WordEar` must give the same bytes), a net of 31,233 weights that looks back
about 1.6 s (`train.py`), and one likelihood per row. The mean of the last three rows over the limit in the file: heard.
About 1.5 million multiplications a second while it runs, 61 KB in the app. It knows two words and writes down nothing.

## When it runs

All day, so it should cost next to nothing (23 December 2026). The sound is fetched four times a second instead of a hundred
(`LiveMic.REST_MS`), so the words are heard up to a quarter of a second later. The 40 numbers are made for every row; the net gets
them only while something stands out from the room, and for 0.8 s after (`SoundGate`). When it starts again it first gets the rows
it was spared, so it answers as if it had run on. Any net in this file format fits, whatever its width, depth and limit.

Measured on a PC with the app's own classes. Net runs a minute, 3,000 without the gate; loudness as the RMS of 16-bit samples:

| Room | soft (15; hiss 20) | 60 | loud (300; hiss 600) |
|---|---|---|---|
| steady hiss, like a still room or a fan | 0 | 0 | 2,733 |
| a washing room | 0 | 836 | 2,056 |
| an office | 156 | 1,433 | 2,807 |
| a living room in use | 1,900 | 2,837 | 2,922 |
| somebody reading aloud | – | – | 2,987 to 2,997 |

So it rests in a still room, and hardly ever beside a loud fan or a television. 144 clips of the Windows voices
Hedda, Katja, Stefan and Zira, near and with a room's echo, from 10 dB above to 3 dB below the noise, in hiss and in the three
rooms, 13 scenes at both limits: every clip heard without the gate was heard with it, in the same 64 ms (1,626 at 0.85, 1,691 at
0.7). A row costs 29 µs for the numbers and 53 for the net on that PC. The rooms are DEMAND's (Zenodo 1227121, CC BY-SA 3.0),
used to measure only. Not measured: a phone's battery, and a real voice in a real room.

## How well it hears

Measured with `WordEar` itself at the limit in the file (0.85). "Heard" is one hit from 0.2 s before to 0.5 s after the end of
the words, in the middle about 0.15 s after it. None of these voices was trained on. "In a room" adds echo and other people
talking. The look-alikes are nasty on purpose ("Hey, the dark side", "Hey Alter", "autark" in a sentence).

| Voice | heard, quiet | heard, in a room | look-alikes wrongly heard, quiet | in a room |
|---|---|---|---|---|
| Piper Kerstin, German | 56 of 60 | 53 of 60 | 1 of 60 | 5 of 60 |
| Piper VCTK, English | 90 of 100 | 85 of 100 | 2 of 100 | 3 of 100 |
| Piper LibriTTS, American | 47 of 60 | 42 of 60 | 1 of 60 | 3 of 60 |
| Windows Hedda, Katja, Stefan, German | 106 of 108 | – | 9 of 78 | – |
| Windows Zira, American | 36 of 36 | – | 3 of 24 | – |
| Supertonic, German | 18 of 20 | – | 1 of 30 | – |
| Supertonic, English | 19 of 20 | – | 8 of 30 | – |

People reading aloud without a pause (FLEURS `test`), where every hit is a false one: 7 in 3.2 h of German, 7 in 1.8 h of
English, so between two and four an hour of steady talk. On `dev`, where the limit was chosen: 3 in 2.3 h. 0.9 would have made
it 10 instead of 14 on `test`, and 0.95 5, for 4 and 13 of 100 words fewer heard.

Weak: American English, and English words close to it.

## The limit, and the text check after it

Measured again on 22 December 2026 with `WordEar` and `WakeWord` as they are in the app: 11 hours of speech (German and English,
read and in parliament) and 4 hours of music without the words in it, and 1,800 sentences "Hey Autark, <a command>" in the
three Piper voices that were only used for tests, quiet, in a room, and with music 10 and 5 dB below the voice. "Kept" is
what the text check (`WakeWord.heard`, on the text of the PC's own local model, Parakeet) let through. The commands follow the words without a pause here, which is harder than
the table above.

| Limit | calls heard | calls heard and kept | quiet: heard and kept | wrong reactions per hour of speech | of music | wrong ones kept |
|---|---|---|---|---|---|---|
| 0.85, the file's: the lit phone | 60 % | 47 % | 54 % | 3.8 | 3.5 | 0 |
| 0.7, `WordEar.LOCKED`: the locked phone | 69 % | 57 % | 64 % | 7.6 | 6.7 | 0 |
| 0.5 | 80 % | 65 % | 74 % | 15.3 | 13.4 | 0 |

None kept in 15 hours means fewer than one in four hours, with 95 % certainty. The locked phone takes the lower limit because a
wrong reaction there shows and says nothing. It still sends sound of the room to the hearing, so not the lowest one: four seconds,
and up to three times the two seconds around the supposed name, which lie within them (the second look, below; a text that sounds
near the words also goes to the small model on the PC, 200 letters at most). A miss is still common:
the net knows few voices, and only a larger one, trained on more of them, changes that.

### The second look: a name written down wrong

The hearing does not know the name and often writes something like it ("Hey Ottawa, …", "Aotar, …"). Measured on 23 December
2026 with the same sound at limit 0.5: the text check threw away 267 of the 1,445 calls the net had heard (252 with a text, 15 that came back without any). A text it rejects
that still sounds near the words (`WakeWord.near`, distance 11 at most) is therefore shown to the small model on the PC
(`calls.said` with `unsure`, `spoken-name.ts`): two answers side by side, and only two sure ones (0.6 each) keep the take. A
text with the words never waits for it; without a yes the take goes, as before.

The texts were split into two halves by a fixed rule. Wording and limit were chosen on one, the other was looked at once, at
the end. Five rounds each; "saved" is the average round, "wrong" counts a text with a yes in any round.

| Texts the check rejects | first half | second half | together |
|---|---|---|---|
| real calls, distance up to 11: saved | 59 of 104 | 59 of 102 | 118 of 206 |
| wrong reactions, distance up to 11: wrong | 0 of 30 | 0 of 23 | 0 of 53 |
| wrong reactions, distance 12 and 13, which the app never asks about: wrong | 0 of 20 | 2 of 33 | 2 of 53 |
| made up: talk to other people or from a television that begins alike: wrong | 0 of 32 | 1 of 36 | 1 of 68 |

So about 1,296 of the 1,445 heard calls are kept instead of 1,178 (90 % instead of 82 %). None of 53 still allows about one in
eighteen, with 95 % certainty. The answer takes 1.0 s (the slower of the two; one in twenty over 1.5 s), and only a text near
the words waits for it. These are computer voices again. Text in other than Latin letters has no distance and is never asked about.

How much this helps hangs on who writes the text down: the table is Parakeet's. Of 40 other test calls that the text check took
back on a locked emulator phone (seven languages, run once, nothing chosen on them), 22 were near and only 2 were kept. That
hearing makes ordinary words of the name ("Hey, would you fancy …"), or leaves it out: 18 were not near at all.

So the name's own second and a half is heard once more alone (`WakeCheck.alone`): from 1.5 s before the moment the net heard it
(`MicSource.words`) to that moment, then to 0.3 s and to 0.15 s behind it, until one of the three holds the words. This begins
0.3 s after the name, while the person still speaks. When the first four seconds are complete they go first, and a cut that is
left comes behind them, only if their text does not hold the words. A cut without a voice in it goes nowhere (all 120 cuts of the
40 calls have one), nor does any after the take was dropped. Only the person's own plan hears them, with a login the phone already
holds and within two seconds (`PlanHearing.soon`); where that is not to be had, everything is as it was without them.

One cut takes about a third of a second (measured from a PC). They brought back 28 of those 40. A cut only says that the words were
there, not where the request begins, so the text then stays whole, a wrong name included: cutting at a guess took words off 6 of 378
requests that began without a name ("Call Clara, no wait, Thomas"). The PC's model read each of the 28 three times: 67 of 84 readings
were right, 10 asked back, 7 waited for more words, none did a wrong thing. Of 219 wrong wakes from the 15 hours of speech and music,
each heard in all three cuts, none was written down as the words; that still allows about one in seventy, with 95 % certainty.
German and English only there, and computer voices for the calls.

## Made from

| What | Used for | Licence |
|---|---|---|
| Piper voice `de_DE-thorsten-medium` | training | CC0 |
| Piper voice `de_DE-thorsten_emotional-medium` | training | CC0 |
| Piper voices `de_DE-eva_k-x_low`, `de_DE-ramona-low` (M-AILABS) | training | M-AILABS licence, below |
| Piper voice `en_GB-vctk-medium`, speakers 0–98 | training; speakers from 99 on only for the test | CC BY 4.0 (CSTR VCTK Corpus, University of Edinburgh) |
| FLEURS German and English, `train` (Google) | training: speech that is not the words | CC BY 4.0 |
| FLEURS `dev` / `test` | the limit / the false alarms above | CC BY 4.0 |
| Piper voice `de_DE-kerstin-medium` | test only | CC0 |
| Piper voice `en_US-libritts-high` | test only | CC BY 4.0 (LibriTTS) |
| Windows voices, Supertonic 3 (another engine) | test only, no sound of them is kept here | – |

Piper itself (GPL-3.0-or-later) and espeak-ng only spoke the sentences; no part of them is in the app or in this repository.

M-AILABS: Copyright (c) 2017-2019 by the original creators @ M-AILABS, (c) 2020 I. Celeste Aurora Solak. Redistribution and
use in any form, including any commercial use, with or without modification are permitted provided that the source keeps this
notice, and nobody uses their names to endorse a product
(<https://github.com/imdatceleste/m-ailabs-dataset/blob/master/README.md>). Neither a voice nor a recording is redistributed here.

## Making it again

Python 3.12 on Linux with `numpy scipy torch onnxruntime piper-tts`, two threads, about two hours. A voice folder holds Piper's
`v.onnx` and `v.onnx.json` (<https://huggingface.co/rhasspy/piper-voices>), `data` starts empty.

```sh
F=https://huggingface.co/datasets/google/fleurs/resolve/main/data
for l in de:de_de en:en_us; do # pool-*.npy: people talking, mixed behind the voices
  curl -sSfL $F/${l#*:}/audio/dev.tar.gz | python sounds.py speech data dev-${l%:*} 1 pool-${l%:*}.npy
  curl -sSfL $F/${l#*:}/audio/train.tar.gz | python sounds.py speech data train-${l%:*} 1
done
say() { python sounds.py say voices/$1 $1 $2 data pool-$4.npy && python sounds.py near voices/$1 $1 $3 data pool-$4.npy; }
say thorsten 450 350 de; say eva_k 600 350 de; say ramona 700 350 de; say thorsten_emotional 700 350 de
say kerstin 150 100 de; say vctk 2600 800 en
python train.py data 6000 hey_autark.bin 2
```

`train.py` prints hits and false alarms of the held-out voices every 1,000 steps. The limit is the float at byte 4 of the file;
it was chosen on FLEURS `dev`, never on `test`. Then `test/phoneuse/WordEarTest.java` (in `test.ps1`) checks the file with the app's
own code on twelve clips of voices it was not trained on.

## The word that ends a dictation

"Mission complete", the same in every language (`END_WORD` in `shared/model/call-spoken.ts`; chosen 22.12.2026). The PC compares the last
words of what the recognizer wrote with it by sound (`ended`, `runtime/calls/spoken-words.ts` in apps/desktop).

By chance: in 1.46 billion words of film subtitles in nine languages it stands 35 times, none in 226 million German words, 34 in 335 million
English ones, 8 of them as a line of its own. In 20 hours of other people's speech (VoxPopuli, German and English, 21,186 sentences as
three recognizers wrote them) nothing ended a dictation wrongly; nine sentences would have been put to the helper model. The candidates at the same limit (12), found at
the end of a running sentence / said alone, and wrong endings per 10 hours:

| | German found | wrong | English found | wrong |
|---|---|---|---|---|
| **mission complete** | 69 / 77 % | 0 | 99 / 100 % | 0 |
| basta finito | 77 / 81 % | 0 | 85 / 84 % | 0 |
| presto | 90 / 92 % | 874 | 96 / 98 % | 1,142 |
| touchdown | 90 / 88 % | 832 | 99 / 98 % | 743 |
| finito | 95 / 93 % | 907 | 97 / 93 % | 835 |

The app's own rule is narrower: a bent form begins with m or n, and in two words each has to sound like its own half ("Mischen komplett" does,
"the meeting complete" and "meine Meinung komplett" do not; off only as a whole, they ended a dictation). With it the word is found in 60 / 74 % in
German and 95 / 96 % in English, computer voices, quiet and with music, heard by Whisper, Parakeet, Canary and, in German, FastConformer. Another
26 % of the German running ones are put to the helper model. A miss sends nothing: the phone goes on listening, so the word can be said again, and
the misheard try is left out of what is sent. "Mark the mission complete." still ends a dictation.

## When the person stops speaking

After "Hey Autark" a pause makes the phone act. Until 22.12.2026 a pause was sound below a loudness, so beside a fan or a television
there often was none. Now `phoneuse/VoiceEar.java` runs Silero VAD 6.3 (MIT, `res/raw/silero_vad.bin`, 486 KB, about 21 million
multiplications a second, only while such a take runs): a voice, and at least a fifth as loud as the person's loudest lately.

Measured on 200 takes per language (Piper voices, a sentence with a pause after it, the noise that many dB below the voice): how many
pauses in 100 were found within 6 s, and in brackets how many takes had one too early, inside the sentence.

| | quiet | fan −12 | fan −6 | music −12 | music −6 | television −12 | television −6 |
|---|---|---|---|---|---|---|---|
| German, loudness | 90 (6) | 60 | 30 | 63 | 32 | 68 | 34 |
| German, `VoiceEar` | 91 (6) | 91 | 91 | 90 | 86 | 94 | 39 |
| English, loudness | 87 (12) | 63 | 32 | 64 | 40 | 78 | 55 |
| English, `VoiceEar` | 80 (18) | 81 | 82 | 82 | 84 | 94 | 64 |

So a television nearly as loud as the person still hides the pause, and an English sentence with a soft end gets one too early a
little more often; too early costs one more look, the phone listens on. `silero.py` writes the file from the published one;
`test/phoneuse/VoiceEarTest.java` checks the app's code against the published net's own numbers (`voice.txt`).
