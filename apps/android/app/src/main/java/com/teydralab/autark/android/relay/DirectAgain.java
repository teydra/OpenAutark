// Owns: when the page's PC, reached through the tunnel, is tried directly again without a resume or a network change
// (08.12.2026: the owner's S23 lost its Wi-Fi for a moment at 01:22, its channel came back over the tunnel and stayed
// there for the night although home Wi-Fi was back – check() was the only way back to direct). The steps grow from
// 30 s to a 5 min cap while direct keeps failing; a check() (resume, network change) or a direct channel starts them over.
// 25.12.2026: one direct try that missed – the PC was busy, or just starting – cost two minutes on the tunnel although the phone
// lay beside the PC. While a direct way is likely (Known.likely says it), 5 s, 10 s and 20 s come before the steps. Each of the
// three is used once: a check() or a direct channel that had stood for a while gives them back, a tunnel that comes and goes does not –
// so a way that keeps failing, or one that breaks at once each time, costs three quick tries and then no more than before.
// Every `now` is Door.nowMs(): a clock set back would hold the next try for as long. It stands still while the phone sleeps
// deeply, as the loop's own pause does; the resume after it starts the steps over (check()).
// Never: dials anything (PhoneConnection.tryDirect does), or closes the tunnel (only a direct channel that passed the
// handshake replaces it).
package com.teydralab.autark.android.relay;

import java.util.function.BooleanSupplier;

final class DirectAgain {
    /** The waits between direct tries while the page rides the tunnel: 30 s, 1 min, 2 min, then every 5 min. */
    static final long[] STEPS = { 30_000, 60_000, 120_000, 300_000 };
    /** The waits before them while a direct way is likely. */
    static final long[] SOON = { 5_000, 10_000, 20_000 };
    /** The steps in use (host tests shorten them). */
    static volatile long[] steps = STEPS, soon = SOON;

    private final BooleanSupplier likely;
    private int failed, quick;
    private long dueAt = -1;

    DirectAgain() { this(() -> false); }

    /** `likely` is asked whenever a wait is planned, never in between: it may look at the phone's networks. */
    DirectAgain(BooleanSupplier likely) { this.likely = likely; }

    private long step() { long[] now = steps; return now[Math.min(failed, now.length - 1)]; }

    /** The next quick wait, never longer than the step it goes before; -1 when none is left. */
    private long quick() { long[] now = soon; return quick < now.length ? Math.min(now[quick++], step()) : -1; }

    /** The page is on the tunnel since `now` (or still): the first try is one step away, unless one is already due. */
    void onTunnel(long now) {
        if (planned()) return;
        boolean near = likely.getAsBoolean();
        synchronized (this) {
            if (dueAt >= 0) return;
            long first = near ? quick() : -1;
            dueAt = now + (first < 0 ? step() : first);
        }
    }

    private synchronized boolean planned() { return dueAt >= 0; }

    /** There is no tunnel to upgrade: the steps start over. */
    synchronized void reset() { failed = 0; dueAt = -1; }

    /** Something new speaks for a try: the loop makes it immediately, and the steps start over. */
    synchronized void startOver() { failed = 0; dueAt = 0; }

    /** The same after a try that ended a moment ago: the next one stays where that planned it, at most the first step away. */
    synchronized void fromTheTop(long now) { failed = 0; dueAt = dueAt < 0 ? now + step() : Math.min(dueAt, now + step()); }

    /** A check(): startOver(), and the quick tries are there again. */
    synchronized void now() { startOver(); quick = 0; }

    /** A direct channel that had stood for a while ended: the quick tries are there again. */
    synchronized void stood() { quick = 0; }

    /** A try now is due (the page rides the tunnel and its step passed). */
    synchronized boolean due(long now) { return dueAt >= 0 && now >= dueAt; }

    /** Take the due try without losing a check() that arrives during its dial. */
    synchronized boolean begin(long now) {
        if (!due(now)) return false;
        dueAt = -1;
        return true;
    }

    /** The try failed: the next one waits the next step, unless a check() already asked for it. */
    void failed(long now) {
        boolean near = likely.getAsBoolean();
        synchronized (this) {
            if (dueAt == 0) return;
            long next = near ? quick() : -1;
            if (next < 0) { failed++; next = step(); }
            dueAt = now + next;
        }
    }

    /** How long until the next try (Long.MAX_VALUE: none planned) – the loop's pause is never longer. */
    synchronized long waitMs(long now) { return dueAt < 0 ? Long.MAX_VALUE : Math.max(0, dueAt - now); }
}
