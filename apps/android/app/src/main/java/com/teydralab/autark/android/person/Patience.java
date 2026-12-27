// How much work the person's other devices may make for this one (My ID, 24.12.2026), as the desktop's runtime/person/patience.ts, which says
// why. Two things cost, and each has an account: CALM at once, then one each BACK_MS, and what is owed counts.
// - Signatures that were checked and did not hold. All devices share this account; only one that sent a wrong one draws from it.
// - Messages, true ones too: each device has an account of its own.
// Whoever has nothing left loses the line and waits FIRST_MS, and so does one whose list this phone could not keep: that is not its fault.
// After wrong signatures the wait is twice as long each time, up to LONGEST_MS, until a list without fault comes. A device that is out here
// always waits the short time: it has to hear its removal.
// It counts by key, never by line, so a new line is no new beginning. The app's restart is one.
// Owns: these accounts. Never: what a message costs (Line, Speaker), who is in, the lines themselves. All of it on My ID's one thread.
package com.teydralab.autark.android.person;

import java.util.HashMap;
import java.util.Map;
import java.util.function.LongSupplier;

public final class Patience {
    public static final int CALM = 40;
    public static final int BACK_MS = 5_000;
    /** What a new line costs, whoever opened it. */
    public static final Cost OPENING = new Cost(3, 0, null);
    /** What there must be for a new line, so that it does not end after the first words. */
    private static final int ROOM = 10;
    public static final long FIRST_MS = 60_000;
    public static final long LONGEST_MS = 3_600_000;

    /** FINE: a list without fault. STOPPED: one with too many wrong signatures. FAILED: this phone could not keep it, no fault of the other. */
    public enum How { FINE, STOPPED, FAILED }

    /** What a message cost. `useless`: signatures that did not hold. `how`: null when there is nothing to say about it. */
    public static final class Cost {
        static final Cost MESSAGE = new Cost(1, 0, null);
        static final Cost NOTHING = new Cost(0, 0, null);
        final int messages;
        final int useless;
        final How how;
        Cost(int messages, int useless, How how) { this.messages = messages; this.useless = useless; this.how = how; }
    }

    /** What the two sides of one line need of all this. */
    public interface Purse {
        /** Whether signatures of that device are looked at now. */
        boolean may();
        /** False: that was too much, and the line ends. */
        boolean spend(Cost cost);
    }

    /** So much at once, and one back every `backMs`. */
    static final class Account {
        private final LongSupplier clock;
        private final int size;
        private final int backMs;
        private double left;
        private long at;

        Account(LongSupplier clock) { this(clock, CALM, BACK_MS); }
        Account(LongSupplier clock, int size, int backMs) { this.clock = clock; this.size = size; this.backMs = backMs; left = size; at = clock.getAsLong(); }

        void spend(int cost) { settle(); left -= cost; }

        /** How long until there is this much. */
        double left(int room) { settle(); return Math.max(0, (room - left) * backMs); }
        boolean isEmpty() { return left(1) > 0; }

        private void settle() {
            long now = clock.getAsLong();
            left = Math.min(size, left + Math.max(0, now - at) / (double) backMs); // a clock that was set back gives nothing
            at = now;
        }
    }

    /** `doubled`: the last of the waits that grow. `wait`: how long the present one is, and `until` when it ends. */
    private static final class Kept {
        final boolean out;
        final Account own;
        boolean wrong;
        long doubled;
        long wait;
        long until;
        Kept(boolean out, Account own) { this.out = out; this.own = own; }
        boolean draws() { return wrong && !out; }
    }

    private final LongSupplier clock;
    private final Account shared;
    private final Map<String, Kept> kept = new HashMap<>();

    public Patience(LongSupplier clock) { this.clock = clock; shared = new Account(clock); }

    /** How long until the device may have a line, in ms; 0: now. */
    public long left(String key, boolean out) {
        Kept one = of(key, out);
        long now = clock.getAsLong();
        one.until = Math.min(one.until, now + one.wait); // the clock was set back
        return Math.round(Math.max(Math.max(0, one.until - now), Math.max(one.own.left(ROOM), one.draws() ? shared.left(1) : 0)));
    }

    public boolean may(String key, boolean out) { return !of(key, out).draws() || !shared.isEmpty(); }

    public boolean spend(String key, boolean out, Cost cost) {
        Kept one = of(key, out);
        one.own.spend(cost.messages);
        if (cost.useless > 0) { one.wrong = true; shared.spend(cost.useless); }
        if (cost.how == How.FINE) one.doubled = 0;
        boolean grows = cost.how == How.STOPPED || (one.draws() && shared.isEmpty());
        if (!grows && cost.how != How.FAILED && !one.own.isEmpty()) return true;
        if (grows && !out) one.doubled = Math.min(LONGEST_MS, one.doubled == 0 ? FIRST_MS : one.doubled * 2);
        one.wait = grows && !out ? one.doubled : FIRST_MS;
        one.until = clock.getAsLong() + one.wait;
        return false;
    }

    /** One that goes out, or comes in again, begins afresh. */
    private Kept of(String key, boolean out) {
        Kept one = kept.get(key);
        if (one == null || one.out != out) kept.put(key, one = new Kept(out, new Account(clock)));
        return one;
    }
}
