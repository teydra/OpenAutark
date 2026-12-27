# The ear that hears "Hey Autark"

Owns: how `app/src/main/res/raw/hey_autark.bin` is made, what it was made from, and how well it hears. The phone runs it
in `phoneuse/WordEar.java`; nothing here is in the app. "Only with a voice" and the last section are about the second small net, `silero_vad.bin`. Never: sound or voices in the repository beyond the test clips.

**The net in the app is a snapshot of 23 December 2026**: the training goes on, and this one was measured small, against the net
before it. **No person's recording of "Hey Autark" was available.** All calls below are computer voices; how well it hears a real
person on a real phone is not measured. "A real voice" below says how to find out.

## What it is

One row of 40 numbers every 20 ms (`front.py`; `WordEar` must give the same bytes), a net of 252,673 weights that looks back
about 1.7 s (`train.py`), and one likelihood per row. The mean of the last three rows over the limit in the file: heard.
About 12.6 million multiplications a second and 506 KB in the app; the net before had 30,529 weights, 1.5 million and 61 KB.
For an hour of sound the computer that measured it needs 22 s of one core, for the net before 4 s; on a phone that is not
measured. It knows two words and writes down nothing.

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

### The rest: a phone nobody is at

Listening day and night took 1 to 1.2 % of the battery an hour on the owner's phone with its screen off, 0.2 % without it (25.12.2026).
So a dark phone listens on for 30 minutes after somebody was last there, and then rests (`WakeRest`): the microphone is closed, the
motion sensors are off, and "Hey Autark" has no alarm and no wake lock of its own. **In a rest it hears nothing, and only turning the
screen on ends it.** That is on purpose: whoever wants to be heard presses the power button, and always knows whether it listens. The
time is fixed, on the charger too; the bubble's settings only name it.

While it still listens, the 30 minutes start anew when the phone is moved, carried or shaken where it has the sensors for it
(`WakeSense`: Android's wake-up tilt sensor and its significant motion, which work while the processor sleeps, and the acceleration
sensor), when the words were heard, and during a call or a take of Autark's. Sound in the room is nobody, and so are music, another
app's recording and the charger. Autark working for the PC counts only where it turns the screen on.

The time is the clock's, which goes on while the processor sleeps. Whether the screen is on is read at each look and not only told by
its event, and during a rest there is a look every 10 s that the processor is awake anyway: a missed broadcast does not leave the phone
deaf. The power button brings it back at once, also with a press so short that the screen is dark again before the next look. The log
says which sensors the phone gave.
Words the phone kept because no PC was there (`LaterTake`) are no reason to end a rest or to look for the PC in it: they only become
entries that the person sends or deletes by hand (or, with no room for an entry, a recording in the draft), and whoever does that has
the phone in hand, which ends the rest.
The phone's log has a line when a rest begins and one when it ends: why, how long, and how much of it the processor slept. A rest also
ends, with its line, when none is due any more: "Hey Autark" switched off, no company linked, or the service gone.

Not measured yet: what the rest takes from the battery on a real phone.

## How well it hears

Both nets heard the same sounds, through the app's own `WordEar`, `WakeCheck` and `WakeWord` (`Ear.java`), each at its own limits.
"Heard" is a hit from 0.2 s before to 0.5 s after the end of the words. "Kept" is what the text check (`WakeWord.heard`, on the text
of the PC's own model, Parakeet) let through.
The 360 calls are 60 German ones by Supertonic, each in 6 surroundings. Each cell: heard / heard and kept.

| Around the call | Calls | Lit phone: net before | Lit phone: this net | Locked phone: net before | Locked phone: this net |
|---|---|---|---|---|---|
| quiet, close | 60 | 78 % / 75 % | 88 % / 85 % | 85 % / 83 % | 90 % / 87 % |
| quiet, in a room | 60 | 75 % / 68 % | 93 % / 83 % | 83 % / 77 % | 95 % / 87 % |
| television 10 dB below | 60 | 67 % / 25 % | 98 % / 43 % | 75 % / 32 % | 97 % / 40 % |
| television 5 dB below | 60 | 58 % / 22 % | 95 % / 28 % | 65 % / 22 % | 98 % / 30 % |
| music 10 dB below | 60 | 63 % / 48 % | 92 % / 68 % | 77 % / 58 % | 93 % / 68 % |
| music 5 dB below | 60 | 55 % / 33 % | 92 % / 53 % | 68 % / 42 % | 93 % / 55 % |
| **all** | 360 | 66 % / 45 % | 93 % / 60 % | 76 % / 52 % | 94 % / 61 % |

Wrong reactions an hour, by the ear alone / after the text check:

| Sound | Hours | Lit phone: net before | Lit phone: this net | Locked phone: net before | Locked phone: this net |
|---|---|---|---|---|---|
| talk (radio, video, reading) | 4.3 | 4.0 / 0.0 | 5.6 / 0.0 | 5.9 / 0.0 | 6.8 / 0.0 |
| music | 4.2 | 5.6 / 0.0 | 6.6 / 0.0 | 9.9 / 0.0 | 11.3 / 0.0 |

Of 120 look-alikes ("Hey Alter", "völlig autark" and the like) the ear took 13 with the net before and 16 with this one on the lit phone, 18 and 19 on the locked one; the text check then let 0 and 1, 0 and 1 through.

What this small measurement leaves open:

- The voices (Supertonic) trained no net, but by them, among others, the training picked its best step. That flatters the new net a little.
- It is German only. English calls and calls with an accent come with the whole measurement.
- The test that `split.py` keeps closed (other engines, other people, and real people saying another word) is opened once, for the
  finished net, not for a snapshot.

## The limit

0.66 in the file, for the lit phone, and 0.56 on the locked one (`WordEar.LOCKED`). The net before had 0.85 and
0.70. A limit says nothing across nets, so both were chosen anew: the lowest at which `measure.py limits` counts no more wrong
reactions than for the net before at its own limit, on the talk and music of the table above. The app's own code, which made the
table, counts a little more of them for this net. That talk and music chose the limits, so they are no test of their own.

## Only with a voice

On a real phone in a still room a soft hiss or a breath out was enough to start it, though nobody spoke (23 December 2026). The phone
vibrated, and only then the text check found no words. The net was hardly taught such sounds, and it sets every sound against the room, so
in a still one a small sound counts as much as a loud one elsewhere. Since then a hit alone starts nothing: before anything vibrates,
`VoiceGate` lets the second net (`VoiceEar`) hear the last two seconds, which it keeps in memory. Of these only the newest 24 blocks of
32 ms count, the 0.8 s of the words themselves (25 December 2026). A hit counts when one of these holds:

- at least 5 of the 24 are likely to 0.4 or more to be a voice;
- at least 6 are likely to 0.15 or more, a trace of a voice as in a whisper, and the net of the words is sure to 0.7 or more;
- the net of the words is sure to 0.9 or more.

Else the listener goes on as if nothing had been, without closing the microphone, and asks again with every block as long as the net stays
sure, so a call right behind a breath is heard. The phone's log then says `Hey Autark: a hit let go, there was no voice in it`, nothing more.
A phone that cannot load the second net listens as before.

The first rule (23 December) took 8 of all 62 blocks at 0.15, so a cough or a voiced breath up to two seconds before was enough. 32 hours
of quiet sounds showed how much still came through: public recordings (mostly Coswara and FSD50K), softly laid into still rooms, with nobody
calling. Wrong starts in them, counted with the app's own classes (what comes within 4 seconds is one start):

| Sound | Hours | Locked phone (0.56): first rule → now | Lit phone (0.66): first rule → now |
|---|---|---|---|
| breathing | 8 | 29 → **12** | 18 → **9** |
| coughs | 4 | 14 → **10** | 12 → **8** |
| rooms | 4 | 6 → **5** | 3 → **3** |
| the phone being handled* | 6 | 2 → **1** | 2 → **1** |
| other small sounds* | 4 | 1 → **0** | 0 → **0** |
| hiss* | 6 | 0 → 0 | 0 → 0 |
| **all**, 32 hours | | **52 → 28** | **35 → 21** |

\* These three say almost nothing (found on 26 December 2026): the script that laid the sounds into the rooms had saved the handling, the small
sounds, the hiss and the breaths of FSD50K as silence. What was left there are the room and the people in it. The table holds for the breaths and coughs of Coswara.

Without any gate there were 89 on the locked phone and 60 on the lit one. That is far more than a day at home gives: these hours hold little but such
sounds. Soft calls did not pay for it. Of 37 calls laid into the quiet of the owner's phone, the same classes hear, locked, 30 with the first rule and 30 now
where a call is 5 dB louder than the room, 19 and 20 where it is as loud as the room, 1 and 1 where it is 5 dB softer.

The table the first rule was made with, 7.6 hours of other sounds and louder calls. Hits, without the gate → with it:

| Sound | Tries | Lit phone (0.66) | Locked phone (0.56) |
|---|---|---|---|
| calls of a live AI voice, through the air into a microphone: 16 accents, whispering, yawning, a child | 68 | 54 → **54** | 55 → **55** |
| the owner's own calls on his phone | four recordings | 49 → **49** | 47 → **47** |
| the 68 calls with every trace of a voice computed out, a whisper at its worst | 68 | 56 → **50** | 59 → **53** |
| breathing | 270 | 3 → **0** | 4 → **0** |
| hiss, recorded and generated | 240 | 3 → **0** | 5 → **0** |
| sighs | 180 | 0 → 0 | 3 → **1** |
| coughs, sneezes | 135 | 2 → **1** | 2 → **1** |
| chewing | 60 | 1 → **0** | 1 → **0** |
| gasps, cloth, tearing, crumpling, typing, tapping, steps, zips, water, wind, machines | 945 | 0 → 0 | 0 → 0 |
| breaths, hisses, sighs, gasps, coughs, sneezes and chewing once more: slower and faster, softer | 1,260 | 4 → **1** | 7 → **2** |
| the quiet of the owner's phone, from half as loud to 32 times | 7 | 0 → 0 | 0 → 0 |
| **all that is no call**, 7.6 hours | | **13 → 2** | **22 → 4** |

The second numbers here are reckoned from what the voice net had said of every block at each hit, written down on 23 December, not from the sounds
once more. For the first rule that way gives 3 and 8 wrong starts, the app itself had counted 3 and 7. The first rule kept one of the voiceless calls
more, 51 and 54. A call through the air or of the owner's is heard at the same block as before; of the voiceless ones 8 of 53 come one or two blocks of
64 ms later on the locked phone.

The rule was chosen on one half of the calls and of all these hours, every version of a recording in the same half, and then looked at on the other, on the locked
phone: quiet sounds 28 → 14 and 25 → 13 (first rule → now), other sounds 6 → 4 and 2 → 0, no call lost and one voiceless one. It does not hang on
one exact number: with its neighbours 26 to 30 of the quiet sounds are left in this reckoning instead of 27, but 20 blocks instead of 24 lose three voiceless calls more,
and 32 leave 35 sounds. What still starts the phone mostly has a voice in it: a cough, a sneeze, a sigh with a tone. The text check behind takes those back,
as before.

All these numbers belong to this net. Another net is sure in another way: for one that was only tried, the rule let more through on the lit phone than the
first one had, 28 instead of 23. So with a new net the 0.7, the 0.9 and both limits are measured again, with these tables, before it goes into the app.

Would a lower limit now pay? At 0.60 on the lit phone the 68 calls give 55 instead of 54, but 4 wrong starts are left instead of 2, and 23 instead
of 21 of the quiet sounds. So the limits stay: what the net does not know it does not know at 0.60 either.

It costs nothing between hits. The look itself takes time: on two PCs 60 to 140 ms for the two seconds, 2 for each further block, and up to 430
where the net was fetched and run for the very first time. A listener ends with the call it hears, so nearly every hit is its first. The net is
therefore fetched with the listener's first sound and runs over two seconds of silence, a block at a time, before a hit comes. The phone vibrates
that much later, and the take knows by how much (`MicSource.late`): its ear expects the motor's hum there, else soft words behind it would count
as a pause. The microphone's own buffer holds two seconds; a look longer than about 1.7 would lose sound. How long it takes on a phone nobody has
measured yet: the phone's log says it at every hit that needs one, `Hey Autark: the look for a voice took 123 ms, first` (the listener's first
look, or `later`).

The calls and sounds of this second table lay over the quiet of a real phone, at a loudness of 120, 500 and 2,000 (RMS of 16-bit samples; 60 and 250 for the slower
and faster ones). The sounds are 570 clips of FSD50K (Zenodo 4060432) under CC0 or CC BY, used to measure only; the one hiss in the tests is
CC0. Not measured: a real person's whisper, breath by breath beside the phone, and the time on a phone.

## Not certain: looked at first

A cough has a voice in it, and so has talk that sounds like the words: the gate above lets both through. The phone then vibrated, showed
itself and folded away again once the text check found no words. "Autark" alone, said beside the phone, was enough too. Since 26 December 2026
the phone answers at once only when the ear is certain: the net at 0.93 or more, together with a voice (`VoiceGate.CERTAIN`). Any other hit is
looked at first (`WakeProof`), and until that has found a call nobody sees or feels anything. The microphone runs on meanwhile, and the take begins
where it would have begun, so nothing said is lost. When the net becomes certain during the look, the phone answers there and then.

The look asks what the text check asks, only earlier, and ends with the first answer:

1. Only the words themselves, cut out of the sound in three lengths: are they written down as "Hey Autark"? Then it was a call, and the look is over.
2. The first seconds as one text: do they hold the words? Near them ("Hey Ottawa, …"), the small model on the PC is asked, as before.
3. All that was said up to a pause of 0.7 s, 3.5 s at most: the PC judges whether it was meant for Autark. A clear no: nothing
   happens. In doubt it counts only when one of the texts is near the words, greeting included, and the take stays in doubt: nothing is
   sent or called until the PC is sure. The same when no PC answers in time. A very soft call loses its consonants or its "Hey", so two
   more texts count as near: only the tune of the words ("Nie auf."), and the bare name when more than one cut had something before it.

Without that clear no, a hit is let go only when all three cuts were heard. On a slow network one may get no answer, or no time: then the take starts
in doubt and hears it itself, because the first seconds alone kept 60 % of the calls, and 79 % with the cuts (table further down).

A take in doubt keeps what the look has heard, so no cut is heard twice, and "Autark" without its greeting does not end the doubt. When neither a
PC nor a plan is in reach, the phone wakes as before and the take checks itself.

After 8 s of a look nobody is asked any more; the one answer still under way has 5 s at most, so a look ends within about 13 s. Several hits during
one look wait for their own, each with all that was said since; 12 s behind its hit the asking ends for those too, because the listener keeps
20 s of sound.

For these hits the name without its "Hey" does not count by itself: "Autark" and nothing behind it is let go, "Autark, ruf Thomas an" goes to the PC. "Hey Alter"
is no call either (`WakeWord.called`, `bare`). The text of a take that has begun is read as before. With no PC and no plan to ask, every hit counts as it did before.
The phone's log counts them: `3 looked at first, 2 of them no call`.

Starts of today's ear on the same recordings, before → those the phone still answers at once; the rest is looked at first:

| Sound | Locked phone (0.56) | Lit phone (0.66) |
|---|---|---|
| talk, 1.7 hours | 18 → **4** | 14 → **4** |
| music, 4.2 hours | 19 → **1** | 14 → **1** |
| breaths and coughs, the 334 pieces of the 32 hours above, each counted by itself | 24 → **4** | 21 → **4** |
| "Autark" alone, 15 voices at three loudnesses | 14 → **2** | 11 → **2** |
| "Hey Alter", the same way | 29 → **4** | 29 → **4** |
| 400 names and words that sound like it | 34 → **7** | 23 → **7** |
| "Hey Autark", the same way | 45 → 45 | 45 → 45 |
| 237 calls in a quiet room | 211 → 202 | 206 → 202 |
| the same calls in a room that echoes | 86 → 10 | 70 → 10 |
| 37 soft calls at three rooms and four loudnesses, 444 tries | 309 → 238 | 304 → 238 |

So in talk and music the phone answers a wrong hit at once 0.8 times an hour instead of 6.2 (locked). The ear hears every call it heard before: the limits and
the gate are the same. A call that is far away or very soft is answered later, by the time the look takes.

What the look then finds, by the texts of 445 hits written down earlier (the net at 0.58, a recognizer on a PC):

| Hits | Taken as a call by the text, before → now | Near the words, the PC is asked | The PC judges the whole | Let go |
|---|---|---|---|---|
| 139 calls, quiet and in a room | 135 → 135 | 4 → 4 | 0 | 0 |
| 283 calls over a television or music | 169 → 167 | 38 → 37 | 55 | 24 |
| 23 names and words that sound like it | 1 → 1 | 16 → 16 | 6 | 0 |

The two calls that lose their proof were written down as the bare name. Of the 79 in the last two columns 76 were thrown away before as well, so up to 3 of the 283
over a television or music can be lost now. The text check alone kept none of the talk and music hits in the 8.5 hours
of the table further up, and one of the 150 of another count, over 18.3 hours of talk.

The wrong hits of the first table went through the look itself, with a recognizer on a PC and a judge that is never sure (27 December 2026): the worst case with a PC
in reach. None was taken for a clear call; those that still start do so in doubt, where nothing is sent or called. All starts of the locked phone, before → now:

| Sound | German recognizer | English recognizer |
|---|---|---|
| talk, 1.7 hours | 18 → 14 | 18 → 14 |
| music, 4.2 hours | 19 → 5 | 19 → 12 |
| breaths and coughs, 334 pieces | 24 → 5 | 24 → 11 |

So talk and music together go from 6.2 starts an hour to 3.2, or 4.4 with the English recognizer, and nearer to 0.8 the more often the PC says a clear no. How often
it does is not counted. Talk gains least: one cut that sounds a little like the name is enough for a start in doubt.

The soft calls went through it the same way, with the German recognizer. Of the 309 the locked phone's ear hears, 238 are answered at once, 48 after the look because
the words were read, and 23 in doubt; none is lost. Before, 4 of those in doubt counted as certain and one that is certain now did not: the 4 were written down as the
bare name. When the PC says a clear no to every one it is asked about, 22 of the 309 show nothing at all; before, 20 of the 71 looked at folded away again.

The small recognizer (Canary 180M, the English one of the table), set to German, loses a few: 238 at once, 44 after the look, 22 in doubt, and 5 show nothing although
the PC is only unsure; before, these 5 started in doubt. With a clear no 27 show nothing, where 27 folded away before. For 4 of the 5 it wrote nothing but single
letters. Taking such a text as not heard would keep those 4, and would start the phone at 4 more of the 24 breaths and coughs (15 instead of 11); neither the net's
score nor the voice in the sound tells the two apart. So it stays as it is: a very soft call can be said again, a breath must not start the phone.

0.93 was chosen on these recordings, so they are no test of it; each half of them taken by itself gives the same value (at 0.90, 5 of the 45 "Autark" alone would be answered
at once instead of 2, one of which stands right at the limit: 0.929 in one run, just over it in another; at 0.95, 18 more soft calls would have to be looked at first). It belongs to this net, like the numbers above.

What it costs: a hit at 0.93 or more waits for the look for a voice too, 60 to 140 ms on two PCs; before, 0.9 was enough without one. And the sound of a hit that is
no call goes to the recognizer while the phone shows nothing; before, it went there as well, and the phone had vibrated. Not measured: how long a look takes on a phone, a real
person's whisper, and a real day with it.

## Soft calls

The net sets every sound against the room around it, so in a quiet room it knows a very soft call. The word check behind it asked for a
fixed loudness: `SpokenAudio.voicedSpan` finds nobody below -48 dBFS. So the phone started, heard no voice and folded away again
(24 December 2026). Since then a take that began with a soft call is made louder from its first sample on (`Lift`), by as much as the call
lacked to -34 dBFS, 30 dB at most. The net, its two gates and the limits hear the sound as it is, so nothing starts more often, and a
call of ordinary loudness is not touched at all.

37 calls of the owner, played softer and softer into even noise, with the app's own classes and the locked phone's limit. The last column says
in how many of the starts the word check got a voice to look at, before → with the lift:

| Room | Call | Started | With a voice |
|---|---|---|---|
| -54 dBFS | -24 dBFS | 36 | 36 → 36 |
| -54 | -44 | 34 | 34 → 34 |
| -66 | -46 | 36 | 30 → **36** |
| -66 | -56 | 32 | 0 → **32** |
| -78 | -48 | 36 | 15 → **36** |
| -78 | -58 | 34 | 0 → **34** |
| -78 | -68 | 30 | 0 → **30** |
| -90 | -70 | 34 | 0 → **34** |
| -90 | -80 | 17 | 0 → **5** |

A voice is not yet a name: a recognizer has to write it. 45 calls of computer voices, read by Parakeet TDT 0.6b v3, kept by the word check
before → with the lift. In brackets those that were only near the name, about which the phone asks the PC:

| Call | Room -78 dBFS | Room -66 dBFS |
|---|---|---|
| -30 dBFS | 44 → 44 | 42 → 42 (2) |
| -50 | 1 → **43** (1) | 0 → **38** (4) |
| -55 | 0 → **41** (3) | 0 → **25** (14) |
| -60 | 0 → **39** (5) | 0 → **12** (14) |
| -65 | 0 → **35** (8) | 0 → **0** (1) |

So what is left to lose is no matter of loudness any more but of the room: a call less than about 10 dB above it is started for, and not
understood.

A soft sigh is louder behind the listener now too. Two sighs, a cough, a sneeze and a whispered sentence, at three speeds and six loudnesses
from -61 to -24 dBFS, played 720 times into both rooms: 164 started, the same number with the lift and without, and the word check kept none of
them either way. The whispered sentence, no name in it, counted as near the name 55 times instead of 39, and then the PC is asked.

The lift follows the person, by the fifth loudest 32 ms of the last second and a half. When he speaks up it goes at once. It comes back by 2 dB in
a second of sound, and only for sound that is within 6 dB of his call and stands out of the room as `voicedSpan` asks it. Without the first
condition a television grew as loud as him and his turn did not end. Without the second an even room, climbing by itself in a long pause,
passed for a voice. While the phone itself speaks the lift stays as it is.

Not measured: a real person's soft voice across a room, and a television other than a made one.
## A real voice

Nothing of this leaves the person's own PC. About ten minutes:

1. The phone lies where it usually lies. Any recorder app, one recording each: half a metre away; two metres; across the room;
   half a metre with the television on; in bed, quietly.
2. In each one "Hey Autark" 20 times with about 4 seconds of quiet between them, said as it comes, not like a reader. Half of
   them with a request right behind ("Hey Autark, wie spät ist es?").
3. One more recording: 20 minutes of ordinary talk without the words.
4. Each becomes raw sound, and the app's own ear counts:

```sh
ffmpeg -i near.m4a -ac 1 -ar 16000 -f s16le near.raw
javac -encoding UTF-8 -d classes -sourcepath ../app/src/main/java Ear.java
java -cp classes com.teydralab.autark.android.phoneuse.Ear stream ../app/src/main/res/raw/hey_autark.bin 2500 2500 near.raw takes | grep -c ^raw
```

20 is every call. Fewer: the rest was missed. In the recording without the words every line is a wrong reaction. `measure.py limit`
writes the same net at another limit. Afterwards the recordings are deleted, unless the person wants to keep them for the next net.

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

So the name's own second and a half is heard once more alone (`WakeCheck.alone`), in up to three cuts around the moment the net
heard it (`MicSource.words`): from 1.5 s before that moment to it, from 1.25 s before to 0.15 s behind it, and from 1 s before to
it, until one of them holds the words. Where a television talks before the name, the later beginnings leave it out. This starts
0.15 s after the name, while the person still speaks. When the first four seconds are complete they go first, and a cut that is
left comes behind them, only if their text does not hold the words. A cut without a voice in it goes nowhere, nor does any after
the take was dropped. The person's own plan hears them from the phone, with a login it already holds, else the PC with whatever
hears there, both together within two seconds (`NameHearer`); the PC's small model, which nobody chose, does not count. A PC
that hears by itself puts its model away after five minutes without use, and the first cut after that comes back too late. It is
asked once more behind the first four seconds, when the model is there.

Beside it one rule for texts: what begins with "you" is never the name by its sound, and "your" only very near it (`SOUND_YOUR`).
"You talk" sounds almost like the name, and on the sound that chose the rule 33 texts of wrong reactions that got through began so,
and one of a call.

Cuts and rule were chosen on other voices and other sound (457 calls and 528 wrong reactions in German, English and more) and then
heard once with the calls and hours of the first table above (net 0.66 lit, 0.56 locked):

| | First four seconds only | First cuts (to 0, 0.3 s, 0.15 s) | These cuts and the rule |
|---|---|---|---|
| **Parakeet**, 360 calls: heard and kept, lit / locked | 60 % / 61 % | 76 % / 78 % | **79 % / 80 %** |
| television 5 dB below, lit / locked | 28 % / 30 % | 55 % / 57 % | **62 % / 62 %** |
| wrong reactions kept, lit / locked | 0 of 52 / 0 of 77 | 0 of 52 / 0 of 77 | **1 of 52 / 1 of 77** |
| **The plan**, 60 of these calls that the net heard: kept | 49 | 53 | **54** |
| wrong reactions kept | 0 of 20 | 0 of 20 | 0 of 20 |
| **The plan**, the 40 calls of the locked emulator that were lost: kept | 0 | 24 | **26** |
| 219 wrong reactions from 15 hours of speech and music: kept | 0 | 0 | 0 |

The Parakeet rows are counted on all 668 takes, with the same model file in sherpa-onnx's Python package. A first count on a random
458 of them had shown 80 % / 81 %, and 70 % / 71 % with the television. The way over the PC (`NameHearer`) ran on 23.12.2026 with a
real headless PC that hears with Parakeet, on Linux and on Windows: of 108 calls the net had heard, 86 and 87 were kept (television
5 dB below: 7 and 8 of 18), of 150 wrong reactions 1 each, and of 1,345 cuts none stayed without an answer (half within 0.15 s).
Right after a start the PC first loads the model, as it does after five quiet minutes. Eight fresh starts on each system: all 16
calls were kept, after 1.4 s on Linux and 3.2 s on Windows, where the first question ran out of time and the second was answered.
The wrong one in the table is "Hell oder K?", heard in read German; the locked net has 77 wrong reactions in the 8.5 hours, so it is
this one in that time. Of 19 look-alikes 3 are kept instead of 1. With the plan the new cuts gain little over the first ones: one
call in 60 is no proof.

One cut takes about a third of a second (measured from a PC). A cut only says that the words were there, not where the request
begins, so the text then stays whole, a wrong name included: cutting at a guess took words off 6 of 378 requests that began without
a name ("Call Clara, no wait, Thomas"). With the first cuts the PC's model read 28 such texts three times each: 67 of 84 readings
were right, 10 asked back, 7 waited for more words, none did a wrong thing. All calls here are computer voices.

### Once more, without the name

After "I did not understand that." the phone listens for 8 seconds more, once in a turn, and nobody has to say the name again. Others
may be talking there, so the PC is first asked whether the words go on with that line (`calls.said` with `after`, `spoken-after.ts`):
two answers side by side, and only two sure ones (0.9 each) let them count. The question knows none of the person's chats and tasks,
so words count as well when the reading is sure (0.95) of a chat or a task they name. Else the turn ends without a word and keeps
nothing. After a question back ("Call whom?") the question stays open and nobody is asked: only an answer to it counts.

Measured on 23 December 2026 with computer voices, half of them with noise or a second voice behind, English and German: of 40
requests said after that line 35 were taken (likely 74 to 95 %), of 80 lines of everyday talk and films 4. The answer takes 1.5 s in
the middle, one in ten over 2.6 s, beside the reading and not after it. The same question after "Sent." and "Stopped." took under half
of the requests, so there the phone does not listen on. Of 54 more requests, written and not spoken, most to a chat or a task, the
question alone took 30 and together with the reading 47, and of all 124 unrelated lines still 4. Missed is mostly what names nobody
("Somebody should order paper"); taken by mistake is "Do you know if Clara is free?" said to somebody else, when an agent is called
Clara. How often others speak in those 8 seconds is not measured.

## Made from

`split.py` says which voice, person, room and hour of sound trains the net, which chooses its limit, and which only tests it. It
was written before the first training, and no source is in two of the three.

| What | Used for | Licence |
|---|---|---|
| Piper voices `de_DE-thorsten-medium`, `de_DE-thorsten_emotional-medium` | training | CC0 |
| Piper voices `de_DE-eva_k-x_low`, `de_DE-ramona-low` (M-AILABS) | training | M-AILABS licence, below |
| Piper voice `en_GB-vctk-medium`, speakers 0–98; from 99 on only for tests | training | CC BY 4.0 (CSTR VCTK Corpus, University of Edinburgh) |
| Piper voice `en_US-libritts-high`, speakers 0–749; 750–799 for the choice, 800–903 only for tests | training | CC BY 4.0 (LibriTTS) |
| Pocket TTS, German (Kyutai), 19 of its own voices | training | CC BY 4.0; the voices CC BY 4.0 (VCTK, Alba MacKenna) and CC0 |
| Piper voices of 28 other languages, `split.py` FOREIGN names all 48: they say the call as somebody of that language would | training: accents | CC0, CC BY 3.0/4.0, Apache-2.0, Unlicense, public domain |
| Common Voice 17 (Mozilla), German and English, people of `train` | training: their voice colour, put on the clips above | CC0 |
| OpenVoice V2 (MyShell) | training: the tool that changes the voice | MIT |
| YODAS, German: the 130 recordings (106 videos) with "autark" in their caption, and "hey" from the same archives (`joined.py`) | training: the words of real people, joined | CC BY 3.0 |
| FLEURS (Google), `train` / `dev` | training / the limit: speech without the words | CC BY 4.0 |
| YODAS (ESPnet), YouTube under CC BY, archives 0–5 / 100 | training / the limit: talk | CC BY 3.0 |
| VoxPopuli (Meta), European Parliament, `train` | training: talk | CC0 |
| MUSAN, music and noise, by file number | training / the limit | CC BY 4.0 |
| Rooms of SLR28: computed and RWCP / RVB2014 | training / the limit | Apache-2.0 |
| Supertonic 3 (Supertone) | the choice of the best step, and the calls measured above | OpenRAIL-M |
| Piper voice `de_DE-kerstin-medium` | tests only | CC0 |

102,842 clips of the words, 163,730 of other sentences in the same voices and 556,490 of real talk, with rooms and noise laid over them.

"Hey" and "Autark" of real people, joined: free recordings of "autark" are rare. The look-alikes are joined in the same way out of
other words, so the cut is no sign of the call, and no joined clip is in any test. 658 of 1,620 joined calls were good enough to keep.

Cleaning: a call the app's own text check does not take for the words is not trained on (`others.py keep`). Kept were 17,839 of
25,688 German calls, 22,131 of 29,414 English ones and 11,451 of 20,007 of the voices of other languages.

Left out: `de_DE-mls-medium` (a recognizer found the words in only 14 of 200 of its clips), the Pocket voices `cosette` and `jean`
(non-commercial). Piper (GPL-3.0-or-later), espeak-ng and the other engines only spoke the sentences; no part of them is in the app
or in this repository. Who the people of Common Voice are is not looked at: the scripts number them and drop its ids.

M-AILABS: Copyright (c) 2017-2019 by the original creators @ M-AILABS, (c) 2020 I. Celeste Aurora Solak. Redistribution and
use in any form, including any commercial use, with or without modification are permitted provided that the source keeps this
notice, and nobody uses their names to endorse a product
(<https://github.com/imdatceleste/m-ailabs-dataset/blob/master/README.md>). Neither a voice nor a recording is redistributed here.

## Making it again

It is trained and measured on GitHub's machines, not on a PC. `rig/` holds what drives it: `run.sh` (every stage, with what it fetches
and from where), `eight.py`, `autark.txt` and `plan`, the lines of the run that made this net. On a branch `ci/hey-autark-ear2-<name>`
these four lie in `.github/ear2` and `rig/workflow.yml` in `.github/workflows`. A push that changes `plan` starts it: one job a line,
the number in front says in which round. What a job makes stays with GitHub for the jobs after it (`actions/upload-artifact`).

1. Rounds 1 and 2 of `plan`: the voices, their cleaning. The first runs also made `base` (rooms, music, noise) and the talk
   (`talk train 3 10`, `talk choose 2 10`).
2. Round 3, the line that ends in `as:wide1`: 20,000 steps, 192 channels, a little under six hours.
3. The small measurement: `measure choose de 60 3 wide=wide1 - others-supertonic-de`. It makes the table above and both limits.
4. `measure.py limit <net> <out> <limit>` writes the lit limit into the file; the locked one stands in `WordEar.LOCKED`.

`test/phoneuse/WordEarTest.java` (in `test.ps1`) then checks the file with the app's own code on twelve clips of voices that no net
was trained on.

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
multiplications a second, only while such a take runs and for a moment at a hit): a voice, and at least a fifth as loud as the person's loudest lately.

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
