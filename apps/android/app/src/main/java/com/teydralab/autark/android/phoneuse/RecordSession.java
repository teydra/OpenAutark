// Owns: the states of one input recording on the phone (owner 09.12.2026: "man klickt selbstständig auf Aufnehmen, also auf
// Start und dann auf Stopp, weil sonst nimmt es alles auf"): WAITING (the small bar is up, the person uses the phone as
// always – wakes it, swipes up to the keypad – and nothing is seen), RECORDING (between Start and Stop), then exactly one
// end: DONE (Stop), CANCELLED (✕), LOST (a touch the recorder missed), TIMEOUT (the clock: arm() for Start, again for Stop). It keeps the strokes of the take and says
// what may be kept: only a stroke made between Start and Stop, never one from the bar, nothing after the end. On the lock
// screen the take is one try: a drawing, or a run of taps up to the keypad's confirm key (startsOver, 10.12.2026: a wrong
// pattern or PIN before the right one was saved too, so every replay failed once first). "Try again" clears the take and goes back to WAITING, so the next Start
// reads the screen anew. Nothing ends it but those taps and the clock – a screen that turns off or a keyguard that
// comes is not a state here, so the recording stays open (the bar keeps the screen on, RecordOverlay).
// Pure Java, so a host test pins it (test/phoneuse/RecordSessionTest.java). Never: Android classes, a point or a label.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

final class RecordSession {
    enum Phase { WAITING, RECORDING, DONE, CANCELLED, LOST, TIMEOUT }

    private final AtomicReference<Phase> phase = new AtomicReference<>(Phase.WAITING);
    private final List<Map<String, Object>> take = new ArrayList<>();

    /** The one recording this phone holds at a time (09.12.2026: two calls at 09:37 ended each other). */
    private static final AtomicReference<RecordSession> OPEN = new AtomicReference<>();

    /** Takes the phone's one recording slot for `session`; false while another recording is open (that one is left alone). */
    static boolean open(RecordSession session) { return OPEN.compareAndSet(null, session); }

    /** Gives the slot back – only the session that holds it. */
    static void release(RecordSession session) { OPEN.compareAndSet(session, null); }

    /** A recording is open on this phone right now. */
    static boolean busy() { return OPEN.get() != null; }

    static final String ALREADY_OPEN = "A recording is already open on this phone. The person finishes or cancels it first; I did not touch it, and nothing new was recorded.";

    Phase phase() { return phase.get(); }

    boolean ended() { return phase.get().ordinal() >= Phase.DONE.ordinal(); }

    /** Whether the take's last stroke ended a try: a drawing, or the keypad's confirm key (startsOver). */
    private boolean tried;

    /** Start: only from WAITING. */
    boolean start() { return phase.compareAndSet(Phase.WAITING, Phase.RECORDING); }

    /** Stop: only while recording – a Stop before Start is no recording. */
    boolean stop() { return phase.compareAndSet(Phase.RECORDING, Phase.DONE); }

    /** ✕: at any time before the end. */
    boolean cancel() { return end(Phase.CANCELLED); }

    /** A touch the recorder missed: only while recording. */
    boolean lost() { return phase.compareAndSet(Phase.RECORDING, Phase.LOST); }

    /** The clock ran out, before Start or before Stop. */
    boolean timeout() { return end(Phase.TIMEOUT); }

    private boolean end(Phase to) {
        return phase.compareAndSet(Phase.WAITING, to) || phase.compareAndSet(Phase.RECORDING, to);
    }

    /** Whether a touch that came down now is a stroke of the take: while recording, and not on the bar. */
    boolean takes(boolean onBar) { return !onBar && phase.get() == Phase.RECORDING; }

    private int pending;
    private volatile long dueNanos;
    private long endNanos;
    private boolean armed, capped;

    /**
     * Gives the person `seconds` from `nowNanos`: at the bar's first showing for Start, and again at Start for Stop – each step
     * has its own time (review 09.12.2026: one clock for both left a late Start almost no time to enter the code). All steps
     * together, "Try again" included, end two such times after the first: the PC and the step deadline wait no longer.
     */
    synchronized void arm(long nowNanos, long seconds) {
        long step = seconds * 1_000_000_000L;
        if (!armed) { armed = true; endNanos = nowNanos + 2 * step; }
        capped = endNanos - nowNanos < step;
        dueNanos = nowNanos + Math.min(step, endNanos - nowNanos);
    }

    /** Whether the step the person is on was cut short by the time for all steps together. */
    synchronized boolean capped() { return capped; }

    /** The whole seconds left for all steps together. */
    synchronized long secondsLeftInAll(long nowNanos) { return Math.max(0, (endNanos - nowNanos) / 1_000_000_000L); }

    /** The time left for the step the person is on; zero or less once it ran out. */
    long leftNanos(long nowNanos) { return dueNanos - nowNanos; }

    /**
     * A finger just came up on the layer: true when that stroke belongs to the take – while recording. The stroke is read
     * and passed on a moment later (add), possibly after the person's Stop, and still counts: it was made before it.
     */
    synchronized boolean accept() {
        if (phase.get() != Phase.RECORDING) return false;
        pending++;
        return true;
    }

    /**
     * Said for each stroke before it is added. While the phone is still locked an unlock is one try: one drawing (a pattern)
     * or one run of taps up to the keypad's confirm key (a PIN). A drawing – the next try, the swipe up to the keypad – and
     * whatever follows a drawing or a confirm key on a phone that stayed locked start the take over, so only what unlocked is
     * kept, checked against the screen it was made on. True when the take started over (the caller drops its elements and
     * reads that screen). Strokes in an app, or after the unlock, only add up. A keypad that checks by itself, with no confirm
     * key, shows no end of a try: there the bar asks the person to cancel after a wrong number (RecordOverlay).
     */
    synchronized boolean startsOver(boolean locked, boolean drawn, boolean confirm) {
        boolean over = locked && (drawn || tried);
        tried = drawn || confirm;
        if (over) take.clear();
        return over;
    }

    /** An accepted stroke, read, into the take; false (nothing kept) for one never accepted or when the recording ended another way than Stop. */
    synchronized boolean add(Map<String, Object> stroke) {
        if (pending == 0) return false;
        pending--;
        Phase now = phase.get();
        if (now != Phase.RECORDING && now != Phase.DONE) return false;
        take.add(stroke);
        return true;
    }

    int size() { synchronized (this) { return take.size(); } }

    /** "Try again": what was recorded since Start goes and the recording waits for Start again. False outside a recording. */
    synchronized boolean redo() {
        if (!phase.compareAndSet(Phase.RECORDING, Phase.WAITING)) return false;
        take.clear();
        pending = 0;
        tried = false;
        return true;
    }

    /** What the person recorded: the take after Stop, nothing after any other end or before one. */
    synchronized List<Map<String, Object>> kept() {
        return phase.get() == Phase.DONE ? new ArrayList<>(take) : new ArrayList<>();
    }
}
