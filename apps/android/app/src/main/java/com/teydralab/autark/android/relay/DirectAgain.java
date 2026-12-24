// Owns: when the page's PC, reached through the tunnel, is tried directly again without a resume or a network change
// (08.12.2026: the owner's S23 lost its Wi-Fi for a moment at 01:22, its channel came back over the tunnel and stayed
// there for the night although home Wi-Fi was back – check() was the only way back to direct). The steps grow from
// 30 s to a 5 min cap while direct keeps failing; a check() (resume, network change) or a direct channel starts them over.
// Every `now` is Door.nowMs(): a clock set back would hold the next try for as long. It stands still while the phone sleeps
// deeply, as the loop's own pause does; the resume after it starts the steps over (check()).
// Never: dials anything (PhoneConnection.tryDirect does), or closes the tunnel (only a direct channel that passed the
// handshake replaces it).
package com.teydralab.autark.android.relay;

final class DirectAgain {
    /** The waits between direct tries while the page rides the tunnel: 30 s, 1 min, 2 min, then every 5 min. */
    static final long[] STEPS = { 30_000, 60_000, 120_000, 300_000 };
    /** The steps in use (host tests shorten them). */
    static volatile long[] steps = STEPS;

    private int failed;
    private long dueAt = -1;

    private long step() { long[] now = steps; return now[Math.min(failed, now.length - 1)]; }

    /** The page is on the tunnel since `now` (or still): the first try is one step away, unless one is already due. */
    synchronized void onTunnel(long now) { if (dueAt < 0) dueAt = now + step(); }

    /** There is no tunnel to upgrade: the steps start over. */
    synchronized void reset() { failed = 0; dueAt = -1; }

    /** A check() starts the steps over and asks the loop to try immediately. */
    synchronized void now() { failed = 0; dueAt = 0; }

    /** A try now is due (the page rides the tunnel and its step passed). */
    synchronized boolean due(long now) { return dueAt >= 0 && now >= dueAt; }

    /** Take the due try without losing a check() that arrives during its dial. */
    synchronized boolean begin(long now) {
        if (!due(now)) return false;
        dueAt = -1;
        return true;
    }

    /** The try failed: the next one waits the next step, unless a check() already asked for it. */
    synchronized void failed(long now) { if (dueAt != 0) { failed++; dueAt = now + step(); } }

    /** How long until the next try (Long.MAX_VALUE: none planned) – the loop's pause is never longer. */
    synchronized long waitMs(long now) { return dueAt < 0 ? Long.MAX_VALUE : Math.max(0, dueAt - now); }
}
