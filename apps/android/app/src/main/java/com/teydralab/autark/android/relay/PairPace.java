// One pairing, including account choice, every candidate and every reconnect.
// The server counts finds by source, not by socket. Other phones may still share the limit.
package com.teydralab.autark.android.relay;

import java.io.IOException;

final class PairPace {
    private final PhoneConnection.Pairing pairing;
    private final RemotePair.Sleep sleep;
    private final long[] recent = new long[10]; // oldest first, right aligned
    private int count;

    PairPace(PhoneConnection.Pairing pairing, RemotePair.Sleep sleep) {
        this.pairing = pairing;
        this.sleep = sleep;
    }

    /** Count even a lost reply. Starting the interval on receipt leaves room for network jitter. */
    synchronized void spent() {
        System.arraycopy(recent, 1, recent, 0, recent.length - 1);
        recent[9] = pairing.clock.getAsLong();
        if (count < recent.length) count++;
    }

    /** Seven fast (including two corrections), then spread the next two over the minute:
     *  no minute-long stall between pieces of a grant kept for only a minute. The tenth
     *  slot is for Back, whose connection will be killed in 3.5 s. */
    private synchronized long delay(boolean cancel) {
        long now = pairing.clock.getAsLong();
        if (cancel) return count < 10 ? 0 : recent[0] + 60_300 - now;
        long wait = 0;
        for (int n = 7; n <= Math.min(count, 9); n++)
            wait = Math.max(wait, recent[10 - n] + (n - 6) * 20_100L - now);
        return wait;
    }

    void before(boolean cancel) throws IOException {
        if (cancel) {
            if (delay(true) > 0) throw new IOException("Too many searches.");
            return;
        }
        while (!pairing.cancelled) {
            long ms = delay(false);
            if (ms <= 0) return;
            try { sleep.of(Math.min(ms, 50)); }
            catch (InterruptedException stopped) { Thread.currentThread().interrupt(); throw new IOException("Interrupted"); }
        }
        throw new IOException("Cancelled.");
    }
}
