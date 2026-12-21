// Owns: the states of one input recording on the phone (owner 09.12.2026: "man klickt selbstständig auf Aufnehmen, also auf
// Start und dann auf Stopp, weil sonst nimmt es alles auf"): WAITING (the small bar is up, the person uses the phone as
// always – wakes it, swipes up to the keypad – and nothing is seen), RECORDING (from Start), PAUSED (owner 21.12.2026, task
// 2.1.74: "Pause" – nothing done meanwhile is recorded, and "Resume" goes on with the same recording), then exactly one end:
// DONE (Save, the end button's name since 21.12.2026), CANCELLED (✕), TIMEOUT (the clock: arm() for Start, again for Save;
// a pause does not stop it). It keeps the strokes of the take and the times they may come from: after Start, outside a
// pause, not after Save (covered). A take something spoiled – a scroll, a long press, typing no tap explains (RecordRule) –
// cannot be replayed; the recording stays open and the bar says why, and Save keeps nothing of it (spoiled). On the lock
// screen the take is one try: a drawing, or a run of taps up to the keypad's confirm key (startsOver, 10.12.2026: a wrong
// pattern or PIN before the right one was saved too, so every replay failed once first); a new try also clears what spoiled
// the last one, and a try made in a pause clears the take and spoils it until the next try (lost, review of PR 894).
// "Try again" clears the take and goes back to WAITING, so the next Start reads the screen anew. Nothing ends it but those
// buttons and the clock – a screen that turns off or a keyguard that comes is not a state here, so the
// recording stays open (the bar keeps the screen on, RecordOverlay). Times are System.nanoTime, the clock of an event's time.
// Pure Java, so a host test pins it (test/phoneuse/RecordSessionTest.java). Never: Android classes, a point or a label.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

final class RecordSession {
    enum Phase { WAITING, RECORDING, PAUSED, DONE, CANCELLED, TIMEOUT }

    /** How much of a stretch of time the recording took: all of it, none (before Start, paused, after Save) or a part. */
    enum Cover { ALL, NONE, PART }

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

    /** Recording or paused: between Start and the end. */
    boolean live() { Phase now = phase.get(); return now == Phase.RECORDING || now == Phase.PAUSED; }

    /** Whether the take's last stroke ended a try: a drawing, or the keypad's confirm key (startsOver). */
    private boolean tried;
    /** Why the take cannot be replayed, or null. */
    private String spoiled;
    private long startNanos, stopNanos = Long.MAX_VALUE;
    /** The pauses, {from, to} (to: Long.MAX_VALUE while one lasts). */
    private final List<long[]> pauses = new ArrayList<>();

    /** Start: only from WAITING. */
    synchronized boolean start(long nowNanos) {
        if (!phase.compareAndSet(Phase.WAITING, Phase.RECORDING)) return false;
        startNanos = nowNanos;
        stopNanos = Long.MAX_VALUE;
        pauses.clear();
        return true;
    }

    /** Pause: only while recording. */
    synchronized boolean pause(long nowNanos) {
        if (!phase.compareAndSet(Phase.RECORDING, Phase.PAUSED)) return false;
        pauses.add(new long[] { nowNanos, Long.MAX_VALUE });
        return true;
    }

    /** Resume: only while paused; the same take goes on. */
    synchronized boolean resume(long nowNanos) {
        if (!phase.compareAndSet(Phase.PAUSED, Phase.RECORDING)) return false;
        pauses.get(pauses.size() - 1)[1] = nowNanos;
        return true;
    }

    /** Save: only after Start – a Save before Start is no recording; paused or not. */
    synchronized boolean stop(long nowNanos) {
        if (!phase.compareAndSet(Phase.RECORDING, Phase.DONE) && !phase.compareAndSet(Phase.PAUSED, Phase.DONE)) return false;
        stopNanos = nowNanos;
        return true;
    }

    /** ✕: at any time before the end. */
    boolean cancel() { return end(Phase.CANCELLED); }

    /** The clock ran out, before Start or before Save. */
    boolean timeout() { return end(Phase.TIMEOUT); }

    private boolean end(Phase to) {
        return phase.compareAndSet(Phase.WAITING, to) || phase.compareAndSet(Phase.RECORDING, to) || phase.compareAndSet(Phase.PAUSED, to);
    }

    /** Whether something done at `atNanos` is recorded: after Start, in no pause, not after Save. */
    synchronized boolean recordedAt(long atNanos) { return covered(atNanos, atNanos) == Cover.ALL; }

    /**
     * How much of [from, to] the recording took. A stroke it took only in part (it began in a pause and went on after
     * Resume) is neither kept nor dropped quietly: the caller spoils the take.
     */
    synchronized Cover covered(long fromNanos, long toNanos) {
        Phase now = phase.get();
        if (now == Phase.WAITING || now == Phase.CANCELLED || now == Phase.TIMEOUT) return Cover.NONE;
        long from = Math.min(fromNanos, toNanos), to = Math.max(fromNanos, toNanos);
        if (from == to) {
            boolean in = from >= startNanos && from <= stopNanos;
            for (long[] pause : pauses) if (from >= pause[0] && from <= pause[1]) in = false;
            return in ? Cover.ALL : Cover.NONE;
        }
        long a = Math.max(from, startNanos), b = Math.min(to, stopNanos);
        long taken = Math.max(0, b - a);
        for (long[] pause : pauses) {
            long pa = Math.max(a, pause[0]), pb = Math.min(b, pause[1]);
            if (pb > pa) taken -= pb - pa;
        }
        return taken <= 0 ? Cover.NONE : taken >= to - from ? Cover.ALL : Cover.PART;
    }

    /** Whether `atNanos` lies between Start and Save, in a pause or not (review of PR 894, S6: a try made then counts). */
    synchronized boolean between(long atNanos) {
        Phase now = phase.get();
        if (now == Phase.WAITING || now == Phase.CANCELLED || now == Phase.TIMEOUT) return false;
        return atNanos >= startNanos && atNanos <= stopNanos;
    }

    /** The take cannot be replayed, for `why` (the first reason stays); only between Start and the end. */
    synchronized void spoil(String why) {
        if (spoiled == null && live()) spoiled = why;
    }

    /**
     * A try on the lock screen the recording did not take – made in a pause (review of PR 894, S6): the take no longer holds
     * the last try, so it goes, and it cannot be replayed for `why` until the next try starts it over (startsOver). `ended`:
     * that try was whole (a drawing, the keypad's confirm key), so the next stroke starts a new one; else the next strokes
     * finish a try the take would hold only in part, and it stays spoiled. Only between Start and the end.
     */
    synchronized void lost(String why, boolean ended) {
        if (!live()) return;
        take.clear();
        tried = ended;
        spoiled = why;
    }

    /** Why the take cannot be replayed, or null. */
    synchronized String spoiled() { return spoiled; }

    private volatile long dueNanos;
    private long endNanos;
    private boolean armed, capped;

    /**
     * Gives the person `seconds` from `nowNanos`: at the bar's first showing for Start, and again at Start for Save – each step
     * has its own time (review 09.12.2026: one clock for both left a late Start almost no time to enter the code). All steps
     * together, "Try again" included, end two such times after the first: the PC and the step deadline wait no longer. A pause
     * stops neither clock (21.12.2026): the PC waits no longer for a paused recording.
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
     * Said for each stroke before it is added. While the phone is still locked an unlock is one try: one drawing (a pattern)
     * or one run of taps up to the keypad's confirm key (a PIN). A drawing – the next try – and whatever follows a drawing or
     * a confirm key on a phone that stayed locked start the take over, so only what unlocked is kept, checked against the
     * screen it was made on. True when the take started over (the caller drops its elements and reads that screen); what
     * spoiled the last try goes with it. Strokes in an app, or after the unlock, only add up. A keypad that checks by itself,
     * with no confirm key, shows no end of a try: there the bar asks the person to cancel after a wrong number (RecordOverlay).
     */
    synchronized boolean startsOver(boolean locked, boolean drawn, boolean confirm) {
        boolean over = locked && (drawn || tried);
        tried = drawn || confirm;
        if (over) { take.clear(); spoiled = null; }
        return over;
    }

    /**
     * A stroke into the take, made while the recording took it (the caller checked covered); false (nothing kept) before
     * Start or after an end other than Save. After Save the strokes made before it are still read in and count.
     */
    synchronized boolean add(Map<String, Object> stroke) {
        Phase now = phase.get();
        if (now != Phase.RECORDING && now != Phase.PAUSED && now != Phase.DONE) return false;
        take.add(stroke);
        return true;
    }

    int size() { synchronized (this) { return take.size(); } }

    /** "Try again": what was recorded since Start goes and the recording waits for Start again. False outside a recording. */
    synchronized boolean redo() {
        if (!phase.compareAndSet(Phase.RECORDING, Phase.WAITING) && !phase.compareAndSet(Phase.PAUSED, Phase.WAITING)) return false;
        take.clear();
        tried = false;
        spoiled = null;
        pauses.clear();
        stopNanos = Long.MAX_VALUE;
        return true;
    }

    /** What the person recorded: the take after Save, unless something spoiled it; nothing after any other end or before one. */
    synchronized List<Map<String, Object>> kept() {
        return phase.get() == Phase.DONE && spoiled == null ? new ArrayList<>(take) : new ArrayList<>();
    }
}
