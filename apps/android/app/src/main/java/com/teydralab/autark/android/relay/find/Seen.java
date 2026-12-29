// Owns: which messages of one root came before (29.12.2026): several relays bring the same one, and one may play it back.
// Never: more than its share of memory, however many come.
package com.teydralab.autark.android.relay.find;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

final class Seen {
    /** Longer than a message's `ts` may be off, so what is forgotten is refused for its age. */
    private static final long KEPT_MS = 10 * 60_000;
    private static final int MOST = 2_000;

    private final Due due;
    private final Map<String, Long> all = new LinkedHashMap<>();

    Seen(Due due) { this.due = due; }

    boolean isNew(String m) {
        long now = due.time.elapsed();
        if (all.containsKey(m)) return false;
        for (Iterator<Long> times = all.values().iterator(); times.hasNext(); ) {
            if (now - times.next() < KEPT_MS && all.size() < MOST) break;
            times.remove();
        }
        all.put(m, now);
        return true;
    }
}
