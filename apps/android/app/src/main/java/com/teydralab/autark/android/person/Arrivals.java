// New devices of the person that ask without the server, at a phone that is in (My ID, 29.12.2026), as the desktop's
// runtime/person/join/taking.ts: by the nine digits and the four that are typed here, by the QR code on the screen, or by the link
// copied from it. All three run over the public relays and the own network at once (relay/find/Pairing); none needs a word of the server.
// A friend asks at the same number (ProofV2.PERSON). It is listened to once for both, and what a friend asks goes to `Others` alone: a
// friend's request never reaches what lets a device in, and digits typed for one never count for the other.
// Owns: the listening to the number, the one request of a device that is shown, and that a right proof is let in. Never: the proof
// (relay/find), the code and the link (Codes), friends (FriendMeet), requests through the server (Desk), a screen. On My ID's one thread;
// what the door says comes on its own and changes over first.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Rules;
import com.teydralab.autark.android.relay.find.Taker;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

final class Arrivals {
    /** What a listener is told, on a thread of the door's own (this package has a Desk too). */
    interface App extends com.teydralab.autark.android.relay.find.Desk.App {}

    /** Where new devices ask. A test has one of its own. */
    interface Door {
        /** `takes`: what may be asked for there, ProofV2.DEVICE and PERSON. */
        Listening number(String number, List<String> takes, Rules.Self me, App app);
        Listening code(byte[] value, String takes, Rules.Self me, App app);
    }
    interface Listening {
        /** `entered`: right, wrong (it can be tried again), over (that was the last try), crowded or gone. */
        void enter(String q, String digits, Consumer<String> entered);
        void decline(String q);
        void close();
    }

    /** Null without a pairing: then there is only the old way. */
    static Door door(Pairing pairing) {
        return pairing == null ? null : new Door() {
            @Override public Listening number(String number, List<String> takes, Rules.Self me, App app) { return listen(Pairing.Root.person(number), takes, me, app); }
            @Override public Listening code(byte[] value, String takes, Rules.Self me, App app) { return listen(Pairing.Root.qr(value), Collections.singletonList(takes), me, app); }
            private Listening listen(Pairing.Root root, List<String> takes, Rules.Self me, App app) {
                Pairing.Listening at = pairing.listen(root, me, takes, 1, 0, app);
                return new Listening() {
                    @Override public void enter(String q, String digits, Consumer<String> entered) { at.enter(q, digits, entered); }
                    @Override public void decline(String q) { at.decline(q); }
                    @Override public void close() { at.close(); }
                };
            }
        };
    }

    interface Host {
        Notes.Card card();
        /** Where the own network finds this phone, `ip:port`. */
        List<String> places();
        void changed();
        void ring(String kind);
        void came(Entry entry, Notes.Card card);
    }

    /** Those who ask at this number for something other than to be a device of it. On My ID's thread. */
    interface Others {
        /** Who asks now, the nearest first. */
        void changed(List<Rules.Asked> now);
        void came(Rules.Asked one);
        void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer);
        void back(Map<String, Object> note);
        /** `why` as Desk.App says it. */
        void over(Rules.Asked one, String why);
    }

    /** Who waits here for how a request ends. `right`: the digits were, so what comes now is not about them. */
    private static final class End {
        final Desk.Then then;
        boolean right;
        End(Desk.Then then, boolean right) { this.then = then; this.right = right; }
    }

    private final Speaker speaker;
    private final String root, me;
    private final Tries tries;
    private final Twins twins;
    private final LongSupplier clock;
    private final Timers timers;
    private final Host host;
    /** Null: friends cannot ask here. */
    private final Others others;
    private final Codes codes;

    private final Listening typed;
    private List<Rules.Asked> asked = Collections.emptyList();
    private boolean crowded;
    private final Map<String, Long> came = new HashMap<>();
    private final Map<String, End> ends = new HashMap<>();
    /** The steps from the first device to this one, for the door's thread: it must not wait for the storage. */
    private volatile List<?> way;
    private boolean stopped;

    Arrivals(Door door, Speaker speaker, String root, String me, String number, Tries tries, Twins twins, LongSupplier clock, Timers timers, Host host, Others others) {
        this.speaker = speaker;
        this.root = root;
        this.me = me;
        this.tries = tries;
        this.twins = twins;
        this.clock = clock;
        this.timers = timers;
        this.host = host;
        this.others = others;
        Rules.Self self = selfOf(speaker, me);
        codes = new Codes(door, ProofV2.DEVICE, self, clock, timers, new Shown());
        listed();
        typed = door.number(number, others == null ? Collections.singletonList(ProofV2.DEVICE) : Arrays.asList(ProofV2.DEVICE, ProofV2.PERSON), self, new Typed());
    }

    /** This phone in a ceremony. */
    static Rules.Self selfOf(Speaker speaker, String me) {
        return new Rules.Self() {
            @Override public String key() { return me; }
            @Override public String sign(String text) { return speaker.sign(Crypto.utf8(text), Speaker.As.NOW); }
        };
    }

    /** The list is another one. */
    void listed() {
        List<Entry> steps = speaker.way();
        way = steps == null ? Collections.emptyList() : Line.maps(steps);
    }

    /** The one request the person sees; null: nobody asks. The others wait behind it, and one on the own network goes first. */
    Desk.State state() {
        Codes.Tap tap = codes.tap();
        if (tap != null) return Desk.State.tap(tap.asked.q, tap.asked.kind, tap.name, tap.until);
        Rules.Asked one = first();
        if (one == null) return null;
        Long since = came.get(one.q);
        return Desk.State.four(one.kind, (since == null ? clock.getAsLong() : since) + Rules.REQUEST_FOR, one.left, !one.home && crowded, tries.quiet());
    }

    /** Which request the typed digits are for; another one in its place does not get them. */
    String group() { Rules.Asked one = first(); return one == null ? null : one.q; }
    boolean checking() { Rules.Asked one = first(); return one != null && (one.checking || one.proven || ends.containsKey(one.q)); }

    private Rules.Asked first() { return asked.isEmpty() ? null : asked.get(0); }

    // ------------------------------------------------------------------ what the person does

    /** The four digits of the request that is shown. */
    void enter(String digits, Desk.Then then) {
        Rules.Asked one = first();
        if (one == null || ends.containsKey(one.q)) { then.entered(Desk.Entered.no(Desk.No.NONE)); return; }
        tries.agentsMay();
        ends.put(one.q, new End(then, false));
        typed.enter(one.q, digits, said -> here(() -> entered(one.q, said)));
        host.changed();
    }

    private void entered(String q, String said) {
        End end = ends.get(q);
        if (end == null || end.right) return;
        if (said.equals("right")) { end.right = true; return; } // how it ends is still to come
        ends.remove(q);
        int left = 0;
        for (Rules.Asked one : asked) if (one.q.equals(q)) left = one.left;
        host.changed();
        end.then.entered(said.equals("wrong") ? Desk.Entered.wrong(left)
            : Desk.Entered.no(said.equals("over") ? Desk.No.SCAN : said.equals("crowded") ? Desk.No.FULL : Desk.No.NONE));
    }

    /** The person says no to the one that is shown. */
    void decline() {
        if (codes.tap() != null) { codes.answer(false); return; }
        Rules.Asked one = first();
        if (one != null) typed.decline(one.q);
    }

    /** The answer to 'Add this phone as your own?', for who came with a copied link. */
    void answer(String q, boolean yes, Desk.Then then) {
        Codes.Tap now = codes.tap();
        if (now == null || !now.asked.q.equals(q)) { then.entered(Desk.Entered.no(Desk.No.NONE)); return; }
        ends.put(q, new End(then, true));
        codes.answer(yes);
    }

    /** The digits typed for a request of `Others`; `said` as Listening.enter has it, on My ID's thread. */
    void enter(String q, String digits, Consumer<String> said) {
        tries.agentsMay();
        typed.enter(q, digits, how -> here(() -> said.accept(how)));
    }
    void decline(String q) { typed.decline(q); }

    /** What the open view shows. The same value until a device came in with it, so a screen may ask at every change. */
    String code() {
        boolean quiet = tries.quiet();
        tries.loud(); // the person is here
        String shown = codes.code();
        if (quiet) host.changed();
        return shown;
    }

    void codeClosed() { codes.codeClosed(); }

    /** Who comes with it needs a tap here (Codes). */
    String link() { return codes.link(); }

    void stop() {
        if (stopped) return;
        codes.stop();
        stopped = true;
        typed.close();
        for (String q : new ArrayList<>(ends.keySet())) settle(q, Desk.Entered.no(Desk.No.NONE));
    }

    // ------------------------------------------------------------------ who proved it

    private void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) {
        String key = (String) mine.get("key");
        Object sig = mine.get("joinSig");
        Speaker.LetIn in;
        try { in = Keys.isSig(sig) ? speaker.letIn(key, on.join, (String) sig) : null; }
        catch (PersonError why) { fails(one, answer, why); return; }
        catch (RuntimeException unwritten) { fails(one, answer, new PersonError("unavailable", "This phone could not write to its storage. Try again.")); return; }
        Taking.NoRoom why = in == null ? null : in.why;
        if (why == Taking.NoRoom.DEEP) { fails(one, answer, PersonError.refuse("This device can let in no more devices. Type the digits on another one of yours.")); return; }
        if (why == Taking.NoRoom.FULL) { fails(one, answer, PersonError.refuse("This My ID holds as many devices as it can.")); return; }
        boolean known = why == Taking.NoRoom.KNOWN; // the same one again: its answer got lost
        Taking.Given given = known || in != null && in.entry != null ? speaker.give(key) : null;
        if (given == null || given.list == null) { answer.no("ended"); return; }
        Notes.Card card = Notes.Card.of(mine.get("dev"));
        Map<String, Object> dev = host.card().map();
        dev.put("pub", me);
        answer.done(Json.map("dev", dev, "list", Line.maps(given.list)));
        if (!known) host.came(in.entry, card);
        settle(one.q, Desk.Entered.in(key, card == null ? one.kind : card.kind, card == null ? null : card.name));
        host.changed();
    }

    private void fails(Rules.Asked one, Taker.Answer answer, PersonError why) {
        answer.no("busy");
        End end = ends.remove(one.q);
        if (end != null) end.then.refused(why);
    }

    private void settle(String q, Desk.Entered how) {
        End end = ends.remove(q);
        if (end != null) end.then.entered(how);
    }

    // ------------------------------------------------------------------ what is listened to

    private void here(Runnable work) { timers.set(() -> { if (!stopped) work.run(); }, 0); }

    /** The code and the link for a new device. */
    private final class Shown implements Codes.Host {
        @Override public List<String> places() { return host.places(); }
        @Override public String id() { return root; }
        @Override public List<?> chain() { return way; }
        @Override public void changed() { host.changed(); }
        @Override public void taps(Rules.Asked one) { if (!tries.quiet()) host.ring(one.kind); }
        @Override public String nameOf(Map<String, Object> mine) {
            Notes.Card card = Notes.Card.of(mine.get("dev"));
            return card == null ? null : card.name;
        }
        @Override public void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) { Arrivals.this.admit(one, mine, on, answer); }
        @Override public void over(String q) { settle(q, Desk.Entered.no(Desk.No.NONE)); }
    }

    private static boolean device(Rules.Asked one) { return one.want.equals(ProofV2.DEVICE); }

    private final class Typed implements App {
        @Override public String id() { return root; }
        @Override public List<?> chain() { return way; }
        @Override public void changed(List<Rules.Asked> now, boolean full) {
            here(() -> {
                List<Rules.Asked> devices = new ArrayList<>(), rest = new ArrayList<>();
                for (Rules.Asked one : now) (device(one) ? devices : rest).add(one);
                asked = devices;
                crowded = full;
                if (others != null) others.changed(rest);
                host.changed();
            });
        }
        @Override public void came(Rules.Asked one) {
            here(() -> {
                if (!device(one)) { if (others != null) others.came(one); return; }
                came.put(one.q, clock.getAsLong());
                boolean before = twins.rang(bothOf(one));
                twins.came(bothOf(one));
                if (!tries.quiet() && !before) host.ring(one.kind);
            });
        }
        @Override public void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) {
            here(() -> {
                if (device(one)) Arrivals.this.admit(one, mine, on, answer);
                else if (others != null) others.admit(one, mine, on, answer);
                else answer.no("ended");
            });
        }
        @Override public void back(Map<String, Object> note) { here(() -> { if (others != null) others.back(note); }); }
        @Override public void over(Rules.Asked one, String why) {
            here(() -> {
                if (why == null) { tries.agentsMay(); tries.loud(); } else tries.miss(false); // whatever was asked for: a guess is a guess
                if (!device(one)) { if (others != null) others.over(one, why); return; }
                came.remove(one.q);
                twins.ended(bothOf(one), why == null || !why.equals("gone") && !why.equals("late"));
                End end = ends.get(one.q);
                if (end == null || !end.right) return; // wrong digits: `entered` says so
                ends.remove(one.q);
                end.then.refused(new PersonError("unavailable", "The new device did not finish. Tap New numbers on it."));
            });
        }
    }

    private static String bothOf(Rules.Asked one) { return one.q + "|" + one.rk; }
}
