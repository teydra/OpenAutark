// New devices of the person that ask without the server, at a phone that is in (My ID, 29.12.2026), as the desktop's
// runtime/person/join/taking.ts: by the nine digits and the four that are typed here, by the QR code on the screen, or by the link
// copied from it. All three run over the public relays and the own network at once (relay/find/Pairing); none needs a word of the server.
// Owns: the number, the code and the link that are listened to, the one request that is shown, the tap for a copied link, and that a
// right proof is let in. Never: the proof (relay/find), requests through the server (Desk), a screen. On My ID's one thread; what the
// door says comes on its own and changes over first.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Qr;
import com.teydralab.autark.android.relay.find.Rules;
import com.teydralab.autark.android.relay.find.Taker;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

final class Arrivals {
    /** How long the code still counts after its view was closed. */
    static final long STAYS_MS = 5 * 60_000;
    /** A used value is listened to a little longer: the new device may not have heard the answer. */
    static final long LINGERS_MS = 60_000;

    /** What a listener is told, on a thread of the door's own (this package has a Desk too). */
    interface App extends com.teydralab.autark.android.relay.find.Desk.App {}

    /** Where new devices ask. A test has one of its own. */
    interface Door {
        Listening number(String number, Rules.Self me, App app);
        Listening code(byte[] value, Rules.Self me, App app);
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
            @Override public Listening number(String number, Rules.Self me, App app) { return listen(Pairing.Root.person(number), me, app); }
            @Override public Listening code(byte[] value, Rules.Self me, App app) { return listen(Pairing.Root.qr(value), me, app); }
            private Listening listen(Pairing.Root root, Rules.Self me, App app) {
                Pairing.Listening at = pairing.listen(root, me, Collections.singletonList(ProofV2.DEVICE), 1, 0, app);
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

    /** The secret of a code or a link; it lets in one device. */
    private static final class Value {
        final byte[] value = Crypto.random(16);
        Listening listening;
        Object until, closes;
        boolean over;
    }

    /** Who came with the copied link and waits for a yes. */
    private static final class Tap {
        final Rules.Asked asked;
        final String name;
        final long until;
        final Consumer<Boolean> then;
        Object timer;
        Tap(Rules.Asked asked, String name, long until, Consumer<Boolean> then) { this.asked = asked; this.name = name; this.until = until; this.then = then; }
    }

    /** Who waits here for how a request ends. `right`: the digits were, so what comes now is not about them. */
    private static final class End {
        final Desk.Then then;
        boolean right;
        End(Desk.Then then, boolean right) { this.then = then; this.right = right; }
    }

    private final Door door;
    private final Speaker speaker;
    private final String root, me;
    private final Tries tries;
    private final Twins twins;
    private final LongSupplier clock;
    private final Timers timers;
    private final Host host;
    private final Rules.Self self;

    private final Listening typed;
    private List<Rules.Asked> asked = Collections.emptyList();
    private boolean crowded;
    private final Map<String, Long> came = new HashMap<>();
    private final Map<String, End> ends = new HashMap<>();
    private Value code, link;
    private Tap tap;
    private final Set<Listening> open = new HashSet<>();
    private final Set<Object> running = new HashSet<>();
    /** The steps from the first device to this one, for the door's thread: it must not wait for the storage. */
    private volatile List<?> way;
    private boolean stopped;

    Arrivals(Door door, Speaker speaker, String root, String me, String number, Tries tries, Twins twins, LongSupplier clock, Timers timers, Host host) {
        this.door = door;
        this.speaker = speaker;
        this.root = root;
        this.me = me;
        this.tries = tries;
        this.twins = twins;
        this.clock = clock;
        this.timers = timers;
        this.host = host;
        self = new Rules.Self() {
            @Override public String key() { return me; }
            @Override public String sign(String text) { return speaker.sign(Crypto.utf8(text), Speaker.As.NOW); }
        };
        listed();
        typed = door.number(number, self, new Typed());
        open.add(typed);
    }

    /** The list is another one. */
    void listed() {
        List<Entry> steps = speaker.way();
        way = steps == null ? Collections.emptyList() : Line.maps(steps);
    }

    /** The one request the person sees; null: nobody asks. The others wait behind it, and one on the own network goes first. */
    Desk.State state() {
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
        if (tap != null) { say(tap, false); return; }
        Rules.Asked one = first();
        if (one != null) typed.decline(one.q);
    }

    /** The answer to 'Add this phone as your own?', for who came with a copied link. */
    void answer(String q, boolean yes, Desk.Then then) {
        Tap now = tap;
        if (now == null || !now.asked.q.equals(q)) { then.entered(Desk.Entered.no(Desk.No.NONE)); return; }
        ends.put(q, new End(then, true));
        say(now, yes);
    }

    /** What the open view shows. The same value until a device came in with it, so a screen may ask at every change. */
    String code() {
        boolean quiet = tries.quiet();
        tries.loud(); // the person is here
        if (code == null) code = value((one, asked, mine, on, answer) -> { use(one); admit(asked, mine, on, answer); });
        clear(code.closes);
        code.closes = null;
        if (quiet) host.changed();
        return text(code);
    }

    void codeClosed() {
        Value shown = code;
        if (shown != null && shown.closes == null) shown.closes = later(() -> drop(shown), STAYS_MS);
    }

    /** A link has a value of its own: it can be passed on, so who comes with it needs a tap here. */
    String link() {
        if (link == null) link = value((one, asked, mine, on, answer) -> {
            if (tap != null) { answer.no("ended"); return; }
            ask(asked, mine.get("dev"), yes -> {
                if (yes == null) { answer.no("ended"); return; }
                use(one);
                if (yes) { admit(asked, mine, on, answer); return; }
                answer.no("declined");
                settle(asked.q, Desk.Entered.no(Desk.No.NONE));
            });
        });
        return text(link);
    }

    void stop() {
        if (stopped) return;
        if (tap != null) say(tap, null);
        stopped = true;
        for (Listening one : open) one.close();
        for (Object timer : running) timers.clear(timer);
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

    private void ask(Rules.Asked one, Object dev, Consumer<Boolean> then) {
        Notes.Card card = Notes.Card.of(dev);
        Tap now = tap = new Tap(one, card == null ? null : card.name, clock.getAsLong() + Rules.REQUEST_FOR, then);
        now.timer = later(() -> say(now, null), Rules.REQUEST_FOR);
        host.changed();
        if (!tries.quiet()) host.ring(one.kind);
    }

    /** Null: nobody answered, or the other side has gone. */
    private void say(Tap one, Boolean yes) {
        if (tap != one) return;
        tap = null;
        clear(one.timer);
        one.then.accept(yes);
        host.changed();
    }

    // ------------------------------------------------------------------ what is listened to

    private void here(Runnable work) { timers.set(() -> { if (!stopped) work.run(); }, 0); }

    /** What every listener tells a new device of this phone. */
    private abstract class Told implements App {
        @Override public final String id() { return root; }
        @Override public final List<?> chain() { return way; }
    }

    private final class Typed extends Told {
        @Override public void changed(List<Rules.Asked> now, boolean full) { here(() -> { asked = now; crowded = full; host.changed(); }); }
        @Override public void came(Rules.Asked one) {
            here(() -> {
                came.put(one.q, clock.getAsLong());
                boolean before = twins.rang(bothOf(one));
                twins.came(bothOf(one));
                if (!tries.quiet() && !before) host.ring(one.kind);
            });
        }
        @Override public void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) { here(() -> Arrivals.this.admit(one, mine, on, answer)); }
        @Override public void over(Rules.Asked one, String why) {
            here(() -> {
                came.remove(one.q);
                if (why == null) { tries.agentsMay(); tries.loud(); } else tries.miss(false);
                twins.ended(bothOf(one), why == null || !why.equals("gone") && !why.equals("late"));
                End end = ends.get(one.q);
                if (end == null || !end.right) return; // wrong digits: `entered` says so
                ends.remove(one.q);
                end.then.refused(new PersonError("unavailable", "The new device did not finish. Tap New numbers on it."));
            });
        }
    }

    private static String bothOf(Rules.Asked one) { return one.q + "|" + one.rk; }

    private interface Admits { void admit(Value one, Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer); }

    private Value value(Admits admits) {
        Value one = new Value();
        one.listening = door.code(one.value, self, new Told() {
            @Override public void admit(Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) {
                here(() -> { if (one.over) answer.no("ended"); else admits.admit(one, asked, mine, on, answer); });
            }
            @Override public void over(Rules.Asked asked, String why) {
                here(() -> {
                    if (tap != null && tap.asked.q.equals(asked.q)) say(tap, null);
                    settle(asked.q, Desk.Entered.no(Desk.No.NONE));
                });
            }
        });
        open.add(one.listening);
        one.until = later(() -> { drop(one); host.changed(); }, Rules.CODE_FOR);
        return one;
    }

    private String text(Value one) { return new Qr(ProofV2.DEVICE, Crypto.sha256(Crypto.fromB64url(me)), one.value, Qr.places(host.places())).text(); }

    /** Somebody proved it: nobody else comes in with it, and an open view gets a fresh one. */
    private void use(Value one) {
        forget(one);
        later(() -> shut(one), LINGERS_MS);
        host.changed();
    }

    private void drop(Value one) {
        if (one.over) return;
        forget(one);
        shut(one);
    }

    private void forget(Value one) {
        one.over = true;
        clear(one.until);
        clear(one.closes);
        if (code == one) code = null;
        if (link == one) link = null;
    }

    private void shut(Value one) {
        open.remove(one.listening);
        one.listening.close();
    }

    private Object later(Runnable work, long ms) {
        Object[] timer = {null};
        timer[0] = timers.set(() -> { running.remove(timer[0]); work.run(); }, ms);
        if (timer[0] != null) running.add(timer[0]);
        return timer[0];
    }

    private void clear(Object timer) {
        if (timer == null) return;
        timers.clear(timer);
        running.remove(timer);
    }
}
