// Owns: that "Hey Autark" needs a voice (owner, 23.12.2026: a soft hiss or a breath in a quiet room woke the phone, though nobody
// spoke). The small net of the words (WordEar) looks at how the sound moves between the pitches and now and then takes a breath
// for the words; the text check behind it (WakeCheck) finds that out only once the phone has vibrated and lit up. So where that
// net is sure, the net that knows voices (VoiceEar) first hears the last two seconds, which are kept here in memory. No voice in
// them: it was no call, and the listener goes on as if nothing had been. As long as the words' net stays sure it is asked again
// with every block, and only the new sound is heard then. Between the hits it does not run at all, but for its first two seconds'
// worth, on silence: a listener ends with the call it hears, so its first hit is mostly its only one, and has to be answered fast.
// It is generous: a call that is lost is worse than a wrong start. But the voice has to be where the words were, not somewhere in the two
// seconds: a breath or a cough before them is no call (25.12.2026; hotword/README.md, "Only with a voice").
// And it says of a hit whether it is certain (unsure): only then the phone answers before anybody looked closer (WakeProof).
// Never: keeps sound beyond those two seconds, says what was heard, touches Android, or is used by two threads at once.
package com.teydralab.autark.android.phoneuse;

import java.util.function.Consumer;
import java.util.function.Supplier;

final class VoiceGate implements WakeEar.Spotter {
    /** How far back it listens, in blocks of 32 ms: two seconds, the words and a run-up for the net that knows voices. */
    static final int LOOK = 62;
    /** Of these only the newest count: 0.8 s, the words themselves. */
    static final int WORDS = 24;
    /** A voice is there where this many of them are likely to CLEAR or more. One alone says little: a breath's start looks like a
     *  voice for a moment. */
    static final int ENOUGH = 5;
    static final float CLEAR = 0.4f;
    /** A whisper hardly has a voice. So a trace, this many blocks likely to FAINT or more, is enough too, but only where the words' net
     *  is sure to GOOD or more. Chosen on one half of the calls and of 40 hours without any, looked at on the other. */
    static final int TRACE = 6;
    static final float FAINT = 0.15f;
    static final float GOOD = 0.7f;
    /** Where the words' net is this sure, no voice is asked for: of the whispers without any voice half are kept by it, and of the
     *  sounds that were no call hardly one gets there. */
    static final float SURE = 0.9f;
    /** From here on the words' net is certain, together with a voice as above: the phone answers at once. Any other hit is looked at
     *  first (unsure, WakeProof). Of 211 calls in a quiet room 202 reach it, of 37 starts by talk and music 5 (26.12.2026). */
    static final float CERTAIN = 0.93f;
    /** So long after its last block a hit without a voice is over, and counts as one that was let go. */
    private static final int OVER = SpokenAudio.RATE;

    private final WakeEar.Spotter words;
    private final Supplier<VoiceEar> load;
    private final Consumer<String> log;
    private boolean loaded, looked;
    private VoiceEar voice;
    /** So many blocks of silence the voice net has heard before its first look. */
    private int warm;
    private final short[] still = new short[VoiceEar.BLOCK];
    /** The last sound, a ring, and how many samples there were so far. */
    private final short[] ring = new short[LOOK * VoiceEar.BLOCK];
    private long total;
    /** Up to which sample the voice net has heard, and what it said of the last LOOK blocks, a ring. */
    private long heardTo;
    private final float[] likely = new float[LOOK];
    private int next;
    private final short[] block = new short[VoiceEar.BLOCK];
    /** The sample at which the words' net was last sure and no voice was there; -1: not lately. */
    private long without = -1;
    /** The microphone's thread alone writes it. */
    private volatile int gone;
    /** The last hit was none it is certain of. */
    private boolean unsure;

    /** `load`: the voice net, fetched with the first sound; one that cannot be had lets every hit through. `log`: how long a hit's
     *  look took, and that a hit was none (the microphone's thread). */
    VoiceGate(WakeEar.Spotter words, Supplier<VoiceEar> load, Consumer<String> log) {
        this.words = words;
        this.load = load;
        this.log = log;
    }

    @Override public float sure() { return words.sure(); }

    @Override public boolean unsure() { return unsure; }

    @Override public String tally() { return words.tally() + ", " + gone + " hits let go for want of a voice"; }

    @Override public boolean heard(short[] sound, int count) {
        for (int i = 0; i < count; i++) ring[(int) (total++ % ring.length)] = sound[i];
        ready();
        boolean sure = words.heard(sound, count);
        float how = sure ? words.sure() : 0;
        boolean voiced = sure && (how < SURE || how >= CERTAIN) && look(how); // between the two it counts anyway, and is never certain
        if (voiced || sure && how >= SURE) {
            unsure = !voiced || how < CERTAIN;
            if (without >= 0) gone--; // it was a call after all
            without = -1;
            return true;
        }
        if (sure) {
            if (without < 0) gone++;
            without = total;
        } else if (without >= 0 && total - without >= OVER) {
            without = -1;
            log.accept("a hit let go, there was no voice in it");
        }
        return false;
    }

    /** Fetches the voice net and lets it run: code that never ran is many times slower. A block of it for each block of sound, so
     *  that whoever stops the listener need not wait for all of it. */
    private void ready() {
        if (!loaded) {
            loaded = true;
            try { voice = load.get(); } catch (RuntimeException | OutOfMemoryError broken) { voice = null; } // it listens as it did without this
        } else if (voice != null && !looked && warm < LOOK) {
            warm++;
            voice.all(still);
        }
    }

    /** voiced(), and for the log how long a hit's first look took: the phone answers that much later. */
    private boolean look(float sure) {
        if (voice == null) return true;
        boolean first = !looked, again = without >= 0;
        looked = true;
        long from = System.nanoTime();
        boolean voiced = voiced(sure);
        if (!again) log.accept("the look for a voice took " + (System.nanoTime() - from) / 1_000_000 + " ms, " + (first ? "first" : "later"));
        return voiced;
    }

    /** Whether somebody spoke just now, at a hit of which the words' net is this sure. */
    private boolean voiced(float sure) {
        if (heardTo == 0 || total - heardTo > ring.length) { // not lately: from two seconds ago on
            voice.clear();
            java.util.Arrays.fill(likely, 0);
            heardTo = total - Math.min(total, ring.length) / VoiceEar.BLOCK * VoiceEar.BLOCK;
        }
        for (; heardTo + VoiceEar.BLOCK <= total; heardTo += VoiceEar.BLOCK) {
            for (int i = 0; i < block.length; i++) block[i] = ring[(int) ((heardTo + i) % ring.length)];
            likely[next] = voice.all(block)[0];
            next = (next + 1) % LOOK;
        }
        return spoken(likely, next, sure);
    }

    /** The rule itself: `likely` is a ring of LOOK blocks whose newest stands before `next`. */
    static boolean spoken(float[] likely, int next, float sure) {
        int clear = 0, faint = 0;
        for (int back = 1; back <= WORDS; back++) {
            float one = likely[(next - back + LOOK) % LOOK];
            if (one >= CLEAR) clear++;
            if (one >= FAINT) faint++;
        }
        return clear >= ENOUGH || faint >= TRACE && sure >= GOOD;
    }
}
