// The one waiting rule, Java side (Einfach-Runde 29.11.2026; mirrors apps/desktop/src/shared/flow/again.ts exactly – the
// same four paces, the same formula). Every try again – a socket, a dial, a line or a recording waiting for its receiver –
// waits `first × 2^(tries−1)`, at most `max`, with one of the paces named for what it protects. A hint the other side
// gave (a retry-after) wins when it is longer. WORK is the account/model wait; the phone has no use for it yet, but the
// pace stays so the two rules read the same.
// Owns: the paces and the formula. Never: holds a timer or state (the caller counts its tries and sets its timer).
package com.teydralab.autark.android.phoneuse;

public final class Again {
    private Again() {}

    /** The wait before the first try again, and the longest wait (reached by doubling), in milliseconds. */
    public static final class Pace {
        public final long first;
        public final long max;
        Pace(long first, long max) { this.first = first; this.max = max; }
    }

    /** A page a person looks at, reconnecting: fast, never long. */
    public static final Pace PAGE = new Pace(500, 10_000);
    /** A link between devices or to the meeting server. */
    public static final Pace LINK = new Pace(1_000, 30_000);
    /** Something a person made (a chat line, a task, a recording) waiting for its receiver. */
    public static final Pace SEND = new Pace(5_000, 60_000);
    /** Work waiting for an account or model to be usable again. */
    public static final Pace WORK = new Pace(60_000, 30 * 60_000);

    /** The wait before try again number `tries` (1 = the first try again), in ms; `hintMs` (0 or less: none) wins when longer. */
    public static long againIn(int tries, Pace pace, long hintMs) {
        int step = Math.max(1, tries);
        long wait = Math.min(pace.first * (1L << Math.min(step - 1, 30)), pace.max);
        return hintMs > wait ? hintMs : wait;
    }

    public static long againIn(int tries, Pace pace) { return againIn(tries, pace, 0); }
}
