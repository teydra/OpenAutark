// Owns: that a softly spoken "Hey Autark" is heard behind the listener too (owner, 24.12.2026: calls in a very low voice were lost).
// The words' net compares a sound with the room around it, so it knows a call at -58 dBFS in a quiet room as well as a loud one. What
// comes behind it asks for a fixed loudness: SpokenAudio.voicedSpan, on the phone and on the PC, hears nobody below -48 dBFS. Of 37
// calls played that softly the net and both gates heard 34, and the word check threw all 34 away (hotword/README.md, "Soft calls").
// So a take that began with a soft call is made louder, from its first sample on, by as much as that call lacked; the net and its
// gates hear the sound as it is, so nothing starts more often. A call of ordinary loudness is not touched at all.
// It follows the person: once he speaks up the lift goes at once, and it comes back slowly, never above what the call had needed –
// else a television would grow as loud as him in his pauses, and none of them would end his turn (VoiceEar.NEAR). It comes back only
// while somebody speaks about as loud as that call, and under sound that stands out of the room: a room that grew louder by itself
// would look like a voice (SpokenAudio.voicedSpan). And it stays as it is while the phone itself speaks: that is not the person either.
// Never: cuts, delays or keeps sound, makes any quieter, touches Android, or is used by two threads at once.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;

final class Lift {
    /** How loud a call has to be (RMS of full scale, behind the high pass): -34 dBFS, 14 dB above what voicedSpan needs. Softer ones are lifted to it. */
    static final double AIM = 0.02;
    /** At most 30 dB: below that the phone's own hiss is all there is. */
    static final double MOST = 32;
    /** Less than 1 dB is not worth touching the sound. */
    private static final double LEAST = 1.12;
    /** No block gets louder than this by the lift: below SpokenAudio.VOICE_LOUD, so that no rumble or knock counts as a voice for its loudness alone. */
    static final double LOUD = 0.045;
    /** Nor does a sample get above this. */
    private static final double PEAK = 0.9;
    /** How loud somebody speaks: the fifth loudest 32 ms of the last second and a half. A knock is shorter, a sentence is not. */
    private static final int LOOK_MS = 1_500, NTH = 5;
    /** The way back up, for each block that stands out of the room: 2 dB in a second of them, about 1 dB in a second of talk. In a
     *  turn's pause (SpokenTurn.PAUSE_MS) that is little beside VoiceEar.NEAR's 14 dB. */
    private static final double RISE = Math.pow(10, 2 * SpokenAudio.FRAME / (20.0 * SpokenAudio.RATE));
    /** From one block's lift to the next within 8 ms: a step would click. */
    private static final int RAMP = 128;

    private final SpokenAudio.HighPass pass = new SpokenAudio.HighPass();
    private final double[] levels;
    private int next;
    private final double call, first;
    private final long from;
    private double steady, was;
    private long at;
    private short[] out = new short[LiveMic.BLOCK];

    private Lift(double call, double first, double[] levels, long from) {
        this.call = call;
        this.first = steady = was = first;
        this.levels = levels;
        this.from = from;
    }

    /** How much of the sound before the hit tells how loud the call was, in samples. */
    static int look() { return SpokenAudio.samples(LOOK_MS) / SpokenAudio.FRAME * SpokenAudio.FRAME; }

    /** For a take whose call is `call` (the last look() samples before the hit, or fewer); null: it is loud enough, or there is none.
     *  `from`: up to that sample of the take the phone's own vibration may be in the sound (VoiceEar.HUM_MS) and says nothing about
     *  how loud the person is. */
    static Lift of(short[] call, long from) {
        SpokenAudio.HighPass pass = new SpokenAudio.HighPass();
        double[] levels = new double[look() / SpokenAudio.FRAME];
        for (int f = 0; f < Math.min(levels.length, call.length / SpokenAudio.FRAME); f++) levels[f] = level(pass, call, f * SpokenAudio.FRAME, SpokenAudio.FRAME);
        double loud = sorted(levels)[levels.length - NTH];
        double first = loud == 0 ? 1 : Math.min(MOST, AIM / loud);
        return first < LEAST ? null : new Lift(loud, first, levels, from);
    }

    /** By how many dB the call is lifted, for the log. */
    int decibels() { return (int) Math.round(20 * Math.log10(first)); }

    /** The next samples of the take, lifted: as many, in an array that is used again for the next ones. `own`: the phone itself
     *  speaks in them. */
    short[] raised(short[] block, int count, boolean own) {
        if (out.length < count) out = new short[count];
        for (int start = 0; start < count; start += SpokenAudio.FRAME) part(block, start, Math.min(SpokenAudio.FRAME, count - start), own);
        return out;
    }

    private void part(short[] block, int start, int count, boolean own) {
        double level = level(pass, block, start, count), sum = 0, peak = 0;
        for (int i = start; i < start + count; i++) {
            double one = Math.abs(block[i] / 32768.0);
            sum += one * one;
            peak = Math.max(peak, one);
        }
        at += count;
        if (at > from && !own) follow(level);
        double now = Math.max(1, Math.min(steady, Math.min(LOUD / Math.sqrt(sum / count), PEAK / peak))); // silence: by zero, no limit
        for (int i = 0; i < count; i++) {
            double lift = i < RAMP ? was + (now - was) * (i + 1) / RAMP : now;
            out[start + i] = (short) Math.max(-32768, Math.min(32767, Math.round(block[start + i] * lift)));
        }
        was = count < RAMP ? was + (now - was) * count / RAMP : now;
    }

    private void follow(double level) {
        levels[next] = level;
        next = (next + 1) % levels.length;
        double[] sorted = sorted(levels);
        double spoken = sorted[sorted.length - NTH], needs = Math.max(1, Math.min(first, AIM / spoken));
        boolean him = spoken >= call / 2; // within 6 dB of his call: a television behind him is softer
        boolean stands = level >= sorted[(sorted.length - 1) / 5] * SpokenAudio.VOICE_FLOOR_RATIO; // voicedSpan's own measure of a room
        steady = Math.min(needs, him && stands ? steady * RISE : steady);
    }

    private static double[] sorted(double[] levels) {
        double[] sorted = levels.clone();
        Arrays.sort(sorted);
        return sorted;
    }

    private static double level(SpokenAudio.HighPass pass, short[] pcm, int from, int count) {
        double sum = 0;
        for (int i = from; i < from + count; i++) {
            double one = pass.of(pcm[i] / 32768.0);
            sum += one * one;
        }
        return Math.sqrt(sum / count);
    }
}
