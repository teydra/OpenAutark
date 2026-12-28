// Owns: when a connection asks for the company's list of PCs once more, because a runtime runs on this phone that the list does not
// name (28.12.2026). "Run agents on this phone" makes the phone one more PC of its company while the link to the others stands,
// and the list came with that link: without asking again the runtime in here was not dialed until the next link.
// The runtime may also belong to another company of this phone, whose PCs this connection never lists: so it asks a few times
// for each start of the runtime (each has its own port) and then rests.
// Never: asks itself (PhoneConnection.onUnlisted), or decides which PCs the phone trusts. One thread only, the connection's.
package com.teydralab.autark.android.relay;

import java.util.HashMap;
import java.util.Map;

final class Unlisted {
    /** The pause before each question; the company may take a moment to know its new PC. */
    static final long[] PAUSES_MS = { 0, 3_000, 15_000, 60_000 };

    private static final class Asked {
        final int port;
        int times;
        long last;
        Asked(int port) { this.port = port; }
    }

    private final Map<String, Asked> asked = new HashMap<>();

    /** `missing`: the runtimes on this phone that the list does not name, each with its port. True: ask now (counted as asked). */
    boolean due(Map<String, Integer> missing, long now) {
        asked.keySet().retainAll(missing.keySet());
        boolean due = false;
        for (Map.Entry<String, Integer> one : missing.entrySet()) {
            Asked before = asked.get(one.getKey());
            if (before == null || before.port != one.getValue()) asked.put(one.getKey(), before = new Asked(one.getValue()));
            if (before.times >= PAUSES_MS.length || before.times > 0 && now - before.last < PAUSES_MS[before.times]) continue;
            before.times++;
            before.last = now;
            due = true;
        }
        return due;
    }

    /** How long the connection may rest before the next question; Long.MAX_VALUE: none is left. */
    long waitMs(long now) {
        long wait = Long.MAX_VALUE;
        for (Asked one : asked.values())
            if (one.times < PAUSES_MS.length) wait = Math.min(wait, Math.max(1, one.last + PAUSES_MS[one.times] - now));
        return wait;
    }
}
