// Test helper: the new way between phones that run here (29.12.2026), without a relay and on the test's one clock, so that a test can put any
// step of it beside any step of the old way. It says what relay/find's Asker and Desk say, in their order; their own tests and the run against
// the PC's code prove the ceremony itself.
// Owns: who hears whom, the digits or value that are compared, the order of what both sides are told. Never: a rule of My ID.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Asker;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Rules;
import com.teydralab.autark.android.relay.find.Taker;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class PlayedAir {
    private final Time time;
    /** So long each word takes. */
    long slow;
    /** Nothing gets through. */
    boolean away;
    /** The word that lets in does not come back. */
    boolean losesDone;
    /** The note a friend gives back does not arrive. */
    boolean losesBack;
    /** What the next request shows. */
    String next = "4217";
    final List<Ear> ears = new ArrayList<>();
    final List<Request> requests = new ArrayList<>();

    /** The messages between friends' devices. */
    final FriendAir friends;

    PlayedAir(Time time) { this.time = time; friends = new FriendAir(time); }

    Joining.Doors doors() {
        return new Joining.Doors() {
            @Override public JoinLanes.Door asks() {
                return new JoinLanes.Door() {
                    @Override public String digits() { return next; }
                    @Override public JoinLanes.Asked ask(String want, Pairing.To to, List<String> places, Rules.Self me, Map<String, Object> about, Asker.App app) { return new Request(want, to, me, about, app); }
                };
            }
            @Override public FriendPost post(String me, FriendPost.To to) { return friends.post(me, to); }
            @Override public Arrivals.Door takes() {
                return new Arrivals.Door() {
                    @Override public Arrivals.Listening number(String number, List<String> takes, Rules.Self me, Arrivals.App app) { return new Ear(plain(number), null, takes, me, app); }
                    @Override public Arrivals.Listening code(byte[] value, String takes, Rules.Self me, Arrivals.App app) { return new Ear(null, value, Collections.singletonList(takes), me, app); }
                };
            }
        };
    }

    private static String plain(String number) { return number.replaceAll("[^0-9]", ""); }
    private void soon(Runnable work) { if (slow > 0) time.set(() -> time.post(work), slow); else time.post(work); }

    /** One device that wants in, or a friend's that asks. */
    final class Request implements JoinLanes.Asked {
        final String q = Crypto.b64url(Crypto.random(16)), rk = Crypto.b64url(Crypto.random(32));
        private final String want, number;
        private final byte[] secret;
        private final Rules.Self me;
        private final Map<String, Object> about;
        final Asker.App app;
        private int left = 3;
        private Ear won;
        private boolean over;

        Request(String want, Pairing.To to, Rules.Self me, Map<String, Object> about, Asker.App app) {
            this.want = want;
            number = of(to, "number") == null ? null : plain((String) of(to, "number"));
            secret = (byte[]) of(to, "secret");
            this.me = me;
            this.about = about;
            this.app = app;
            requests.add(this);
            soon(this::asks);
            time.set(() -> end(won == null ? "silent" : "late"), Rules.REQUEST_FOR);
        }

        /** It is heard by whoever listens, now and every ten seconds. */
        private void asks() {
            if (over || won != null) return;
            if (!away) for (Ear ear : new ArrayList<>(ears)) ear.hears(this);
            time.set(this::asks, 10_000);
        }

        void end(String why) {
            if (over) return;
            over = true;
            app.end(why);
            for (Ear ear : new ArrayList<>(ears)) {
                if (why != null) soon(() -> ear.gone(this));
                else if (ear != won) time.set(() -> ear.gone(this), 30_000); // the others notice that it asks no more
            }
        }

        @Override public String both() { return q + "|" + rk; }
        @Override public void at(String place) {}
        @Override public void stop() { time.post(() -> end("stopped")); }
    }

    /** One device that lets others in, under its number or with a value. */
    final class Ear implements Arrivals.Listening {
        private final String number;
        private final byte[] value;
        private final List<String> takes;
        private final Rules.Self me;
        private final Arrivals.App app;
        private Request held;
        private int left;
        private boolean checking;
        private boolean closed;
        private final List<Request> had = new ArrayList<>();

        Ear(String number, byte[] value, List<String> takes, Rules.Self me, Arrivals.App app) { this.number = number; this.value = value; this.takes = takes; this.me = me; this.app = app; ears.add(this); }

        private Rules.Asked asked(Request one) {
            Object dev = one.about.get("dev");
            return (Rules.Asked) made(Rules.Asked.class, one.q, one.rk, one.want, dev == null ? "phone" : String.valueOf(((Map<?, ?>) dev).get("kind")), false, left, checking, false);
        }

        void hears(Request one) {
            if (closed || held != null || had.contains(one) || !takes.contains(one.want)) return;
            if (number == null ? one.number != null || !Arrays.equals(value, one.secret) : !number.equals(one.number)) return;
            had.add(one);
            held = one;
            left = 3;
            if (number == null) { proves(one, said -> {}); return; }
            app.came(asked(one));
            shows();
        }

        private void shows() { app.changed(held == null ? new ArrayList<>() : new ArrayList<>(Arrays.asList(asked(held))), false); }

        void gone(Request one) { if (held == one) leaves(one, checking ? "ended" : "gone"); }

        private void leaves(Request one, String why) {
            held = null;
            app.over(asked(one), why);
            checking = false;
            if (number != null) shows();
        }

        @Override public void enter(String q, String digits, Consumer<String> entered) {
            time.post(() -> {
                Request one = held;
                if (one == null || checking || !one.q.equals(q)) { entered.accept("gone"); return; }
                boolean right = Arrays.equals(ProofV2.secret(digits), one.secret);
                checking = true;
                shows();
                soon(() -> {
                    if (held != one) { entered.accept("gone"); return; }
                    if (right) { proves(one, entered); return; }
                    checking = false;
                    left--;
                    one.left--;
                    if (one.left > 0) one.app.wrong(one.left); else one.end("wrong");
                    if (left > 0) { shows(); entered.accept("wrong"); return; }
                    leaves(one, "wrong");
                    entered.accept("over");
                });
            });
        }

        /** Both hear that the proof was right, the new one signs, and this one is asked to let it in. */
        private void proves(Request one, Consumer<String> entered) {
            checking = true;
            if (one.over || one.won != null) { leaves(one, "ended"); entered.accept("gone"); return; }
            one.won = this;
            Rules.Met met = (Rules.Met) made(Rules.Met.class, app.id(), me.key(), Crypto.random(32), Crypto.b64url(Crypto.random(16)), Crypto.random(16));
            one.app.found(met);
            entered.accept("right");
            if (one.want.equals(ProofV2.PERSON)) { soon(() -> admits(one, met, one.about)); return; } // a friend signs into no list
            soon(() -> one.app.join(met, one.me, sig -> soon(() -> {
                if (sig == null || one.over || held != one) { one.end("broken"); if (held == one) leaves(one, "ended"); return; }
                admits(one, met, Json.map("joinSig", sig, "dev", one.about.get("dev")));
            })));
        }

        private void admits(Request one, Rules.Met met, Map<String, Object> said) {
            if (one.over || held != one) { if (held == one) leaves(one, "ended"); return; }
            Map<String, Object> mine = new java.util.HashMap<>(said);
            mine.put("key", one.me.key());
            app.admit(asked(one), mine, met, new Taker.Answer() {
                @Override public void done(Map<String, Object> fields) {
                    time.post(() -> { if (held == one) leaves(one, null); });
                    if (losesDone) return;
                    soon(() -> {
                        if (one.over) return;
                        one.app.keep(fields, met, new Asker.Kept() {
                            @Override public void yes(Map<String, Object> back) {
                                if (back != null && !losesBack) soon(() -> app.back(back));
                                time.post(() -> one.end(null));
                            }
                            @Override public void no() { time.post(() -> one.end("broken")); }
                        });
                    });
                }
                @Override public void no(String why) { time.post(() -> { if (held == one) leaves(one, why); one.end(why); }); }
            });
        }

        @Override public void decline(String q) {
            time.post(() -> {
                Request one = held;
                if (one == null || !one.q.equals(q)) return;
                leaves(one, "stopped"); // before a right proof the other side hears nothing of it
            });
        }
        @Override public void close() { closed = true; ears.remove(this); }
    }

    // What only relay/find makes, and what it keeps to itself.
    private static Object of(Object from, String field) {
        try { Field one = from.getClass().getDeclaredField(field); one.setAccessible(true); return one.get(from); }
        catch (ReflectiveOperationException changed) { throw new AssertionError(changed); }
    }
    private static Object made(Class<?> what, Object... fields) {
        try { Constructor<?> one = what.getDeclaredConstructors()[0]; one.setAccessible(true); return one.newInstance(fields); }
        catch (ReflectiveOperationException changed) { throw new AssertionError(changed); }
    }
}
