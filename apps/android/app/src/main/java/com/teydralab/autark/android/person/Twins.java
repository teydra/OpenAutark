// One new device that asks both ways, with the server and without it: the person sees one request (29.12.2026), as the desktop's
// runtime/devices/typed-twins.ts. The old request names the new one, sealed (`ask2`). That proves nothing, since everybody at the relays
// reads those values there: it only ever hides the old request, and never gives it anything.
// Owns: which of the two is shown. Never: the requests themselves (Desk, Arrivals), digits, what is said to the other side.
// Goes with the server's half. On My ID's one thread.
package com.teydralab.autark.android.person;

import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

final class Twins {
    /** How long an old request waits for the new one of the same device. Where no relay can be reached it is shown then. */
    static final long WAITS_MS = 10_000;
    private static final int MOST = 256;

    /** HIDDEN: the other one stands there, or may still come. OVER: the other one was answered, and this one goes with it. */
    enum Is { SHOWN, HIDDEN, OVER }

    private final Timers timers;
    private final Runnable changed;
    private final Set<String> here = new HashSet<>();
    private final Set<String> over = new LinkedHashSet<>();
    private final Set<String> waited = new LinkedHashSet<>();
    private final Map<String, Object> waits = new HashMap<>();

    Twins(Timers timers, Runnable changed) { this.timers = timers; this.changed = changed; }

    /** How it stands with an old request that names `both`. The first look starts the wait. */
    Is of(String both) {
        if (over.contains(both)) return Is.OVER;
        if (here.contains(both)) return Is.HIDDEN;
        if (waited.contains(both)) return Is.SHOWN;
        if (!waits.containsKey(both)) {
            if (waits.size() >= MOST) return Is.SHOWN;
            waits.put(both, timers.set(() -> { waited(both); changed.run(); }, WAITS_MS));
        }
        return Is.HIDDEN;
    }

    /** The old one waited to the end and rang, so the new one takes its place without a sound. */
    boolean rang(String both) { return waited.contains(both); }

    void came(String both) { here.add(both); changed.run(); }

    /** `answered`: let in, declined or out of tries. Otherwise it only fell silent, and the old one may still be heard. */
    void ended(String both, boolean answered) {
        here.remove(both);
        if (answered) keep(over, both); else waited(both);
        changed.run();
    }

    void stop() {
        for (Object timer : waits.values()) timers.clear(timer);
        waits.clear();
    }

    private void waited(String both) {
        Object timer = waits.remove(both);
        if (timer != null) timers.clear(timer);
        keep(waited, both);
    }

    private static void keep(Set<String> set, String one) {
        if (set.size() >= MOST) set.remove(set.iterator().next());
        set.add(one);
    }
}
