# Hey Autark – Teydra Lab's first own speech AI model

**Hey Autark lets a phone hear its name.** It is a wake word model: it listens for the words "Hey Autark" and notices the
moment somebody has said them. It is the first speech AI model that Teydra Lab has made itself, by Stanislaus Hees. The
[Autark](https://github.com/teydra/OpenAutark) app for Android listens with it, and this folder holds the same file, open
for everyone.

- **Trained from scratch.** Its weights began as random numbers; no finished model was taken and adapted
  ([train.py](https://github.com/teydra/OpenAutark/blob/main/apps/android/hotword/train.py)).
- **Trained on 823,062 clips:** 102,842 of the words, 163,730 of other sentences in the same voices and 556,490 of real
  talk. Computer voices say the words; some clips are joined from a "hey" and an "autark" of real recordings.
- **Made for many accents.** Beside German and English voices it learned from 48 voices of 28 other languages, from Arabic
  to Vietnamese. How well it hears each accent is not measured yet.
- **Runs on the phone, without the internet.** The whole model is one file of 506 KB, and the app runs it in plain Java,
  without an AI library.
- **Open.** The model, the example and the scripts that trained it are under the Apache License 2.0.

In its first measurement it heard 93 % of 360 German test calls, spoken by computer voices in quiet rooms, beside a
television and over music. How often it starts by mistake stands under [How well it hears](#how-well-it-hears), and what
nobody has measured yet under [Limits](#limits).

The model's own page: [stanislaushees.com/modelle/hey-autark](https://stanislaushees.com/modelle/hey-autark/en/)

**Download: [hey_autark.bin](https://github.com/teydra/OpenAutark/raw/main/models/hey-autark/hey_autark.bin)** (506 KB)

| | |
|---|---|
| Version | 23 December 2026 |
| Size | 505,610 bytes, 252,673 weights |
| Input | sound with 16,000 samples a second, 16 bits each, one channel |
| Output | every 20 ms a number from 0 to 1: how likely "Hey Autark" has just ended |
| Work | about 12.6 million multiplications for a second of sound |
| Licence | Apache License 2.0 |
| SHA-256 | `54a53cf3337cfafb03e0816873dc18401400da7781c4376f003b3489e05a9784` |

## Try it

You need Python 3.9 or newer. This fetches the model, the example script and a short recording of a computer voice that
says "Hey Autark, was steht heute an?" (in Windows PowerShell, write `curl.exe` instead of `curl`):

```sh
curl -LO https://github.com/teydra/OpenAutark/raw/main/models/hey-autark/hey_autark.bin
curl -LO https://github.com/teydra/OpenAutark/raw/main/models/hey-autark/hey_autark.py
curl -LO https://github.com/teydra/OpenAutark/raw/main/apps/android/test/phoneuse/hotword/kerstin-1.wav
pip install numpy
python hey_autark.py kerstin-1.wav
```

It prints `Hey Autark at 1.45 s`. For a recording of your own, make a WAV file of the right kind first:

```sh
ffmpeg -i recording.m4a -ar 16000 -ac 1 -c:a pcm_s16le recording.wav
python hey_autark.py recording.wav
```

`--limit 0.56` hears more calls, and more by mistake. `--scores` prints the number for every 20 ms.

The script reads a whole file. For a microphone,
[WordEar.java](https://github.com/teydra/OpenAutark/blob/main/apps/android/app/src/main/java/com/teydralab/autark/android/phoneuse/WordEar.java)
does the same step by step while the sound comes in, in plain Java without a library.

## What it does not do

- It knows only these two words. It writes no text and understands nothing that is said after them.
- It does not know who speaks.
- It sometimes hears the words where nobody said them. In the Autark app a speech recogniser checks the words a second
  time. If a mistake would do harm in your program, add such a check too.

## How well it hears

Measured on 23 December 2026 with the app's own code. The model answers "heard" when its number reaches a limit. The file
carries the limit 0.66; the app uses 0.56 while the phone is locked.

**Calls heard.** 60 German calls by computer voices (Supertonic), each in six surroundings. A call counts as heard from
0.2 seconds before to 0.5 seconds after the end of the words.

| Around the call | Calls | Limit 0.66 | Limit 0.56 |
|---|---|---|---|
| quiet, close | 60 | 88 % | 90 % |
| quiet, in a room | 60 | 93 % | 95 % |
| television, 10 dB quieter than the voice | 60 | 98 % | 97 % |
| television, 5 dB quieter | 60 | 95 % | 98 % |
| music, 10 dB quieter | 60 | 92 % | 93 % |
| music, 5 dB quieter | 60 | 92 % | 93 % |
| **all** | 360 | **93 %** | **94 %** |

**Heard by mistake.**

| Sound | Amount | Limit 0.66 | Limit 0.56 |
|---|---|---|---|
| talk: radio, video, reading | 4.3 hours | 5.6 an hour | 6.8 an hour |
| music | 4.2 hours | 6.6 an hour | 11.3 an hour |
| words that sound alike, such as "Hey Alter" | 120 | 16 | 19 |

The app's second check let none of the mistakes from talk and music through, and one of the words that sound alike. It
also turned away about a third of the calls that the model had heard.

## Limits

- No recording of a person who says "Hey Autark" was used, neither for the training nor for the numbers above. How well
  it hears real people is not measured.
- The numbers are for German calls only. It was also trained on English voices and on the accents of 28 other languages;
  how well it hears those is not measured.
- The numbers are a little better than they would be on sound that is entirely new: the same computer voices helped to
  choose the best step of the training, and the same talk and music set the two limits.
- "Autark" at the end of another sentence can set it off, for example "Das Haus ist völlig autark."
- The limits belong to this file. Another version needs its own.

## The file

Everything is little-endian: the four letters `HA01`, the limit (float), the width 192 (int), the number of blocks 6
(int) and one int per block, the distance between the rows it looks at. Then come the weights, layer by layer: one scale
(float), how many there are (int), and the weights as 16-bit numbers, each to be multiplied by the scale.

The net does not take the sound itself but one row of 40 numbers every 20 ms: how loud each of 40 pitches is, against how
loud it has been lately. It looks back about 1.7 seconds and never ahead. [hey_autark.py](hey_autark.py) shows all of it
in about 60 lines.

How it was trained, with all scripts and the full measurement:
[apps/android/hotword](https://github.com/teydra/OpenAutark/tree/main/apps/android/hotword).

## Licence

Copyright 2026 Stanislaus Hees. Published under Teydra Lab, the sole proprietorship of Meral Anna Hees (Salzburg,
Austria). Model and script are under the [Apache License 2.0](https://github.com/teydra/OpenAutark/blob/main/LICENSE):
you may use, change and pass them on, also in a product you sell. Keep the licence and the credits below with them. The
licence gives no right to the name "Autark" or its logo.

## Credits

None of these recordings, voices or programs is in the model file or in this folder. The model learned from them, or they
helped to choose it.

**The words, and other sentences, in computer voices**

| Source | Licence |
|---|---|
| [Piper voices](https://huggingface.co/rhasspy/piper-voices), made from the recordings in the next rows | see there |
| [Thorsten-Voice](https://github.com/thorstenMueller/Thorsten-Voice) (Thorsten Müller) | CC0 |
| [M-AILABS Speech Dataset](https://github.com/imdatceleste/m-ailabs-dataset), the voices Eva K and Ramona | its own, below |
| [CSTR VCTK Corpus](https://datashare.ed.ac.uk/handle/10283/3443) (University of Edinburgh) | CC BY 4.0 |
| [LibriTTS](https://www.openslr.org/60/) | CC BY 4.0 |
| [Hi-Fi TTS](https://www.openslr.org/109/) (Bakhturina, Lavrukhin, Ginsburg, Zhang), reader 92: the base of 21 of the Piper voices | CC BY 4.0 |
| 48 Piper voices of 28 other languages, for the accents | next table |
| [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) (Kyutai) | CC BY 4.0 |
| 19 [voices of Pocket TTS](https://huggingface.co/kyutai/tts-voices): from VCTK and by Alba MacKenna | CC BY 4.0 |
| the others of these 19: Unmute Voice Donation Project, Voice-Zero (LibriVox), Kyutai | CC0 |
| [Common Voice 17](https://commonvoice.mozilla.org) (Mozilla), German and English: the colour of the voices | CC0 |
| [OpenVoice V2](https://huggingface.co/myshell-ai/OpenVoiceV2) (MyShell): the program that changed the colour | MIT |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) (Supertone): only for the choice and the numbers above | OpenRAIL-M |

**The accents**

| Piper voice | Recordings | Licence |
|---|---|---|
| ar_JO clartts | [ClArTTS](https://huggingface.co/datasets/MBZUAI/ClArTTS) | CC BY 4.0 |
| cy_GB bu_tts | [bu-tts-cy-en](https://huggingface.co/datasets/techiaith/bu-tts-cy-en) (techiaith) | CC BY |
| es_ES sharvard | [Sharvard Corpus](https://datashare.ed.ac.uk/handle/10283/574) | CC BY 3.0 |
| es_ES carlfm | [LibriVox readings by Tux](https://github.com/carlfm01/my-speech-datasets) | public domain |
| es_MX ald | [Ald Mexican Spanish](https://huggingface.co/datasets/rmcpantoja/Ald_Mexican_Spanish_speech_dataset) | Unlicense |
| et_EE news | [Speech Corpus of Estonian News Sentences](https://arxiv.org/abs/2010.02636) | CC BY |
| eu_ES antton, maider | [antton](https://huggingface.co/datasets/itzune/antton-dataset) and [maider](https://huggingface.co/datasets/itzune/maider-dataset) (itzune) | CC BY 4.0 |
| fr_FR siwis | [SIWIS French Speech Synthesis Database](https://datashare.ed.ac.uk/handle/10283/2353) | CC BY 4.0 |
| is_IS talromur | [Talrómur](http://hdl.handle.net/20.500.12537/104) | CC BY 4.0 |
| it_IT serena | [serena-synthetic-it-27h](https://huggingface.co/datasets/committa/serena-synthetic-it-27h) (committa) | CC BY 4.0 |
| pt_BR edresson | [TTS-Portuguese Corpus](https://github.com/Edresson/TTS-Portuguese-Corpus) | CC BY 4.0 |
| ru_RU natasha | SOVA TTS, natasha | CC BY 4.0 |
| uk_UA lada | [opentts-lada](https://huggingface.co/datasets/speech-uk/opentts-lada) | Apache-2.0 |
| vi_VN vais1000 | [VAIS-1000](https://ieee-dataport.org/documents/vais-1000-vietnamese-speech-synthesis-corpus) | CC BY 4.0 |
| the other 33, named in [split.py](https://github.com/teydra/OpenAutark/blob/main/apps/android/hotword/split.py) | see each voice's own card | CC0 |

**Real speech, music, noise and rooms**

| Source | Licence |
|---|---|
| [YODAS](https://huggingface.co/datasets/espnet/yodas) (Li, Takamichi, Saeki, Chen, Shiota, Watanabe): talk from YouTube, and "hey" and "autark" cut out of it; the 106 videos with "autark" are named in [autark.txt](https://github.com/teydra/OpenAutark/blob/main/apps/android/hotword/rig/autark.txt) | videos CC BY 3.0, collection CC BY 4.0 |
| [FLEURS](https://huggingface.co/datasets/google/fleurs) (Google) | CC BY 4.0 |
| [VoxPopuli](https://huggingface.co/datasets/facebook/voxpopuli) (Meta), European Parliament | CC0 |
| [MUSAN](https://www.openslr.org/17/) (Snyder, Chen, Povey), music and noise | CC BY 4.0 for the collection; each file has its own licence, named in MUSAN's LICENSE files |
| [Room Impulse Response and Noise Database](https://www.openslr.org/28/), rooms | Apache-2.0 |

The recording `kerstin-1.wav` above is made with the Piper voice `de_DE-kerstin-medium` (CC0, built on Hi-Fi TTS).

**M-AILABS Speech Dataset**

> Copyright (c) 2017-2019 by the original creators @ M-AILABS
>
> Copyright (c) 2020 I. Celeste Aurora Solak (github.com/i-celeste-aurora)
>
> Redistribution and use in any form, including any commercial use, with or without modification are permitted provided
> that the following conditions are met:
>
> - Redistributions of source data must retain the above copyright notice, this list of conditions and the following
>   disclaimer.
> - Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products
>   derived from this downloaded data, source-code or binary-code without specific prior written permission.
>
> THIS DATA IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
> INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
> SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
> WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
> THIS SOFTWARE and/or DATA, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
