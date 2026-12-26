// A device that came in while another one was off makes itself known to that one (My ID, 24.12.2026), as the desktop's join/introduce.ts.
// Usually the device that let it in tells the others with the list. When that one is lost or wiped before it could, the two would never
// meet: each keeps lines only with devices it knows. A removal of the lost device would then take the new one out, and it would never hear
// it. So a device asks everybody in its list from whom it never had a word: it finds them by the number, as a new device does, and shows
// the way it was let in (ListAsk). The other one checks every step itself (Taking.meet).
// - First after half a minute, because the usual way is faster, then ever more rarely: the other one may be off for weeks.
// - It ends by itself as soon as each of them was heard once.
// Owns: when it asks, and whom. Never: what comes of the answer (Joining), lines (Links).
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

final class Introduce {
    private static final long MINUTE = 60_000;
    static final long[] ROUNDS = { MINUTE / 2, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 20 * MINUTE, 40 * MINUTE, 60 * MINUTE };

    interface Host {
        /** Keys that are in by the own list and from which nothing ever came. */
        List<String> unheard();
        /** Who answers for the own number now, by every way there is; `then` hears once. */
        void find(Consumer<List<JoinFinds.Met>> then);
        void ask(JoinFinds.Met met, String pub, Consumer<ListAsk.Answer> then);
        void took(String pub, ListAsk.Answer answer);
    }

    private final Host host;
    private final LongSupplier clock;
    private final Timers timers;
    private Object timer;
    private int round;
    /** Null: there was no round yet. */
    private Long last;
    private boolean busy;
    private boolean stopped;

    Introduce(Host host, LongSupplier clock, Timers timers) { this.host = host; this.clock = clock; this.timers = timers; }

    /** The list is another one, or a device was heard: is anybody left? */
    void look() { if (timer == null && !busy) rest(); }

    /** The network came back or the phone woke: the rests begin anew, but never two rounds within a minute. */
    void wake() {
        if (stopped || busy) return;
        round = 0;
        clear();
        rest();
    }

    void stop() { stopped = true; clear(); }

    private void clear() { if (timer != null) timers.clear(timer); timer = null; }

    private void rest() {
        if (stopped) return;
        if (unheard().isEmpty()) { round = 0; return; }
        long since = last == null ? MINUTE : Math.abs(clock.getAsLong() - last); // whichever way the clock moved
        timer = timers.set(() -> { timer = null; begin(); }, Math.max(ROUNDS[Math.min(round, ROUNDS.length - 1)], MINUTE - since));
    }

    private List<String> unheard() {
        try { return host.unheard(); } catch (RuntimeException unread) { return new ArrayList<>(); } // the record cannot be read: with the next look
    }

    private void begin() {
        busy = true;
        round++;
        last = clock.getAsLong();
        Set<String> whom = new LinkedHashSet<>(unheard());
        if (whom.isEmpty()) { over(); return; }
        try {
            host.find(all -> {
                List<Object[]> asks = new ArrayList<>();
                for (JoinFinds.Met met : all) for (Found.Device device : met.found.devices) asks.add(new Object[] { met, device.pub });
                next(asks, 0, whom);
            });
        } catch (RuntimeException broken) { over(); } // the next round
    }

    /** One after the other: who answered by one way is not asked by the other. */
    private void next(List<Object[]> asks, int from, Set<String> whom) {
        int at = from;
        while (at < asks.size() && !whom.contains((String) asks.get(at)[1])) at++;
        if (stopped || at == asks.size()) { over(); return; }
        int now = at;
        String pub = (String) asks.get(now)[1];
        try {
            host.ask((JoinFinds.Met) asks.get(now)[0], pub, answer -> {
                if (stopped) return;
                if (answer.is != ListAsk.Is.SILENT) { // else the other way may lead there
                    whom.remove(pub);
                    try { host.took(pub, answer); } catch (RuntimeException broken) { over(); return; }
                }
                next(asks, now + 1, whom);
            });
        } catch (RuntimeException broken) { over(); }
    }

    private void over() {
        if (!busy) return;
        busy = false;
        rest();
    }
}
