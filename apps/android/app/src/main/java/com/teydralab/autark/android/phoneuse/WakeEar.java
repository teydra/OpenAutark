// Owns: listening for "Hey Autark" with one microphone that stays open (owner 19.12.2026: the green dot went on and off and the
// words were not heard – Android's recognizer opened and closed the microphone for every utterance and was deaf in between).
// The sound of the last moment stays in memory only; once the Spotter hears the words, the SAME running microphone becomes
// the take's source (take()): it first hands on what was said since, then goes on live. So nothing said right after the words
// is lost, and there is never a second recorder to wait for. Until the words the microphone is read a few times a second only,
// from then on at once (LiveMic, quick). stop() returns once the microphone is released: whatever opens it next finds it free.
// A take whose words were spoken softly gets its sound louder (Lift); the Spotter always hears it as it is.
// A hit the Spotter is not certain of is looked at first (WakeProof), on a thread of its own: the microphone runs on, all sound since
// is kept, and only when it was a call the listener says so – the take then begins where it would have begun. Else it was nothing.
// Never: sends or keeps sound, touches Android, or closes a take's microphone by a late stop() of the listener.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

final class WakeEar implements WakeWord {
    /** Tells from the sound that the words just ended (WordEar). */
    interface Spotter {
        boolean heard(short[] block, int count);

        /** How sure it was at most in that block (0 to 1); 0 also where it cannot say. */
        default float sure() { return 0; }

        /** Whether its last hit has to be looked at before anybody hears of it (WakeProof). */
        default boolean unsure() { return false; }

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
    /** Looks at the hits the Spotter is not certain of; null: each one counts. */
    private final WakeProof proof;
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
    /** A hit is looked at: so much of what is kept lies before it; -1: none is. */
    private int mark = -1;
    /** The same for the later ones that wait for their look, in order. */
    private final List<Integer> later = new ArrayList<>();
    private Thread looks;
    /** What the look at the words found; null: there was none. */
    private WakeProof.Answer proved;
    private int looked, none;
    private final WakeProof.Sound around = new WakeProof.Sound() {
        @Override public int hit() { synchronized (WakeEar.this) { return Math.max(0, mark); } }

        @Override public int since() { synchronized (WakeEar.this) { return kept - Math.max(0, mark); } }

        @Override public short[] until(int after) throws InterruptedException {
            synchronized (WakeEar.this) {
                while (proving() && !gone && kept - mark < after) WakeEar.this.wait();
                if (!proving() || gone) throw new InterruptedException("nobody waits for it");
                return part(0, mark + after);
            }
        }
    };

    /** `back`: how many samples before the moment of hearing belong to the take (the Spotter is a little late). `lifts`: a take whose
     *  words were soft is made louder – only where words start it: where any voice does, a far one would seem near. */
    WakeEar(MicSource mic, Spotter spotter, int back, boolean lifts) { this(mic, spotter, back, lifts, null); }

    WakeEar(MicSource mic, Spotter spotter, int back, boolean lifts, WakeProof proof) {
        this.proof = proof;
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
            proved = null;
            mark = -1;
            later.clear();
        }
        if (mic.start((block, count) -> sound(block, count, heard, turned), () -> gone(lost))) return true;
        synchronized (this) { phase = Phase.OVER; }
        return false;
    }

    @Override public synchronized String why() {
        String why = mic.why();
        return why != null || !mute() ? why : sounded ? "fell silent" : "gave only silence";
    }

    @Override public synchronized String tally() { return spotter.tally() + (looked == 0 ? "" : ", " + looked + " looked at first, " + none + " of them no call") + (lift == null ? "" : ", a soft call lifted by " + lift.decibels() + " dB"); }

    @Override public synchronized boolean mute() { return zeros >= MUTE; }

    @Override public synchronized boolean proving() { return phase == Phase.LISTENING && mark >= 0; }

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
        if (proof != null && spotter.unsure()) { unsure(heard, turned); return; }
        synchronized (this) {
            if (phase != Phase.LISTENING) return;
            leave(); // certain now: nobody need look any more
            kept = Math.min(back, kept);
            words(kept, SpokenAudio.samples((int) ((System.nanoTime() - asked) / 1_000_000)));
        }
        mic.quick(); // what is said now is a take's
        heard.run();
    }

    /** The words ended `end` samples into what is kept, and the phone answers them `after` samples later. */
    private void words(int end, int after) {
        phase = Phase.HEARD;
        hit = end;
        late = after;
        lift = lifts ? Lift.of(part(Math.max(0, end - Lift.look()), end), hit + late + SpokenAudio.samples(VoiceEar.HUM_MS)) : null;
    }

    /** A hit nobody hears of yet: it is looked at – or, said a while after the one that is, behind that. The net stays sure for some blocks: they are one hit. */
    private synchronized void unsure(Runnable heard, Runnable turned) {
        if (phase != Phase.LISTENING) return;
        if (mark >= 0) {
            if (kept - (later.isEmpty() ? mark : later.get(later.size() - 1)) >= SpokenAudio.RATE) later.add(kept);
            return;
        }
        mark = kept;
        looks = new Thread(() -> look(heard, turned), "autark-hey-look");
        looks.setDaemon(true);
        looks.start();
    }

    /** The look's thread, until it was a call, no hit waits any more, or nobody listens. */
    private void look(Runnable heard, Runnable turned) {
        boolean call;
        do {
            WakeProof.Answer answer;
            try { answer = proof.look(around); }
            catch (InterruptedException stopped) { return; }
            catch (RuntimeException broken) { answer = WakeProof.OPEN; } // it wakes as if nobody looked
            synchronized (this) {
                if (!proving() || looks != Thread.currentThread()) return;
                looked++;
                call = answer.call;
                if (call) {
                    proved = answer == WakeProof.OPEN ? null : answer;
                    words(mark, kept - mark);
                    mark = -1;
                    later.clear();
                } else {
                    none++;
                    boolean more = !later.isEmpty();
                    int next = more ? later.remove(0) : kept, over = Math.max(0, next - back); // of the sound before it only `back` stays, as before every hit
                    mark = more ? next - over : -1;
                    kept -= over;
                    later.replaceAll((one) -> one - over);
                }
            }
        } while (!call && proving());
        if (!call) { turned.run(); return; }
        mic.quick();
        heard.run();
    }

    /** Whoever looks at a hit stops: its answer counts no more. */
    private void leave() {
        mark = -1;
        later.clear();
        if (looks != null) looks.interrupt();
        looks = null;
        notifyAll();
    }

    private void gone(Runnable listener) {
        Runnable tell;
        synchronized (this) {
            gone = true;
            notifyAll();
            tell = phase == Phase.TAKEN && sink != null ? lost : phase == Phase.LISTENING ? listener : null;
        }
        if (tell != null) tell.run();
    }

    private void keep(short[] block, int count) {
        for (int i = 0; i < count; i++) {
            ring[at] = block[i];
            at = (at + 1) % KEEP;
        }
        int most = phase == Phase.LISTENING && mark < 0 ? back : KEEP, over = Math.max(0, kept + count - most);
        kept = Math.min(most, kept + count);
        if (phase == Phase.HEARD) hit = Math.max(0, hit - over);
        if (mark < 0) return;
        mark = Math.max(0, mark - over);
        later.replaceAll((one) -> Math.max(0, one - over));
        notifyAll(); // the look waits for it
    }

    /** What is kept, oldest first; nothing is kept afterwards. */
    private short[] said() {
        if (kept == 0) return null;
        short[] out = part(0, kept);
        kept = 0;
        return out;
    }

    /** What is kept from one sample to another, counted from the oldest. */
    private short[] part(int from, int to) {
        short[] out = new short[to - from];
        for (int i = 0, first = (at + KEEP - kept + from) % KEEP; i < out.length; i++) out[i] = ring[(first + i) % KEEP];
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
            leave();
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
        WakeProof.Answer answer = proved;
        return new MicSource() {
            private volatile boolean own;

            @Override public void own(boolean on) { own = on; }

            @Override public int words() { return words; }

            @Override public int late() { return after; }

            @Override public WakeProof.Answer proved() { return answer; }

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
