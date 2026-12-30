// A new device asks two ways at once (My ID, joining, 29.12.2026), as the desktop's join/lanes.ts: the new one over the public relays and
// the home network (relay/find/Pairing), and the old one through the server and the own network (JoinRequest, JoinSearch), which only
// versions before it understand. Whichever proves first lets it in.
// - One claim, taken on My ID's one thread: the new way when its right proof is heard here, the old one when its request has its one right
//   proof. What the other way brings after that is turned away before this device gave its word, so nobody stores it twice.
// - One set of digits: four for the new way, their first two for the old one. The sealed old request names the new one (`ask2`), so a
//   device that hears both shows it once.
// - What goes wrong on the old way empties that way alone, and it is tried again while the digits stand: the server may be away for good. A
//   wrong proof there, or the person's no, ends both. "Nobody answered" is said when both have nothing.
// - A code of the new kind names no number, so it goes the new way alone; one of the old kind goes the old way alone.
// Owns: the two ways of one request, the digits, the claim. Never: this device's word and the list (JoinRun), a proof.
// The server's half goes in one cut: "the old way" below and all that names it, with JoinRequest, JoinSearch, JoinLine and NearAsk's dial.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Asker;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Rules;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class JoinLanes {
    /** From one look for places on the own network to the next. */
    static final long PLACES_MS = 5_000;
    /** The old way once more after a search that found nobody. The server counts those. */
    static final long NOBODY_MS = 30_000;
    /** A shown code lies in front of the person: whoever shows it answers soon or not at all. */
    static final long SCAN_MS = 60_000;

    /** The new way's door. A test has one of its own. */
    interface Door {
        /** Four, for one request. */
        String digits();
        /** `want`: ProofV2.DEVICE or PERSON. The app hears everything on a thread of its own. */
        Asked ask(String want, Pairing.To to, List<String> places, Rules.Self me, Map<String, Object> about, Asker.App app);
    }
    interface Asked {
        /** Which request this is, as both sides name it. */
        String both();
        /** Somebody of that number listens there, "address:port". */
        void at(String place);
        void stop();
    }

    /** Null without a pairing: then there is only the old way. */
    static Door door(Pairing pairing) {
        return pairing == null ? null : new Door() {
            @Override public String digits() { return Pairing.newDigits(); }
            @Override public Asked ask(String want, Pairing.To to, List<String> places, Rules.Self me, Map<String, Object> about, Asker.App app) {
                Pairing.Asking asking = pairing.ask(want, to, places, me, about, app);
                return new Asked() {
                    @Override public String both() { return asking.q + "|" + asking.rk; }
                    @Override public void at(String place) { asking.at(place); }
                    @Override public void stop() { asking.stop(); }
                };
            }
        };
    }

    /** This device's word for the one that proved it; or null and why it gives none. */
    interface Word { void of(String sig, JoinStop.Why no); }

    /** What the run does. One of right, stopped and out comes, once; none after `stop`, and when `took` said yes. */
    interface Runner {
        JoinFinds.Server line();
        /** Null: there is no own network. */
        JoinFinds.Around near(JoinRequest.To to);
        Notes.Card card();
        /** `at`: when it proved the digits. */
        void word(Rules.Met by, long at, Word then);
        /** `held` false: this was no list it can stand in. */
        void took(Rules.Met by, Object list, Notes.Card card, Consumer<Boolean> held);
        /** Proved the old way, and nothing was said yet. */
        void right(JoinRequest.Right right);
        void stopped(JoinStop why);
        /** Its word went out the new way and no list came. `no`: that device itself said that it did not let it in. */
        void out(Rules.Met by, JoinStop.Why no);
        void changed();
    }

    private enum Claim { NEW, OLD }

    private final JoinRequest.To to;
    private final String key;
    private final Rules.Self me;
    private final Door door;
    private final Tries tries;
    private final LongSupplier clock;
    private final Timers timers;
    private final Supplier<String> two;
    private final Runner runner;

    private final Set<Object> running = new HashSet<>();
    private boolean over;
    private Claim claimed;
    // the new way
    private Asked asked;
    private JoinFinds.Around places;
    private String digits;
    private long until;
    private boolean counted;
    private Rules.Met by;
    private long at;
    private boolean out;
    private boolean keeping;
    // the old way
    private JoinRequest request;
    private JoinSearch search;
    private boolean older;
    private JoinStop why;

    /** `key`: the one this device joins with, and `me` signs with it, on any thread. `two`: the old way's digits where it is alone. */
    JoinLanes(JoinRequest.To to, String key, Rules.Self me, Door door, Tries tries, LongSupplier clock, Timers timers, Supplier<String> two, Runner runner) {
        this.to = to;
        this.key = key;
        this.me = me;
        this.door = door;
        this.tries = tries;
        this.clock = clock;
        this.timers = timers;
        this.two = two;
        this.runner = runner;
    }

    boolean proved() { return claimed != null || request != null && request.proved(); }

    /** Null: there are none to show. */
    String digits() { return over ? null : asked != null ? digits : request == null ? null : request.digits(); }
    long until() { return asked != null ? until : request == null ? 0 : request.shownUntil(); }
    /** Beside four digits: a device that knows only the old way holds the request too and takes the first two. */
    boolean older() { return !over && asked != null && digits != null && request != null && request.digits() != null; }

    void run() {
        if (door != null && to.code == null) begin();
        if (over) return;
        if (to.qr == null) old(0);
        else if (asked == null) end(() -> runner.stopped(JoinStop.of(JoinStop.Why.OFFLINE)));
    }

    void stop() {
        if (over) return;
        over = true;
        shut();
    }

    // ---------------------------------------------------------------- the new way

    private void begin() {
        boolean typed = to.qr == null;
        String four = typed ? door.digits() : null;
        Map<String, Object> dev = runner.card().map();
        dev.put("pub", key);
        try {
            asked = door.ask(ProofV2.DEVICE, typed ? Pairing.To.number(to.number, four) : Pairing.To.qr(to.qr), typed ? Collections.emptyList() : to.qr.at, me, Json.map("dev", dev), new Asker.App() {
                @Override public void wrong(int left) { here(JoinLanes.this::count); }
                @Override public void found(Rules.Met taker) { here(() -> claim(taker)); }
                @Override public void join(Rules.Met taker, Rules.Self self, Consumer<String> sig) { here(() -> word(taker, sig)); }
                @Override public void keep(Map<String, Object> done, Rules.Met taker, Asker.Kept kept) { here(() -> took(done, taker, kept)); }
                @Override public void end(String why) { if (why != null) here(() -> newOver(why)); }
            });
        } catch (RuntimeException broken) { return; } // the old way is left
        digits = four;
        until = clock.getAsLong() + Rules.REQUEST_FOR;
        if (typed) places();
        else later(() -> { if (claimed == null) end(() -> runner.stopped(JoinStop.of(JoinStop.Why.SCAN))); }, SCAN_MS);
        runner.changed();
    }

    /** The door speaks on its own thread. In here everything runs on My ID's, in the order it was said. */
    private void here(Runnable work) { timers.set(work, 0); }

    private void claim(Rules.Met taker) {
        if (over || claimed != null) return; // `word` turns it away
        claimed = Claim.NEW;
        by = taker;
        at = clock.getAsLong();
        endOld();
        endPlaces();
        runner.changed();
    }

    private void word(Rules.Met taker, Consumer<String> sig) {
        if (over || claimed != Claim.NEW || by != taker) { if (asked != null) asked.stop(); return; } // it hears that this has ended
        runner.word(taker, at, (given, no) -> {
            if (over) return;
            if (given == null) { end(() -> runner.stopped(JoinStop.of(no == null ? JoinStop.Why.LATE : no))); return; }
            out = true;
            sig.accept(given);
        });
    }

    private void took(Map<String, Object> done, Rules.Met taker, Asker.Kept kept) {
        if (over) { kept.no(); return; }
        keeping = true; // from here on `stop` leaves it alone: the other one must not hear that it ended
        runner.took(taker, done.get("list"), Notes.Card.of(done.get("dev")), held -> {
            keeping = false;
            if (held) kept.yes(null); else kept.no();
        });
    }

    /** Where devices of that number listen on the own network, for as long as it asks: the other one is often opened later. */
    private void places() {
        if (over || claimed != null || asked == null) return;
        if (places == null) places = runner.near(to);
        if (places == null) return;
        places.places(asked::at, () -> later(this::places, PLACES_MS));
    }

    private void endPlaces() {
        if (places != null) places.stop();
        places = null;
    }

    /** One request counts once, however many of its three tries were wrong. */
    private void count() {
        if (counted || !to.typed()) return;
        counted = true;
        tries.wrong(to.number);
    }

    private void newOver(String how) {
        if (over || claimed == Claim.OLD) return;
        if (claimed == Claim.NEW) {
            JoinStop.Why no = "declined".equals(how) ? JoinStop.Why.DECLINED : "busy".equals(how) ? JoinStop.Why.FULL : null;
            end(out ? () -> runner.out(by, no) : () -> runner.stopped(JoinStop.of(JoinStop.Why.LATE)));
            return;
        }
        if (to.qr != null) { end(() -> runner.stopped(JoinStop.of(JoinStop.Why.SCAN))); return; }
        if ("wrong".equals(how)) {
            count();
            end(() -> runner.stopped(JoinStop.of(JoinStop.Why.NO_MATCH)));
            return;
        }
        boolean held = older || request != null && request.digits() != null;
        asked = null;
        endPlaces();
        if (request != null && request.proved()) return; // the old way has its proof and only waits for the others
        // The time is over for both. What the old way met is said where it helps; that the server is away is no news here.
        boolean helps = why != null && why.why != JoinStop.Why.OFFLINE && why.why != JoinStop.Why.NOBODY && why.why != JoinStop.Why.LATE;
        JoinStop met = helps ? why : JoinStop.of(held ? JoinStop.Why.LATE : JoinStop.Why.NOBODY);
        end(() -> runner.stopped(met));
    }

    // ---------------------------------------------------------------- the old way, through the server

    private void old(int round) {
        JoinRequest[] mine = new JoinRequest[1];
        Consumer<JoinStop> ended = stop -> {
            if (over || claimed != null || request != mine[0]) return;
            endOld();
            oldOver(stop, round);
        };
        mine[0] = request = new JoinRequest(to, key, tries, clock, timers, () -> {
            if (request != null && request.digits() != null) older = true;
            runner.changed();
        }, new JoinRequest.Outcome() {
            @Override public void right(JoinRequest.Right right) {
                if (over || claimed != null) { right.talk.end(JoinWords.CANCELLED); return; }
                claimed = Claim.OLD;
                end(() -> runner.right(right));
            }
            @Override public void stopped(JoinStop stop) { ended.accept(stop); }
        }, asked == null ? two.get() : digits.substring(0, 2), asked == null ? null : asked.both());
        search = new JoinSearch(to, runner.line(), request, runner.near(to), clock, timers, ended, round == 0 ? JoinSearch.MISSES : 1);
        search.run();
    }

    private void oldOver(JoinStop stop, int round) {
        if (asked == null || stop.why == JoinStop.Why.NO_MATCH || stop.why == JoinStop.Why.DECLINED) { end(() -> runner.stopped(stop)); return; }
        why = stop;
        long wait = stop.again != 0 ? Math.max(JoinSearch.SEARCH_MS, stop.again - clock.getAsLong())
            : stop.why == JoinStop.Why.OFFLINE ? JoinSearch.SEARCH_MS : stop.why == JoinStop.Why.NOBODY ? NOBODY_MS : 0;
        if (wait > 0) later(() -> { if (claimed == null && asked != null) old(round + 1); }, wait);
        runner.changed();
    }

    private void endOld() {
        JoinSearch looks = search;
        JoinRequest asks = request;
        search = null;
        request = null;
        if (looks != null) looks.stop();
        if (asks != null) asks.cancel(JoinWords.CANCELLED);
    }

    // ----------------------------------------------------------------

    private void end(Runnable tell) {
        if (over) return;
        over = true;
        shut();
        tell.run();
    }

    private void shut() {
        for (Object timer : running) timers.clear(timer);
        running.clear();
        endOld();
        endPlaces();
        if (!keeping && asked != null) asked.stop();
    }

    private void later(Runnable work, long ms) {
        if (over) return;
        Object[] timer = new Object[1];
        timer[0] = timers.set(() -> { running.remove(timer[0]); work.run(); }, ms);
        running.add(timer[0]);
    }
}
