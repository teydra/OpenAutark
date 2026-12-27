// Digits that wait until this phone was at the server for a whole search (Reach), as the second half of the desktop's
// runtime/person/join/reach.ts. A new connection or a scan needs a fresh entry, even if digits are queued behind an earlier try. The group
// is local to this desk and its screen. Within a group a Cancel press belongs to just the one wait that offered it, never to a try.
// Owns: that wait and its group. Never: which requests get a try (Desk).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.util.List;
import java.util.function.Consumer;

final class EntryWait {
    private final Reach reach;
    private final Timers timers;
    private final Runnable changed;
    private String group = named();
    /** Null: no digits wait. */
    private String waiting;
    private Consumer<Boolean> then;

    EntryWait(Reach reach, Timers timers, Runnable changed) {
        this.reach = reach;
        this.timers = timers;
        this.changed = changed;
        reach.changed = () -> {
            if (reach.is() == Reach.Is.AWAY) { reset(); changed.run(); }
            else if (reach.is() == Reach.Is.THERE && waiting != null) { ends(true); changed.run(); }
        };
    }

    private static String named() { return Crypto.hex(Crypto.random(16)); }

    String group() { return group; }
    String waiting() { return waiting; }

    /** The desk announces a scan or the last request leaving; connection changes are announced above. */
    void reset() {
        group = named();
        ends(false);
    }

    void cancel(String id) {
        if (waiting == null || !waiting.equals(id)) return;
        ends(false);
        changed.run();
    }

    /** In a step of its own: whoever ends it is in the middle of a change. */
    private void ends(boolean proceed) {
        Consumer<Boolean> pending = then;
        waiting = null;
        then = null;
        if (pending != null) timers.set(() -> pending.accept(proceed), 0);
    }

    /** One at a time (Desk). Losing the last request or accepting a scan resets the group; other arrivals share the wait. `then` hears once. */
    void settled(String since, List<Held> open, Consumer<Boolean> then) {
        if (!since.equals(group)) { then.accept(false); return; }
        boolean scan = false;
        for (Held one : open) scan |= one.place == Held.Place.SCAN;
        if (reach.is() != Reach.Is.NEW || open.isEmpty() || scan) { then.accept(true); return; }
        waiting = named();
        this.then = then;
        changed.run();
    }
}
