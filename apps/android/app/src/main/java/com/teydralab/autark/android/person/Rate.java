// How often in a minute something may be asked of the desk (My ID, joining), as the desktop's runtime/person/join/rate.ts.
// Owns: the counts of this minute, by name. Never: what a name stands for, or what happens to one that is too many.
package com.teydralab.autark.android.person;

import java.util.HashMap;
import java.util.Map;
import java.util.function.LongSupplier;

final class Rate {
    private static final long MINUTE = 60_000;

    private final LongSupplier clock;
    /** Of this minute alone: the names of the last one are gone. */
    private final Map<String, Integer> counts = new HashMap<>();
    private long from;

    Rate(LongSupplier clock) { this.clock = clock; }

    /** False: this one is too many. */
    boolean take(String what, int most) {
        boolean free = free(what, most);
        counts.merge(what, 1, Integer::sum);
        return free;
    }

    /** The same without counting it: for what counts only once it has failed. */
    boolean free(String what, int most) {
        long now = clock.getAsLong();
        if (now - from >= MINUTE || now < from) { from = now; counts.clear(); } // also when the clock was set back
        return counts.getOrDefault(what, 0) < most;
    }
}
