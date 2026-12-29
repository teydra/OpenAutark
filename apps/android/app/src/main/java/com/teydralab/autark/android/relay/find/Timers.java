// Owns: what one machine still waits for (29.12.2026), so that its end takes back all of it at once. On Due's thread.
// Never: what comes then.
package com.teydralab.autark.android.relay.find;

import java.util.HashSet;
import java.util.Set;

final class Timers {
    private final Due due;
    private final Set<Due.Timer> all = new HashSet<>();

    Timers(Due due) { this.due = due; }

    Due.Timer after(long ms, Runnable work) {
        Due.Timer[] timer = new Due.Timer[1];
        timer[0] = due.after(ms, () -> { all.remove(timer[0]); work.run(); });
        all.add(timer[0]);
        return timer[0];
    }

    /** `timer` may be null or over. */
    void off(Due.Timer timer) {
        all.remove(timer);
        due.off(timer);
    }

    void clear() {
        for (Due.Timer timer : all) due.off(timer);
        all.clear();
    }
}
