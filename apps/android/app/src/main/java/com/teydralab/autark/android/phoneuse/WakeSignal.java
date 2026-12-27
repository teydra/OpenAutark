// Owns: what the phone does to say, without a look at it, that it heard "Hey Autark" and that the take is over (23.12.2026): how long
// and how strongly it vibrates, and the short sounds that go with it on a dark phone. Pure Java, host-tested (WakeSignalTest).
// Never: plays or vibrates (WakeLine), or decides whether the phone may be heard now (WakeLine.rings).
package com.teydralab.autark.android.phoneuse;

enum WakeSignal {
    /** The words were heard. */
    WOKE,
    /** The take is over and what was said is kept or sent. */
    DONE,
    /** The take is over and nothing of it stays. */
    GONE;

    /** The strongest a motor goes; and what a hand that holds the lit phone feels well. */
    static final int FULL = 255, LIGHT = 120;
    static final int RATE = 48_000;
    /** How long the phone may shake at the hit: with the motor's start and its coming to rest it has to fit into VoiceEar.HUM_MS. */
    static final int WOKE_MS = 200;
    /** The thump is over with the vibration. */
    static final int THUMP_MS = 140;
    private static final int NOTE_MS = 110;
    /** Of full scale. The notifications' volume comes on top. */
    private static final double THUMP_LOUD = 0.3, NOTE_LOUD = 0.2;

    /** Pause, vibration, pause, vibration ... in ms, as VibrationEffect.createWaveform takes it. `dark`: nobody looks at the phone, and
     *  it may lie on a table or in a pocket. */
    long[] shakes(boolean dark) {
        switch (this) {
            case WOKE: return new long[] { 0, dark ? WOKE_MS : 40 };
            case DONE: return new long[] { 0, dark ? 90 : 30 };
            default: return dark ? new long[] { 0, 120, 120, 120 } : new long[] { 0, 30, 90, 30 };
        }
    }

    /** The strength for each of `shakes`. */
    int[] strengths(boolean dark) {
        int[] out = new int[shakes(dark).length];
        for (int i = 1; i < out.length; i += 2) out[i] = dark ? FULL : LIGHT;
        return out;
    }

    /** Mono PCM16 at RATE. The thump: a phone's speaker gives next to nothing below about 200 Hz, so it is the overtones of 110 Hz from
     *  220 Hz on, which the ear takes for the low tone itself. The ends: two soft notes, up when it is done, down when it is gone. */
    short[] sound() {
        switch (this) {
            case WOKE: return tone(THUMP_MS, THUMP_LOUD, 12, 90, new double[] { 220, 330, 440 }, new double[] { 1, 0.6, 0.3 });
            case DONE: return notes(587, 880);
            default: return notes(587, 392);
        }
    }

    private static short[] notes(double first, double then) {
        short[] one = note(first), two = note(then), out = new short[one.length + two.length];
        System.arraycopy(one, 0, out, 0, one.length);
        System.arraycopy(two, 0, out, one.length, two.length);
        return out;
    }

    private static short[] note(double hertz) { return tone(NOTE_MS, NOTE_LOUD, 10, 80, new double[] { hertz, 2 * hertz }, new double[] { 1, 0.2 }); }

    /** Partials that begin at zero together, faded in over `in` ms and out over `out` ms: neither end jumps. */
    private static short[] tone(int ms, double loud, int in, int out, double[] hertz, double[] parts) {
        int length = ms * RATE / 1_000, rise = in * RATE / 1_000, fall = out * RATE / 1_000;
        double[] wave = new double[length];
        double top = 0;
        for (int i = 0; i < length; i++) {
            for (int p = 0; p < hertz.length; p++) wave[i] += parts[p] * Math.sin(2 * Math.PI * hertz[p] * i / RATE);
            wave[i] *= fade((double) i / rise) * fade((double) (length - 1 - i) / fall);
            top = Math.max(top, Math.abs(wave[i]));
        }
        short[] pcm = new short[length];
        for (int i = 0; i < length; i++) pcm[i] = (short) Math.round(wave[i] / top * loud * Short.MAX_VALUE);
        return pcm;
    }

    private static double fade(double x) { return x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x); }
}
