// How a new device finds the devices of a number (My ID, joining), as the desktop's runtime/person/join/search.ts: once at the start, and
// for a typed number again and again while its digits stand, because a person often opens her other device only when she sees them.
// - The digits stand only while the last search that got its whole answer began less than FRESH_MS ago. An older device waits as long after
//   it came to the server before it tries digits: whoever may enter them was there for a whole search.
// - After sleep an answer may arrive before a timer that was due long ago. The same cutoff applies to both the search and its request.
// - A search has its answer once the server said who is there and every device asked in it has answered.
// - The server counts a search that finds nobody, and lets an address rest after too many. So a run makes only a few of those; then it
//   searches no more and its digits end by themselves.
// Owns: when it searches, and the end of digits nobody vouches for any more. Never: whom it asks and what a refusal means (JoinRequest).
// On My ID's one thread.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

final class JoinSearch {
    static final long CONNECT_MS = 10_000;
    /** From the beginning of one search to the next. The server takes ten a minute. */
    static final long SEARCH_MS = 10_000;
    /** How many searches of one run may find nobody. */
    static final int MISSES = 4;
    private static final Runnable NOTHING = () -> {};

    private static final class Failed {
        final JoinStop why;
        final long waitMs;
        Failed(JoinStop why, long waitMs) { this.why = why; this.waitMs = waitMs; }
    }
    /** When the next search may begin. */
    private static final class Pause { boolean over; Runnable then; }

    /** Typed: it goes on searching. A scanned code names its device, which was asked at the start. */
    private final boolean typed;
    private final String number;
    private final JoinFinds.Server line;
    private final JoinRequest request;
    /** Null: there is no own network to look at. */
    private final JoinFinds.Around near;
    private final LongSupplier clock;
    private final Timers timers;
    /** The run ends with this. */
    private final Consumer<JoinStop> ends;
    private final int most;

    private final Set<Object> running = new HashSet<>();
    private boolean over;
    private int misses;
    private Pause next = new Pause();
    /** Ends the digits when no later search gets its answer in time. */
    private Object stale;
    /** Why the last search got none. */
    private JoinStop why = JoinStop.of(JoinStop.Why.NOBODY);
    private boolean open;
    private boolean nearDone;
    private boolean serverDone;
    private boolean listening;

    /** `most`: how many of its searches may find nobody. */
    JoinSearch(JoinRequest.To to, JoinFinds.Server line, JoinRequest request, JoinFinds.Around near, LongSupplier clock, Timers timers, Consumer<JoinStop> ends, int most) {
        this.most = most;
        typed = to.code == null;
        number = to.number;
        this.line = line;
        this.request = request;
        this.near = near;
        this.clock = clock;
        this.timers = timers;
        this.ends = ends;
        next.over = true;
    }

    void stop() {
        over = true;
        if (near != null) near.stop();
        for (Object timer : running) timers.clear(timer);
        running.clear();
    }

    void run() {
        List<Runnable> early = new ArrayList<>();
        open = !typed;
        if (near == null) nearDone = true;
        else near.look((found, by, way) -> {
            Runnable add = () -> request.add(found, by, way, false, NOTHING);
            if (open) add.run(); else early.add(add);
        }, () -> { nearDone = true; complete(); });
        Runnable both = second(this::again); // it does not wait for the own network, which may take its time
        server(false, failed -> {
            if (over) return;
            if (failed != null && typed) { ends.accept(failed.why); return; }
            open = true;
            for (Runnable add : early) add.run();
            early.clear();
            serverDone = true;
            complete();
            both.run();
        }, both);
    }

    private void complete() { if (nearDone && serverDone) request.complete(); }

    /** Begins only once every ask of the search before has its answer: a later list renews nothing that still waits. */
    private void again() {
        if (!typed || over || request.proved() || misses >= most) return;
        after(next, () -> {
            if (!current()) return;
            // A retry after a short wait need not wait for the own network, or start a second look around it.
            if (near != null && !listening) {
                listening = true;
                near.look((found, by, way) -> request.add(found, by, way, true, NOTHING), () -> listening = false);
            }
            long[] wait = { 0 };
            Runnable both = second(() -> {
                if (over) return;
                if (wait[0] > 0) next = pause(wait[0]);
                again();
            });
            server(true, failed -> { if (failed != null) wait[0] = failed.waitMs; both.run(); }, both);
        });
    }

    /** One search at the server. `then` hears what it said (null: it did not fail); `answered`: every device asked in it has answered. */
    private void server(boolean later, Consumer<Failed> then, Runnable answered) {
        Consumer<Failed> done = failed -> { then.accept(failed); answered.run(); };
        line.ready(CONNECT_MS, ready -> {
            long begun = clock.getAsLong();
            if (!current(begun)) { done.accept(null); return; }
            if (!ready) { done.accept(failed(JoinStop.of(JoinStop.Why.OFFLINE), 0)); return; }
            if (typed) {
                next = pause(SEARCH_MS);
                if (!later) limit(begun, begun); // the first search has to answer in time too
            }
            line.find(number, new JoinFinds.Answer() {
                @Override public void found(Found found, JoinRequest.By by, JoinRequest.Ask way) {
                    if (!current()) { done.accept(null); return; }
                    request.add(found, by, way, later, () -> { round(begun, later); answered.run(); });
                    then.accept(null);
                }
                @Override public void nobody() {
                    if (!current()) { done.accept(null); return; }
                    misses++;
                    round(begun, later);
                    done.accept(null);
                }
                @Override public void no(String code, long wait) {
                    if (!current()) { done.accept(null); return; }
                    if (!JoinWords.BLOCKED.equals(code) && !JoinWords.RATE_LIMITED.equals(code)) { done.accept(failed(JoinStop.of(JoinStop.Why.OFFLINE), 0)); return; }
                    long ms = (wait > 0 ? wait : 60) * 1_000;
                    done.accept(failed(JoinStop.until(JoinStop.Why.BUSY, clock.getAsLong() + ms), ms));
                }
            });
        });
    }

    /** Every device asked in the search that began then has answered. */
    private void round(long begun, boolean later) {
        long now = clock.getAsLong();
        if (!current(now)) return;
        // A local failure is no answer. Until a whole round replies the deadline from before stands.
        if (typed && !request.answered()) { why = JoinStop.of(JoinStop.Why.BUSY); return; }
        if (typed && later) limit(begun, now);
        why = JoinStop.of(misses >= most ? JoinStop.Why.NOBODY : JoinStop.Why.BUSY);
    }

    private Failed failed(JoinStop reason, long waitMs) {
        why = reason;
        if (waitMs == 0 && !over) next = pause(SEARCH_MS);
        return new Failed(reason, waitMs);
    }

    private boolean current() { return current(clock.getAsLong()); }
    private boolean current(long now) { return !over && (!typed || (!request.proved() && request.inTime(now))); }

    private void limit(long begun, long now) {
        long until = Math.min(begun, now) + JoinWords.FRESH_MS; // the clock may have been set back since it began
        if (stale != null) { running.remove(stale); timers.clear(stale); }
        Runnable expire = () -> {
            if (over || request.proved()) return;
            stop(); // closing the run may call back into this
            ends.accept(why);
        };
        request.limitSearch(until, expire);
        stale = set(expire, until - now);
    }

    private Object set(Runnable work, long ms) {
        Object[] timer = new Object[1];
        timer[0] = timers.set(() -> { running.remove(timer[0]); work.run(); }, ms);
        running.add(timer[0]);
        return timer[0];
    }

    private Pause pause(long ms) {
        Pause pause = new Pause();
        set(() -> { pause.over = true; if (pause.then != null) pause.then.run(); }, ms);
        return pause;
    }

    private static void after(Pause pause, Runnable work) { if (pause.over) work.run(); else pause.then = work; }

    /** Runs `work` at the second call. */
    private static Runnable second(Runnable work) {
        int[] left = { 2 };
        return () -> { if (--left[0] == 0) work.run(); };
    }
}
