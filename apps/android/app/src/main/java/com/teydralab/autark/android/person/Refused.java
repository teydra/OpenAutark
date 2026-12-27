// Where a new device's request was refused lately (My ID, joining), as the desktop's runtime/person/join/refused.ts. The refused one may be
// the person's own, so the desk tries no digits there: until five minutes after the last refusal, whatever is held by then.
// Owns: the marks and their time. Never: whether a refusal counts, which requests digits are tried against (Desk).
package com.teydralab.autark.android.person;

import java.util.EnumMap;
import java.util.Map;

final class Refused {
    private final Timers timers;
    private final Runnable changed;
    private final Map<Held.Place, Object> marks = new EnumMap<>(Held.Place.class);

    Refused(Timers timers, Runnable changed) { this.timers = timers; this.changed = changed; }

    /** SERVER or NEAR; a scan has a place of its own and leaves no mark. */
    boolean at(Held.Place place) { return marks.containsKey(place); }

    void mark(Held.Place place) {
        Object before = marks.get(place);
        if (before != null) timers.clear(before);
        marks.put(place, timers.set(() -> { marks.remove(place); changed.run(); }, JoinWords.OPEN_MS));
        if (before == null) changed.run();
    }

    void stop() {
        for (Object timer : marks.values()) timers.clear(timer);
        marks.clear();
    }
}
