// Owns: host checks of the lift of a softly called take (owner, 24.12.2026): a soft call reaches the loudness the word check asks
// for, one of ordinary loudness stays as it is to the sample; who speaks up afterwards is neither cut off nor followed by a room as
// loud as he was; the phone's own vibration and a knock take nothing away from the rest of a soft request; and a room, a hum or a
// rumble without a voice stays without one, also in a long pause; neither a television softer than he is nor the phone's own line
// counts as the person. Made sounds, so the numbers are exact; real calls and rooms: hotword/README.md.
// Never: a check of what a recognizer writes.
package com.teydralab.autark.android.phoneuse;

import java.util.Random;

public final class LiftTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final int HUM = SpokenAudio.samples(VoiceEar.HUM_MS);

    private static double of(double dbfs) { return Math.pow(10, dbfs / 20); }

    /** A room's even noise. */
    private static short[] room(int ms, double dbfs, int seed) {
        Random random = new Random(seed);
        short[] out = new short[SpokenAudio.samples(ms)];
        for (int i = 0; i < out.length; i++) out[i] = (short) Math.round(random.nextGaussian() * of(dbfs) * 32768);
        return out;
    }

    /** Something like speech: a voice of 140 Hz and what lies above it, four syllables in a second; `dbfs` is a syllable's middle. */
    private static short[] speech(int ms, double dbfs) {
        short[] out = new short[SpokenAudio.samples(ms)];
        for (int i = 0; i < out.length; i++) {
            double t = (double) i / SpokenAudio.RATE, sum = 0;
            for (int h = 1; h <= 8; h++) sum += Math.sin(2 * Math.PI * 140 * h * t + h) / 2;
            out[i] = (short) Math.max(-32768, Math.min(32767, Math.round(sum * Math.max(0, Math.sin(2 * Math.PI * 4 * t)) * of(dbfs) * 32768)));
        }
        return out;
    }

    private static short[] tone(int ms, double hertz, double dbfs) {
        short[] out = new short[SpokenAudio.samples(ms)];
        for (int i = 0; i < out.length; i++) out[i] = (short) Math.round(Math.sin(2 * Math.PI * hertz * i / SpokenAudio.RATE) * Math.sqrt(2) * of(dbfs) * 32768);
        return out;
    }

    private static short[] both(short[] a, short[] b) {
        short[] out = a.clone();
        for (int i = 0; i < Math.min(a.length, b.length); i++) out[i] = (short) Math.max(-32768, Math.min(32767, a[i] + b[i]));
        return out;
    }

    private static short[] after(short[]... parts) {
        int all = 0;
        for (short[] part : parts) all += part.length;
        short[] out = new short[all];
        int at = 0;
        for (short[] part : parts) { System.arraycopy(part, 0, out, at, part.length); at += part.length; }
        return out;
    }

    private static short[] cut(short[] pcm, int from, int to) { return java.util.Arrays.copyOfRange(pcm, from, to); }

    /** What a take gets whose hit lies `hit` samples into it, in blocks of `size`. */
    private static short[] lifted(short[] take, int hit, int size) { return lifted(take, hit, size, 0, 0); }

    /** The same, and from `line` to `end` the phone itself speaks. */
    private static short[] lifted(short[] take, int hit, int size, int line, int end) {
        Lift lift = Lift.of(cut(take, Math.max(0, hit - Lift.look()), hit), hit + HUM);
        if (lift == null) return take;
        short[] out = new short[take.length], block = new short[size];
        for (int from = 0; from < take.length; from += size) {
            int count = Math.min(size, take.length - from);
            System.arraycopy(take, from, block, 0, count);
            System.arraycopy(lift.raised(block, count, from >= line && from < end), 0, out, from, count);
        }
        return out;
    }

    private static double level(short[] pcm, int fromMs, int toMs) {
        double sum = 0;
        int from = SpokenAudio.samples(fromMs), to = Math.min(pcm.length, SpokenAudio.samples(toMs));
        for (int i = from; i < to; i++) sum += (pcm[i] / 32768.0) * (pcm[i] / 32768.0);
        return 20 * Math.log10(Math.sqrt(sum / (to - from)) + 1e-9);
    }

    private static boolean voice(short[] pcm, int fromMs, int toMs) {
        return SpokenAudio.voicedSpan(pcm, SpokenAudio.samples(fromMs), Math.min(pcm.length, SpokenAudio.samples(toMs))) != null;
    }

    public static void main(String[] args) {
        softCall();
        ordinaryCall();
        speaksUp();
        noClick();
        humAndKnock();
        backSlowly();
        television();
        noVoice();
        ownLine();
        System.out.println("LiftTest: " + assertions + " assertions passed");
    }

    /** 1.5 s of a room, a call of one second, then the room or what is said. The hit is at 2.5 s. */
    private static final int HIT = SpokenAudio.samples(2_500);

    private static short[] called(double room, double call, short[] then) {
        short[] said = after(new short[SpokenAudio.samples(1_500)], speech(1_000, call), then);
        return both(said, room(said.length / 16, room, 1));
    }

    private static void softCall() {
        for (double call : new double[] { -52, -58, -62 }) {
            short[] take = called(-80, call, speech(3_000, call));
            check(!voice(take, 0, 4_000) && !voice(take, 1_000, 2_500), "a call at " + call + " dBFS is nobody's voice as it is");
            short[] louder = lifted(take, HIT, LiveMic.BLOCK);
            check(louder.length == take.length && voice(louder, 0, 4_000) && voice(louder, 1_000, 2_500), "lifted, both checks hear it: " + call);
            check(voice(louder, 3_500, 5_500), "and what is said after it");
            int[] span = SpokenAudio.voicedSpan(louder, 0, louder.length);
            check(span[0] >= SpokenAudio.samples(900) && span[1] == louder.length, "from where he begins: " + span[0] / 16 + " ms");
            check(level(louder, 1_500, 2_500) > -42 && level(louder, 1_500, 2_500) < -30, "to about the loudness aimed at: " + level(louder, 1_500, 2_500));
            short[] small = lifted(take, HIT, SpokenAudio.FRAME);
            check(java.util.Arrays.equals(louder, small), "whatever the blocks");
        }
        Lift most = Lift.of(speech(1_500, -80), 0);
        check(most != null && most.decibels() == 30, "never more than 30 dB");
    }

    private static void ordinaryCall() {
        for (double call : new double[] { -30, -20, -8 })
            check(Lift.of(cut(called(-60, call, new short[0]), HIT - Lift.look(), HIT), HUM) == null, "loud enough, nothing is touched: " + call);
        check(Lift.of(new short[Lift.look()], 0) == null && Lift.of(new short[0], 0) == null && Lift.of(new short[3 * SpokenAudio.FRAME], 0) == null, "nor where there is no sound to go by");
        short[] room = called(-60, -20, room(2_000, -60, 2));
        check(lifted(room, HIT, LiveMic.BLOCK) == room, "a take of it is the microphone's own");
    }

    /** Whispered to, then spoken to as usual: from a moment on it is his own sound, and never clipped. */
    private static void speaksUp() {
        short[] take = called(-78, -58, after(room(1_000, -78, 3), speech(4_000, -16)));
        short[] louder = lifted(take, HIT, LiveMic.BLOCK);
        int most = 0, clipped = 0;
        for (int i = 0; i < take.length; i++) {
            most = Math.max(most, Math.abs(take[i]));
            if (Math.abs(louder[i]) >= 32767) clipped++;
        }
        check(clipped == 0 && most > 8_000, "no sample is cut off, the loudest was " + most);
        int from = SpokenAudio.samples(4_300);
        check(java.util.Arrays.equals(cut(take, from, take.length), cut(louder, from, louder.length)), "0.8 seconds into the loud sentence the lift is gone altogether");
        for (int f = SpokenAudio.samples(3_500) / 512; f < from / 512; f++) {
            double raw = level(take, f * 32, f * 32 + 32), now = level(louder, f * 32, f * 32 + 32);
            check(now <= Math.max(raw, 20 * Math.log10(Lift.LOUD)) + 1.5, "till then none is louder than the lift may make it: " + now + ", it was " + raw);
        }
    }

    /** A sound begins ten samples before a block ends: that block is still lifted in full, the next one by far less. From one to the
     *  other there is no step, it would click. */
    private static void noClick() {
        int edge = (HIT / SpokenAudio.FRAME + 20) * SpokenAudio.FRAME;
        short[] take = called(-80, -58, after(new short[edge - 10 - HIT], tone(500, 400, -43)));
        short[] louder = lifted(take, HIT, LiveMic.BLOCK);
        double before = 0, after = 100, step = 0;
        for (int i = edge - 9; i < edge + SpokenAudio.FRAME; i++) {
            if (Math.abs(take[i]) < 100 || Math.abs(take[i - 1]) < 100) continue; // rounding would count
            double by = (double) louder[i] / take[i];
            if (i < edge) before = Math.max(before, by);
            else after = Math.min(after, by);
            step = Math.max(step, Math.abs(by - (double) louder[i - 1] / take[i - 1]));
        }
        check(before > 1.5 * after && after > 0, "the lift falls from one block to the next: " + before + " times, then " + after);
        check(step < 0.3, "and not in one step: " + step);
    }

    /** The phone shakes for the words, louder than he spoke, and something falls: the rest of a soft request is lifted all the same. */
    private static void humAndKnock() {
        short[] request = speech(4_000, -58), plain = called(-80, -58, request);
        short[] shaking = both(plain, after(new short[HIT], tone(VoiceEar.HUM_MS - 50, 170, -34)));
        int late = VoiceEar.HUM_MS + 2_500 + 100;
        double was = level(lifted(plain, HIT, LiveMic.BLOCK), late, 6_500);
        check(Math.abs(level(lifted(shaking, HIT, LiveMic.BLOCK), late, 6_500) - was) < 0.5, "the phone's own shaking is not the person");
        short[] knock = both(plain, after(new short[SpokenAudio.samples(4_000)], tone(90, 400, -20)));
        check(Math.abs(level(lifted(knock, HIT, LiveMic.BLOCK), 4_200, 6_500) - was) < 1.5, "nor is a knock");
        short[] rustle = both(plain, after(new short[SpokenAudio.samples(3_500)], room(400, -40, 4)));
        double less = level(lifted(rustle, HIT, LiveMic.BLOCK), 5_600, 6_500);
        check(less > level(plain, 5_600, 6_500) + 5 && less < was, "after half a second of louder sound there is less of it, and still some: " + less);
    }

    /** He spoke up, and pauses: a television behind him, far too soft to count beside him, does not grow to him in a turn's pause. */
    private static void backSlowly() {
        short[] take = called(-80, -58, after(speech(3_000, -30), speech(20_000, -58)));
        short[] louder = lifted(take, HIT, LiveMic.BLOCK);
        double[] by = new double[20];
        for (int s = 0; s < by.length; s++) by[s] = level(louder, 5_500 + s * 1_000, 6_500 + s * 1_000) - level(take, 5_500 + s * 1_000, 6_500 + s * 1_000);
        check(by[1] < 5, "in the pause the room comes up by little: " + by[1] + " dB");
        for (int s = 2; s < by.length; s++) check(by[s] - by[s - 1] < 1.2, "at most a decibel in a second: " + by[s - 1] + ", " + by[s]);
        check(by[19] > 15, "and in the end it is back: " + by[19]);
        short[] quiet = called(-80, -58, speech(30_000, -70));
        double first = 20 * Math.log10(Lift.AIM) + 58 + 6;
        check(level(lifted(quiet, HIT, LiveMic.BLOCK), 25_000, 32_000) - level(quiet, 25_000, 32_000) < first, "never above what the call had needed");
    }

    /** It ran all along, softer than he calls. He speaks up and is done: it does not come up at all, so it cannot hold his turn. */
    private static void television() {
        for (double loud : new double[] { -46, -38, -30 }) {
            short[] take = both(called(-80, -54, speech(3_000, loud)), speech(5_500, -62));
            take = after(take, both(speech(20_000, -62), room(20_000, -80, 8)));
            short[] louder = lifted(take, HIT, LiveMic.BLOCK);
            double first = level(louder, 5_600, 6_600) - level(take, 5_600, 6_600), last = level(louder, 24_000, 25_000) - level(take, 24_000, 25_000);
            check(last < first + 0.5, "a television behind a request at " + loud + " dBFS: lifted by " + first + " dB, 18 seconds later by " + last);
        }
    }

    /** What is lifted without a voice in it has none afterwards: no recognizer gets it, as before. */
    private static void noVoice() {
        for (double level : new double[] { -90, -78, -66, -54 }) {
            short[] still = room(9_000, level, 5);
            check(!voice(lifted(still, HIT, LiveMic.BLOCK), 0, 4_000) && !voice(lifted(still, HIT, LiveMic.BLOCK), 4_000, 9_000), "an even room of " + level + " dBFS");
        }
        short[] rumble = both(room(9_000, -80, 6), tone(9_000, 25, -44));
        check(!voice(rumble, 0, 4_000) && !voice(lifted(rumble, HIT, LiveMic.BLOCK), 0, 4_000), "a rumble does not become loud enough to pass for a voice");
        short[] tail = lifted(called(-72, -58, room(6_000, -72, 7)), HIT, LiveMic.BLOCK);
        check(!voice(tail, 3_300, 8_000), "nor does the room after a soft call");
        // the lift that he spoke away does not climb by itself in his long pause: that climb alone would look like a voice
        for (double level : new double[] { -78, -72, -66, -60, -54 }) for (double loud : new double[] { -45, -35, -25 }) {
            short[] pause = called(level, -58, after(speech(3_000, loud), new short[SpokenAudio.samples(24_000)]));
            short[] louder = lifted(pause, HIT, LiveMic.BLOCK);
            for (int from = 6_000; from < 29_000; from += 1_000) for (int ms : new int[] { 4_000, 10_000, 20_000 })
                if (from + ms <= 29_500) check(!voice(louder, from, from + ms), "a room of " + level + " dBFS after a request at " + loud + ": " + ms + " ms from " + from);
        }
    }

    /** "Call whom?" out of the phone's own loudspeaker, louder than he speaks: his soft answer is lifted as his call was. */
    private static void ownLine() {
        for (double line : new double[] { -40, -25, -12 }) {
            short[] take = called(-78, -58, after(speech(1_500, -58), speech(2_000, line), speech(3_000, -58)));
            int from = SpokenAudio.samples(4_000) / LiveMic.BLOCK * LiveMic.BLOCK, to = SpokenAudio.samples(6_000) / LiveMic.BLOCK * LiveMic.BLOCK + LiveMic.BLOCK;
            double by = level(lifted(take, HIT, LiveMic.BLOCK, from, to), 6_100, 9_000) - level(take, 6_100, 9_000);
            double before = level(lifted(take, HIT, LiveMic.BLOCK, from, to), 3_000, 4_000) - level(take, 3_000, 4_000);
            check(before > 10 && Math.abs(by - before) < 1, "a line at " + line + " dBFS: the answer is lifted by " + by + " dB, the request before it by " + before);
        }
    }
}
