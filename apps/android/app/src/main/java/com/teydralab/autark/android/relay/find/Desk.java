// Owns: the desk of a device that others ask to be let in (29.12.2026), as the PC's shared/link/typed/desk.ts: one per root it listens
// on, a number, a QR code or a join code; its places, which request digits go to, when one has gone. On Due's thread.
// - Anybody can ask under a number, as often as he likes. So a few places, first come: nobody pushes another one out, and who finds
//   no place hears nothing, like everybody before the digits are typed.
// - Who was refused may be the person's own device. For five minutes after that no digits go to a request from the internet: else a
//   stranger who sits in the place gets them as his guess. One on the own network has a place of its own and still takes them.
// - The same `q` by both ways is one request. The same `q` with anything else changed is somebody else, and counts as refused.
// - With a QR or join code the secret is here already, so it goes on without anybody typing.
// Never: a socket, a screen, what is given to whom, when it rings.
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

public final class Desk {
    /** Who lets in. Called on Due's thread: whatever takes longer goes to a thread of its own, answers come from any. */
    public interface App {
        /** R or the company key as it is right now, and `chain`, what leads from it to this device's key. */
        String id();
        List<?> chain();
        /** Lets the device or person in, or says why not. Once for a request, after every check. */
        void admit(Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer);
        /** The friend's note came back and holds. */
        default void back(Map<String, Object> note) {}
        /** What a screen may show now, the nearest first; `crowded`: one from the internet found no place in the last five minutes. */
        default void changed(List<Rules.Asked> asked, boolean crowded) {}
        /** A new request has a place: it may ring. */
        default void came(Rules.Asked asked) {}
        /** `why` null: let in. Else gone (it stopped asking before anybody proved anything), wrong, late, declined, busy, ended or stopped. */
        default void over(Rules.Asked asked, String why) {}
    }

    /** How long a refusal counts, and how long an ended request is remembered. */
    private static final long CROWDED_FOR = 5 * 60_000, REMEMBER = 10 * 60_000;

    private static final class Held {
        Map<String, Object> ask;
        boolean home, checking;
        Taker taker;
        Due.Timer gone;
        Rules.Asked asked() {
            return new Rules.Asked((String) ask.get("q"), (String) ask.get("rk"), (String) ask.get("want"), (String) ask.get("kind"), home, taker.left, checking, taker.key != null);
        }
    }

    private final Due due;
    private final Rules.Carrier carrier;
    private final String place;
    private final Roots.Meeting began;
    private final Rules.Self me;
    private final Collection<String> takes;
    private final int places;
    private final byte[] secret;
    private final long lasts;
    private final App app;
    private final Timers timers;
    private final List<Held> held = new ArrayList<>();
    private final Set<String> ended = new HashSet<>();
    private Due.Timer crowded;
    private boolean stopped;

    /** `takes`: what may be asked for under this root, the rest is dropped; `places`: for each way; `secret`: the QR's or code's, null: a
        person types. */
    Desk(Due due, Rules.Carrier carrier, String place, Roots.Meeting began, Rules.Self me, Collection<String> takes, int places, byte[] secret, long lasts, App app) {
        this.due = due; this.carrier = carrier; this.place = place; this.began = began; this.me = me; this.takes = takes; this.places = places;
        this.secret = secret; this.lasts = lasts; this.app = app;
        timers = new Timers(due);
    }

    void hear(Map<String, Object> ask, boolean home) {
        String q = (String) ask.get("q");
        if (stopped || !takes.contains(ask.get("want")) || ended.contains(q)) return;
        Held same = find(q);
        if (same != null) {
            for (String field : new String[] {"rk", "kind", "want"}) if (!same.ask.get(field).equals(ask.get(field))) { refuse(home); return; }
            waitFor(same);
            if (home && !same.home && free(true)) {
                same.home = true;
                changed();
            }
            return;
        }
        if (!free(home)) { refuse(home); return; }
        Held one = new Held();
        one.ask = ask;
        one.home = home;
        one.taker = new Taker(due, carrier, ask, place, began, me, app.id(), app.chain(), lasts, new Taker.Host() {
            @Override public void admit(Map<String, Object> mine, Rules.Met on, Taker.Answer answer) { app.admit(one.asked(), mine, on, answer); }
            @Override public void back(Map<String, Object> note) { app.back(note); }
            @Override public void end(String why) { leave(one, why); }
        });
        held.add(one);
        waitFor(one);
        changed();
        app.came(one.asked());
        if (secret != null) goOn(one, 0);
    }

    /** The person typed the digits for this request. `entered`: right, wrong (it can be tried again), over (that was the last try),
        crowded (others were refused, nothing was tried) or gone. */
    void enter(String q, byte[] digits, Consumer<String> entered) {
        Held one = find(q);
        if (one == null || one.checking || one.taker.key != null) entered.accept("gone");
        else if (!one.home && crowded != null) entered.accept("crowded");
        else attempt(one, digits, entered);
    }

    /** The person says no. Before a right proof the other side hears nothing of it. */
    void decline(String q) {
        Held one = find(q);
        if (one != null) one.taker.stop();
    }

    void stop() {
        if (stopped) return;
        stopped = true;
        for (Held one : new ArrayList<>(held)) one.taker.stop();
        timers.clear();
        crowded = null;
    }

    // ----------------------------------------------------------------

    private Held find(String q) {
        for (Held one : held) if (one.ask.get("q").equals(q)) return one;
        return null;
    }

    private void changed() {
        List<Rules.Asked> all = new ArrayList<>();
        for (Held one : held) if (one.home) all.add(one.asked());
        for (Held one : held) if (!one.home) all.add(one.asked());
        app.changed(all, crowded != null);
    }

    private void attempt(Held one, byte[] digits, Consumer<String> entered) {
        one.checking = true;
        timers.off(one.gone);
        changed();
        one.taker.take(digits, right -> {
            one.checking = false;
            boolean over = !right && (!held.contains(one) || one.taker.left == 0);
            if (!right && !over) waitFor(one);
            if (!over) changed();
            entered.accept(right ? "right" : over ? "over" : "wrong");
        });
    }

    private void goOn(Held one, int tried) {
        if (tried < Rules.TRIES) attempt(one, secret, entered -> { if (entered.equals("wrong")) goOn(one, tried + 1); });
    }

    private boolean free(boolean home) {
        int sit = 0;
        for (Held one : held) if (one.home == home) sit++;
        return sit < places;
    }

    private void refuse(boolean home) {
        if (home) return;
        boolean before = crowded != null;
        timers.off(crowded);
        crowded = timers.after(CROWDED_FOR, () -> { crowded = null; changed(); });
        if (!before) changed();
    }

    /** It has gone when no `ask` comes any more. Not while digits are looked at: the asker is silent then because it found them right. */
    private void waitFor(Held one) {
        timers.off(one.gone);
        if (one.checking || one.taker.key != null) return;
        one.gone = timers.after(Rules.ASK_GONE, () -> { leave(one, "gone"); one.taker.stop(); });
    }

    private void leave(Held one, String why) {
        if (!held.remove(one)) return;
        timers.off(one.gone);
        String q = (String) one.ask.get("q");
        ended.add(q);
        if (!stopped) timers.after(REMEMBER, () -> ended.remove(q));
        app.over(one.asked(), why);
        changed();
    }
}
