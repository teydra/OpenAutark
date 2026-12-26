// Owns: listening for "Hey Autark" with one microphone that stays open (owner 19.12.2026: the green dot went on and off and the
// words were not heard – Android's recognizer opened and closed the microphone for every utterance and was deaf in between).
// The sound of the last moment stays in memory only; once the Spotter hears the words, the SAME running microphone becomes
// the take's source (take()): it first hands on what was said since, then goes on live. So nothing said right after the words
// is lost, and there is never a second recorder to wait for. Until the words the microphone is read a few times a second only,
// from then on at once (LiveMic, quick). stop() returns once the microphone is released: whatever opens it next finds it free.
// A take whose words were spoken softly gets its sound louder (Lift); the Spotter always hears it as it is.
// Never: sends or keeps sound, touches Android, or closes a take's microphone by a late stop() of the listener.
package com.teydralab.autark.android.phoneuse;

final class WakeEar implements WakeWord {
    /** Tells from the sound that the words just ended (WordEar). */
    interface Spotter {
        boolean heard(short[] block, int count);

        /** How sure it was at most in that block (0 to 1); 0 also where it cannot say. */
        default float sure() { return 0; }

        /** What it did since the start, a few words for the phone's log (any thread); empty: nothing to say. */
        default String tally() { return ""; }
    }

    /** So much digital silence in a row is no quiet room: the microphone is switched off in Android's quick settings, or it died,
     *  or Android keeps it from an app in the background, and reports none of them. LiveMic leaves silence alone; a listener that
     *  says it listens may not (mute). */
    static final int MUTE = SpokenAudio.RATE * 30;

    /** Said since the words and not taken yet: more than opening the panel ever needs; after that the oldest goes. */
    private static final int KEEP = SpokenAudio.RATE * 20;

    private enum Phase { LISTENING, HEARD, TAKEN, OVER }

    private final MicSource mic;
    private final Spotter spotter;
    private final int back;
    private final boolean lifts;
    /** Guarded by this, as all below: the last sound, a ring; `kept` samples end at `at`. */
    private final short[] ring = new short[KEEP];
    private int at, kept;
    /** How much was kept when the words were heard: `back`, or less when it had only just begun to listen. */
    private int hit;
    /** So much was said while the Spotter still made sure of the words: the phone answers them that much later. */
    private int late;
    /** What makes the take louder; null: the words were loud enough. */
    private Lift lift;
    private Phase phase = Phase.OVER;
    private int zeros;
    private boolean sounded;
    private MicSource.Sink sink;
    private Runnable lost;
    private boolean gone;

    /** `back`: how many samples before the moment of hearing belong to the take (the Spotter is a little late). `lifts`: a take whose
     *  words were soft is made louder – only where words start it: where any voice does, a far one would seem near. */
    WakeEar(MicSource mic, Spotter spotter, int back, boolean lifts) {
        this.mic = mic;
        this.spotter = spotter;
        this.back = back;
        this.lifts = lifts;
    }

    WakeEar(MicSource mic, Spotter spotter, int back) { this(mic, spotter, back, false); }

    @Override public boolean start(Runnable heard, Runnable lost, Runnable turned) {
        synchronized (this) {
            phase = Phase.LISTENING;
            zeros = 0;
            sounded = false;
            lift = null;
        }
        if (mic.start((block, count) -> sound(block, count, heard, turned), () -> gone(lost))) return true;
        synchronized (this) { phase = Phase.OVER; }
        return false;
    }

    @Override public synchronized String why() {
        String why = mic.why();
        return why != null || !mute() ? why : sounded ? "fell silent" : "gave only silence";
    }

    @Override public synchronized String tally() { return spotter.tally() + (lift == null ? "" : ", a soft call lifted by " + lift.decibels() + " dB"); }

    @Override public synchronized boolean mute() { return zeros >= MUTE; }

    @Override public synchronized boolean sounds() { return sounded && zeros < MUTE; }

    /** The microphone's thread. */
    private void sound(short[] block, int count, Runnable heard, Runnable turned) {
        MicSource.Sink to;
        short[] before = null;
        boolean turns;
        synchronized (this) {
            if (phase == Phase.OVER) return;
            boolean sounds = sounds(), mute = mute();
            int first = 0;
            while (first < count && block[first] == 0) first++;
            if (first < count) { zeros = 0; sounded = true; }
            else zeros = Math.min(MUTE, zeros + count);
            turns = phase == Phase.LISTENING && (sounds != sounds() || mute != mute());
            to = phase == Phase.TAKEN ? sink : null;
            if (to != null) before = said();
            else keep(block, count);
        }
        if (to != null) { // outside the lock: the take may be slow
            hand(to, before);
            to.heard(block, count);
            return;
        }
        if (turns) turned.run(); // this thread is awake for the sound anyway: nobody else need wake up to ask
        synchronized (this) { if (phase != Phase.LISTENING) return; }
        long asked = System.nanoTime();
        if (!spotter.heard(block, count)) return;
        synchronized (this) {
            if (phase != Phase.LISTENING) return;
            phase = Phase.HEARD;
            hit = kept;
            late = SpokenAudio.samples((int) ((System.nanoTime() - asked) / 1_000_000));
            lift = lifts ? Lift.of(last(Lift.look()), hit + late + SpokenAudio.samples(VoiceEar.HUM_MS)) : null;
        }
        mic.quick(); // what is said now is a take's
        heard.run();
    }

    private void gone(Runnable listener) {
        Runnable tell;
        synchronized (this) {
            gone = true;
            tell = phase == Phase.TAKEN && sink != null ? lost : phase == Phase.LISTENING ? listener : null;
        }
        if (tell != null) tell.run();
    }

    private void keep(short[] block, int count) {
        for (int i = 0; i < count; i++) {
            ring[at] = block[i];
            at = (at + 1) % KEEP;
        }
        kept = Math.min(phase == Phase.LISTENING ? back : KEEP, kept + count);
    }

    /** What is kept, oldest first; nothing is kept afterwards. */
    private short[] said() {
        if (kept == 0) return null;
        short[] out = last(kept);
        kept = 0;
        return out;
    }

    /** The last `most` samples of what is kept, oldest first; fewer when there are not so many. */
    private short[] last(int most) {
        short[] out = new short[Math.min(kept, most)];
        for (int i = 0, from = (at + KEEP - out.length) % KEEP; i < out.length; i++) out[i] = ring[(from + i) % KEEP];
        return out;
    }

    /** In the microphone's own blocks. */
    private static void hand(MicSource.Sink to, short[] before) {
        if (before == null) return;
        short[] part = new short[LiveMic.BLOCK];
        for (int from = 0; from < before.length; from += part.length) {
            int count = Math.min(part.length, before.length - from);
            System.arraycopy(before, from, part, 0, count);
            to.heard(part, count);
        }
    }

    /** Ends listening; returns once the microphone is released. A microphone a take has is the take's: this leaves it alone. */
    @Override public void stop() {
        synchronized (this) {
            if (phase == Phase.TAKEN) return;
            phase = Phase.OVER;
            kept = 0;
        }
        mic.stop();
    }

    /** After the words were heard: the running microphone as a take's source, from the end of the words on; null when there is
     *  none (stopped, taken already, or the microphone went). From now on only that source stops it. */
    @Override public synchronized MicSource take() {
        if (phase != Phase.HEARD || gone) return null;
        phase = Phase.TAKEN;
        int words = hit, after = late;
        Lift louder = lift;
        return new MicSource() {
            private volatile boolean own;

            @Override public void own(boolean on) { own = on; }

            @Override public int words() { return words; }

            @Override public int late() { return after; }

            @Override public boolean start(MicSource.Sink to, Runnable end) {
                synchronized (WakeEar.this) {
                    if (gone || phase != Phase.TAKEN) return false;
                    lost = end;
                    sink = louder == null ? to : (block, count) -> to.heard(louder.raised(block, count, own), count);
                    return true;
                }
            }

            @Override public void stop() {
                mic.stop();
                MicSource.Sink to;
                short[] before;
                synchronized (WakeEar.this) {
                    if (phase == Phase.OVER) return;
                    phase = Phase.OVER;
                    to = sink;
                    before = said();
                }
                if (to != null) hand(to, before); // a take that ended before the next block
            }
        };
    }
}
