// How two people become friends, on this phone (29.12.2026), as the desktop's runtime/person/friends: one asks with the nine digits, a code
// or a link of the other, who types four digits, was scanned, or taps yes. Then each has proved its My ID to the other and gives a note
// that names both. The one who types the digits has the friend at once; its own note from the other comes later, or gets lost, and the
// friend counts without it.
// Owns: this phone's own question, the one question from outside that is shown, the code and the link for a friend. Never: the proof
// (relay/find), listening to the number (Arrivals), what is kept of a friend (Friends), a screen. On My ID's one thread; what the door says
// comes on its own and changes over first.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Asker;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Qr;
import com.teydralab.autark.android.relay.find.Rules;
import com.teydralab.autark.android.relay.find.Taker;
import java.io.UncheckedIOException;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class FriendMeet implements Arrivals.Others {
    /** A scanned code that nobody answers so long is no longer shown there. */
    static final long SCAN_MS = 60_000;
    private static final long PLACES_MS = 5_000;
    private static final int NAME_MAX = 80, TRIES = 3;

    interface Host {
        /** What this person is called. */
        String name();
        /** Where the own network finds this phone, `ip:port`. */
        List<String> places();
        /** Looks for that number in the own network; null: there is none. */
        JoinFinds.Around near(String number);
        /** `Friends` is another now. */
        void changed();
        /** Somebody wants to be a friend; false: nobody does any more. */
        void ring(boolean on);
    }

    private final Friends friends;
    private final Supplier<DeviceList> own;
    private final Speaker speaker;
    private final Rules.Self self;
    private final String root, me, number;
    private final Joining.Doors doors;
    private final Tries tries;
    private final LongSupplier clock;
    private final Timers timers;
    private final Host host;

    private Arrivals arrivals;
    private Codes codes;
    private final Set<Object> running = new HashSet<>();
    private boolean stopped;
    /** The steps from the first device to this one, for the door's thread: it must not wait for the storage. */
    private volatile List<?> way = Collections.emptyList();

    private Ask ask;
    private Map<String, Object> added;

    private List<Rules.Asked> asked = Collections.emptyList();
    /** The question that is shown. It keeps its place while it lasts: the digits that are being typed are for it. */
    private String shown;
    private final Map<String, Long> came = new HashMap<>();
    /** Who waits here for how typed digits end. */
    private final Map<String, Consumer<Map<String, Object>>> ends = new HashMap<>();
    /** The last one ran out of time, so digits that come now are too late. */
    private boolean late;
    private boolean rung;

    /** `own`: the person's list as it is right now; `me`: this phone's key in it; `number`: the nine digits of `root`. */
    FriendMeet(Friends friends, Supplier<DeviceList> own, Speaker speaker, String root, String me, String number, Joining.Doors doors, Tries tries, LongSupplier clock, Timers timers, Host host) {
        this.friends = friends;
        this.own = own;
        this.speaker = speaker;
        this.root = root;
        this.me = me;
        this.number = number;
        this.doors = doors;
        this.tries = tries;
        this.clock = clock;
        this.timers = timers;
        this.host = host;
        self = Arrivals.selfOf(speaker, me);
        listed();
    }

    /** Where questions come from; without it nobody can ask here. */
    void at(Arrivals arrivals, Arrivals.Door door) {
        this.arrivals = arrivals;
        codes = new Codes(door, ProofV2.PERSON, self, clock, timers, new Shown());
    }

    /** The own list is another one. */
    void listed() {
        List<Entry> steps = speaker.way();
        way = steps == null ? Collections.emptyList() : Line.maps(steps);
    }

    void stop() {
        if (stopped) return;
        if (ask != null) ask.over();
        ask = null;
        if (codes != null) codes.stop();
        stopped = true;
        for (Object timer : running) timers.clear(timer);
        for (String q : new HashSet<>(ends.keySet())) settle(q, no("ended"));
        rings(false);
    }

    /** The parts of `Friends` that are about adding. */
    Map<String, Object> state() {
        Map<String, Object> state = new HashMap<>();
        if (ask != null) state.put("adding", ask.map());
        Codes.Tap tap = codes == null ? null : codes.tap();
        Rules.Asked one = first();
        if (tap != null) {
            Map<String, Object> who = Json.map("id", tap.asked.q);
            if (tap.name != null) who.put("name", tap.name);
            state.put("asking", Json.map("until", tap.until, "tap", who));
        } else if (one != null) {
            Map<String, Object> asking = Json.map("until", until(one));
            if (one.left < TRIES) asking.put("left", one.left);
            state.put("asking", asking);
        }
        if (added != null) state.put("added", added);
        return state;
    }

    // ------------------------------------------------------------------ this phone asks

    /** With the nine digits, or with what a friend's code or link says. */
    void add(String typed, String url) {
        String plain = typed == null ? null : typed.replaceAll("[\\s-]", "");
        Qr qr = url == null ? null : Qr.read(url.trim());
        if (url != null && qr == null) throw new PersonError("bad_request", "This is no code of a friend.");
        if (qr != null && !qr.want.equals(ProofV2.PERSON)) throw new PersonError("bad_request", "This code adds a device, not a friend. Ask for the code under People.");
        if (qr == null && (plain == null || !PersonProof.isNumber(plain))) throw new PersonError("bad_request", "A My ID has nine digits.");
        if (ask != null) ask.over();
        ask = null;
        added = null;
        if (qr == null ? plain.equals(number) : own(qr.fingerprint)) {
            ask = new Ask(plain, qr);
            ask.ends("own");
            return;
        }
        if (friends.full()) throw PersonError.refuse("There is no room for one more friend.");
        if (plain != null && tries.rest(plain) != 0) throw PersonError.refuse("The digits for this number were wrong too often. Try again in an hour.");
        JoinLanes.Door door = doors.asks();
        if (door == null) throw new PersonError("unavailable", "This phone cannot reach anybody right now. Try again in a moment.");
        ask = new Ask(plain, qr);
        try { ask.begin(door); }
        catch (RuntimeException broken) { ask = null; throw new PersonError("unavailable", "This phone cannot reach anybody right now. Try again in a moment."); }
        host.changed();
    }

    private boolean own(byte[] fingerprint) {
        for (String key : own.get().standing().in) if (Arrays.equals(Crypto.sha256(Crypto.fromB64url(key)), fingerprint)) return true;
        return false;
    }

    /** Ends the own question; with none running it takes away what the screen has shown. */
    void end() {
        if (ask != null) ask.over();
        ask = null;
        added = null;
        host.changed();
    }

    /** One question of this phone's own. */
    private final class Ask implements Asker.App {
        private final String to;
        private final Qr qr;
        private String digits, stop;
        private final long until = clock.getAsLong() + Rules.REQUEST_FOR;
        private JoinLanes.Asked asked;
        private JoinFinds.Around near;
        private Rules.Met by;
        private boolean counted;

        Ask(String to, Qr qr) { this.to = to; this.qr = qr; }

        Map<String, Object> map() {
            Map<String, Object> adding = Json.map("until", until);
            if (qr != null) adding.put("scanned", true); else if (digits != null) adding.put("digits", digits);
            if (stop != null) adding.put("stop", stop);
            return adding;
        }

        void begin(JoinLanes.Door door) {
            digits = qr == null ? door.digits() : null;
            Pairing.To whom = qr == null ? Pairing.To.number(to, digits) : Pairing.To.qr(qr);
            asked = door.ask(ProofV2.PERSON, whom, qr == null ? Collections.emptyList() : qr.at, self, Json.map("name", name(), "id", root, "chain", way), this);
            if (qr == null) places();
            else later(() -> { if (by == null && live()) { asked.stop(); ends("silent"); } }, SCAN_MS);
        }

        private boolean live() { return ask == this && stop == null; }

        /** Where that number listens on the own network, for as long as it asks: the other one is often opened later. */
        private void places() {
            if (!live() || by != null) return;
            if (near == null) near = host.near(to);
            if (near != null) near.places(asked::at, () -> later(this::places, PLACES_MS));
        }

        private void still() {
            if (near != null) near.stop();
            near = null;
        }

        /** This phone does not want it any more. */
        void over() {
            still();
            if (stop == null && asked != null) asked.stop();
        }

        void ends(String why) {
            still();
            stop = why;
            host.changed();
        }

        private void count() {
            if (counted || to == null) return; // one question counts once, however many of its three tries were wrong
            counted = true;
            tries.wrong(to);
        }

        @Override public void wrong(int left) { here(() -> { if (live()) count(); }); }
        @Override public void found(Rules.Met taker) { here(() -> { if (live()) { by = taker; still(); } }); }
        @Override public void keep(Map<String, Object> done, Rules.Met taker, Asker.Kept kept) {
            here(() -> {
                Map<String, Object> theirs = live() ? FriendRow.note(done.get("note"), taker.id, root) : null, mine = noteTo(taker.id);
                String name = theirs == null ? null : kept(taker.id, taker.key, done.get("name"), done.get("list"), theirs, mine);
                if (name == null) { kept.no(); return; }
                if (to != null) tries.joined(to);
                ask = null; // it is not stopped: the other side still gets this phone's note
                still();
                added = Json.map("id", taker.id, "name", name);
                kept.yes(mine);
                host.changed();
            });
        }
        @Override public void end(String why) {
            here(() -> {
                if (why == null || !live()) return;
                if (why.equals("wrong")) count();
                ends(Arrays.asList("silent", "late", "wrong", "declined", "busy").contains(why) ? why : "ended");
            });
        }
    }

    /** Null: the friend is not stored. */
    private String kept(String id, String key, Object name, Object list, Map<String, Object> theirs, Map<String, Object> mine) {
        try { return friends.add(id, key, name, list, theirs, mine); }
        catch (UncheckedIOException notNow) { return null; }
    }

    private Map<String, Object> noteTo(String them) {
        return Json.map("me", root, "them", them, "by", me, "signed", self.sign(ProofV2.friendText(root, them, me)));
    }

    private String name() {
        String name = Notes.plain(host.name());
        if (name == null) return "Autark";
        return name.length() <= NAME_MAX ? name : name.substring(0, Character.isHighSurrogate(name.charAt(NAME_MAX - 1)) ? NAME_MAX - 1 : NAME_MAX);
    }

    // ------------------------------------------------------------------ somebody asks here

    private Rules.Asked first() {
        for (Rules.Asked one : asked) if (one.q.equals(shown)) return one;
        return null;
    }

    private long until(Rules.Asked one) {
        Long since = came.get(one.q);
        return (since == null ? clock.getAsLong() : since) + Rules.REQUEST_FOR;
    }

    /** The four digits for the question that is shown; `said` gets FriendEntered. */
    void enter(String digits, Consumer<Map<String, Object>> said) {
        Rules.Asked one = first();
        if (one == null) { said.accept(no(late ? "late" : "ended")); return; }
        if (ends.containsKey(one.q)) throw PersonError.refuse("These digits are being checked.");
        String q = one.q;
        ends.put(q, said);
        arrivals.enter(q, digits, how -> {
            if (how.equals("right")) return; // how it ends is still to come
            Rules.Asked now = first();
            if (how.equals("wrong")) settle(q, Json.map("no", "wrong", "left", now != null && now.q.equals(q) ? now.left : 0));
            else if (how.equals("over")) settle(q, Json.map("no", "wrong", "left", 0));
            else settle(q, no(late ? "late" : "ended"));
        });
    }

    /** The person says no to the one that is shown. */
    void decline() {
        if (codes != null && codes.tap() != null) { codes.answer(false); return; }
        Rules.Asked one = first();
        if (one != null) arrivals.decline(one.q);
    }

    /** The answer to who came with the copied link. */
    void tap(String id, boolean yes) {
        Codes.Tap now = codes == null ? null : codes.tap();
        if (now != null && now.asked.q.equals(id)) codes.answer(yes);
    }

    /** What the open view shows: `code` for the picture, `url` to copy, `until`. */
    Map<String, Object> code() {
        if (codes == null) throw new PersonError("unavailable", "There is no code yet. Try again in a moment.");
        tries.loud(); // the person is here
        String code = codes.code(), link = codes.link();
        return Json.map("code", code, "url", link, "until", codes.until());
    }
    void codeClosed() { if (codes != null) codes.codeClosed(); }

    private static Map<String, Object> no(String why) { return Json.map("no", why); }

    private void settle(String q, Map<String, Object> how) {
        Consumer<Map<String, Object>> end = ends.remove(q);
        if (end != null) end.accept(how);
    }

    private void rings(boolean on) {
        if (!on && !rung) return;
        rung = on;
        host.ring(on);
    }
    private void rests() { if (asked.isEmpty() && (codes == null || codes.tap() == null)) rings(false); }

    @Override public void changed(List<Rules.Asked> now) {
        asked = now;
        if (first() == null) shown = now.isEmpty() ? null : now.get(0).q;
        rests();
        host.changed();
    }
    @Override public void came(Rules.Asked one) {
        late = false;
        came.put(one.q, clock.getAsLong());
        if (!tries.quiet()) rings(true);
    }
    @Override public void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) {
        String id = (String) mine.get("id");
        Map<String, Object> note = noteTo(id);
        String name = kept(id, (String) mine.get("key"), mine.get("name"), mine.get("chain"), null, note);
        if (name == null) {
            answer.no(friends.full() ? "busy" : "ended");
            settle(one.q, no("ended"));
            return;
        }
        answer.done(Json.map("name", name(), "note", note, "list", Line.maps(own.get().entries)));
        added = Json.map("id", id, "name", name);
        settle(one.q, Json.map("ok", true, "name", name));
        host.changed();
    }
    @Override public void back(Map<String, Object> note) {
        try { friends.noted(note); } catch (UncheckedIOException notNow) { /* the friend counts without it */ }
    }
    @Override public void over(Rules.Asked one, String why) {
        came.remove(one.q);
        late = "late".equals(why);
        if (why != null && !why.equals("wrong")) settle(one.q, no(late ? "late" : "ended")); // wrong digits: `enter` hears it
    }

    /** The code and the link for a friend. */
    private final class Shown implements Codes.Host {
        @Override public List<String> places() { return host.places(); }
        @Override public String id() { return root; }
        @Override public List<?> chain() { return way; }
        @Override public void changed() { rests(); host.changed(); }
        @Override public void taps(Rules.Asked asked) { if (!tries.quiet()) rings(true); }
        @Override public String nameOf(Map<String, Object> mine) { return Notes.plain(mine.get("name")); }
        @Override public void admit(Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) { FriendMeet.this.admit(asked, mine, on, answer); }
        @Override public void back(Map<String, Object> note) { FriendMeet.this.back(note); }
    }

    private void here(Runnable work) { timers.set(() -> { if (!stopped) work.run(); }, 0); }

    private void later(Runnable work, long ms) {
        Object[] timer = {null};
        timer[0] = timers.set(() -> { running.remove(timer[0]); if (!stopped) work.run(); }, ms);
        if (timer[0] != null) running.add(timer[0]);
    }
}
