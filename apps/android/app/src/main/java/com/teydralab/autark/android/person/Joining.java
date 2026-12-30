// Joining, as the service has it, like the desktop's runtime/person/joining.ts: this phone's own request, the requests of
// new devices that wait here, and the rounds in which it makes itself known to a device that was off when it came in. The three share the
// counts on the disk, the ways to the others, and what happens when the list changes.
// A new device may ask both ways, with the server (Desk) and without it (Arrivals); the person sees one request, and one notice covers both.
// Owns: putting JoinRun, Desk, Arrivals and Introduce together for whoever speaks now. Never: who speaks (MyIdService), a rule of joining (JoinRun,
// JoinRequest, Desk), who may press. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.find.Pairing;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class Joining {
    interface Host {
        Notes.Card card();
        /** Who signs for this phone's own request: whoever speaks, or the key is taken for it. It throws when that does not work now. */
        Speaker speaker(boolean resumes);
        void leave(Consumer<RuntimeException> then);
        /** This phone is in: it speaks from now on. */
        void came();
        void idle();
        /** The list is another one: the others hear it, and the server whom to meet. */
        void listChanged();
        void changed();
        /** A new device asks ("pc", "phone", or "both" for a shared notice); null: take the notice away. */
        void ring(String kind);
    }

    /** The way without the server, looked up each time it is needed: null in it, as long as this phone knows no relays. */
    interface Doors {
        JoinLanes.Door asks();
        Arrivals.Door takes();
        /** How messages for friends' devices travel; null: over the public relays, as this phone has them (FoundOthers). A test has one of its own. */
        default FriendPost post(String me, FriendPost.To to) { return null; }

        Doors NONE = of(() -> null);

        static Doors of(Supplier<Pairing> pairing) {
            return new Doors() {
                @Override public JoinLanes.Door asks() { return JoinLanes.door(pairing.get()); }
                @Override public Arrivals.Door takes() { return Arrivals.door(pairing.get()); }
            };
        }
    }

    /** What the phone itself gives: its ways to the others and its chance. */
    static final class Ways {
        final Meeting.Server server;
        final Supplier<Net> nets;
        final Timers timers;
        final Chance chance;
        final DoubleSupplier random;
        final Doors doors;
        Ways(Meeting.Server server, Supplier<Net> nets, Timers timers, Chance chance, DoubleSupplier random, Doors doors) {
            this.server = server;
            this.nets = nets;
            this.timers = timers;
            this.chance = chance;
            this.random = random;
            this.doors = doors;
        }
    }

    /** Whom this phone speaks for now. */
    private static final class Open {
        final Speaker speaker;
        final Meeting meeting;
        final String root;
        final String me;
        /** The number that belongs to `root`. */
        final String digits;
        /** Where the own network finds this phone. */
        final Supplier<List<String>> places;
        final Reach reach;
        Desk desk;
        /** Null: nobody can ask without the server here. */
        Arrivals arrivals;
        /** Null: the friends cannot be read now. */
        final FriendMeet friends;
        Twins twins;
        Introduce introduce;
        JoinFinds.Around near;
        final ListAsk.Slot list = new ListAsk.Slot();
        Open(Speaker speaker, Meeting meeting, String root, String me, Supplier<List<String>> places, Reach reach, FriendMeet friends) {
            this.speaker = speaker;
            this.meeting = meeting;
            this.root = root;
            this.me = me;
            this.digits = PersonProof.numberOf(PersonProof.longOf(root));
            this.places = places;
            this.reach = reach;
            this.friends = friends;
        }
    }

    final JoinRun run;
    /** The page cannot show four digits (MyIdService.pageIsOlder). */
    boolean older;
    private final Parts parts;
    private final LongSupplier clock;
    private final Ways ways;
    private final Host host;
    private Open open;
    /** What the one notice covers. Null when there is none. */
    private String announced;

    Joining(Parts parts, LongSupplier clock, Ways ways, Host host) {
        this.parts = parts;
        this.clock = clock;
        this.ways = ways;
        this.host = host;
        this.run = new JoinRun(new Runs(), parts.tries, clock, ways.timers);
    }

    /** Why a phone that speaks for the My ID `root` does not ask `to`; null: it does. Its own number leads nowhere, and another one takes
     *  its place only when the person says so. */
    static PersonError staysIn(Look look, JoinRequest.To to, boolean instead) {
        if (own(look, to)) return PersonError.refuse("This phone is in this My ID already.");
        return instead ? null : PersonError.refuse("This phone already has a My ID.");
    }

    /** The new kind of code names no number, only the device that shows it. */
    private static boolean own(Look look, JoinRequest.To to) {
        if (to.qr == null) return look.root != null && PersonProof.numberOf(PersonProof.longOf(look.root)).equals(to.number);
        if (look.list != null) for (String key : look.list.standing().in) if (Arrays.equals(Crypto.sha256(Crypto.fromB64url(key)), to.qr.fingerprint)) return true;
        return false;
    }

    /** The service speaks for `me` now. Before its two ways begin: this is told of requests from their first moment. `friends`: who hears of
     *  friends that ask at the same number, until close(); null: nobody. */
    void open(Speaker speaker, Meeting meeting, String root, String me, Supplier<List<String>> places, FriendMeet friends) {
        close();
        Open now = open = new Open(speaker, meeting, root, me, places, new Reach(ways.timers), friends);
        Waiting waiting = new Waiting(now);
        Arrivals.Door door = ways.doors.takes();
        if (door != null) now.twins = new Twins(ways.timers, () -> { if (now.desk != null) now.desk.twins(); });
        now.desk = new Desk(parts, speaker, now.reach, clock, ways.timers, waiting, now.twins);
        if (door != null) now.arrivals = new Arrivals(door, speaker, root, me, now.digits, parts.tries, now.twins, clock, ways.timers, waiting, friends);
        if (now.arrivals != null && friends != null) friends.at(now.arrivals, door);
        now.introduce = new Introduce(new Rounds(now), clock, ways.timers);
        now.introduce.look();
    }

    /** The requests that wait here and the rounds end; this phone's own request goes on. */
    void close() {
        Open was = open;
        open = null;
        if (was == null) return;
        if (was.friends != null) was.friends.stop();
        if (was.arrivals != null) was.arrivals.stop();
        if (was.twins != null) was.twins.stop();
        was.desk.stop();
        was.reach.stop();
        was.introduce.stop();
        was.list.stop();
        if (was.near != null) was.near.stop();
        rests();
    }

    /** Never ring on withdrawal. Keep a shared notice for either kind, but clear a PC title if only a silent phone remains (and vice versa). */
    private void rests() {
        if (announced == null) return;
        String left = open == null ? null : noticeKind(open);
        if (left != null && (left.equals(announced) || Desk.State.BOTH.equals(left) || Desk.State.BOTH.equals(announced))) return;
        announced = null;
        host.ring(null);
    }

    private static String noticeKind(Open of) {
        Desk.State four = of.arrivals == null ? null : of.arrivals.state();
        return together(four == null ? null : four.kind, of.desk.noticeKind());
    }

    private static String together(String one, String other) { return one == null ? other : other == null || one.equals(other) ? one : Desk.State.BOTH; }

    void listed() {
        if (open != null && open.arrivals != null) open.arrivals.listed();
        if (open != null && open.friends != null) open.friends.listed();
        if (open != null) open.desk.listed();
        if (open != null) open.introduce.look();
    }

    void wake() { if (open != null) open.introduce.wake(); }

    // ------------------------------------------------------------------ a new device comes to this phone

    /** The nine digits. They follow from this My ID alone. Where all requests come through the server, they count once it has said yes:
     *  before, they may be somebody else's there. */
    String number() { return open == null ? null : numberOf(open); }

    private String numberOf(Open of) { return of.arrivals != null || of.root.equals(parts.notes.read().number) ? of.digits : null; }

    /** What a new device on the own network hears of this phone first: what the server would tell it. Null: nothing now. */
    Map<String, Object> me() {
        Open now = open;
        PersonProof proof = now == null ? null : now.speaker.proof();
        if (proof == null) return null;
        String box = Crypto.b64url(now.meeting.box()[1]), text = "wf-relay-v1|box|" + box;
        String sig = now.speaker.sign(Crypto.utf8(text), Speaker.As.NOW);
        if (!Keys.signedBy(Signatures::fits, now.me, text, sig)) return null;
        return Json.map("root", now.root, "entries", Collections.singletonList(Json.map("pub", now.me, "links", proof.map().get("links"), "box", box, "boxSig", sig)));
    }

    void hear(Desk.Knocked knock) { if (open == null) knock.talk.end(JoinWords.UNAVAILABLE); else open.desk.hear(knock); }

    /** A request was refused because its places are taken: at the server (`address` null), or here on the own network. */
    void full(String address) { if (open != null) open.desk.full(address); }

    /** The server took this phone for its number, or the connection to it is gone. */
    void reached(boolean at) { if (open != null) open.reach.reached(at); }

    /** Null: nobody asks. */
    Desk.State asking() {
        Desk.State four = four();
        return four != null ? four : open == null ? null : open.desk.state();
    }
    private Desk.State four() { return open == null || open.arrivals == null ? null : open.arrivals.state(); }
    boolean quiet() { return open != null && open.desk.quiet(); }
    /** The entry the page is at; null: nobody can come in here. */
    String group() {
        String four = open == null || open.arrivals == null ? null : open.arrivals.group();
        return four != null ? four : open == null ? null : open.desk.group();
    }
    String waits() { return open == null ? null : open.desk.waits(); }
    boolean checking() { return four() != null ? open.arrivals.checking() : open != null && open.desk.checking(); }

    /** Four digits stand on a device that asks without the server, two on one that asks through it. An older page takes the first two of four. */
    void enter(String digits, Desk.Then then) {
        if (open == null || digits.length() > 2 && open.arrivals == null) then.entered(Desk.Entered.no(Desk.No.NONE));
        else if (digits.length() > 2) open.arrivals.enter(digits, then);
        else open.desk.enter(digits, then);
    }
    /** Whether the device that came with the copied link is the person's own. */
    void answer(String id, boolean yes, Desk.Then then) {
        if (open == null || open.arrivals == null) then.entered(Desk.Entered.no(Desk.No.NONE)); else open.arrivals.answer(id, yes, then);
    }
    void cancelEntry(String waits) { if (open != null) open.desk.cancelEntry(waits); }
    void decline() { if (four() != null) open.arrivals.decline(); else if (open != null) open.desk.decline(); }
    /** What the code on the screen says; null: there is none yet. */
    String openCode() { return number() == null ? null : open.arrivals != null ? open.arrivals.code() : open.desk.openCode(); }
    void codeClosed() {
        if (open == null) return;
        if (open.arrivals != null) open.arrivals.codeClosed(); else open.desk.codeClosed();
    }
    /** The link to copy as text; null: only the older way is there, and its code works on a camera alone. */
    String link() { return open == null || open.arrivals == null ? null : open.arrivals.link(); }
    /** This phone can ask without the server now. */
    boolean asks() { return ways.doors.asks() != null; }

    private final class Waiting implements Desk.Host, Arrivals.Host {
        private final Open of;
        Waiting(Open of) { this.of = of; }

        @Override public byte[][] box() { return of.meeting.box(); }
        @Override public Notes.Card card() { return host.card(); }
        @Override public Desk.Place place() {
            String number = numberOf(of);
            return number == null ? null : new Desk.Place(number, Whom.fingerprintOf(of.me), places());
        }
        @Override public List<String> places() { return of.places.get(); }
        @Override public void changed() {
            rests();
            host.changed();
        }
        @Override public void ring(String kind) {
            announced = together(kind, noticeKind(of));
            host.ring(announced);
        }
        @Override public void came(Entry entry, Notes.Card card, String kind) { came(entry, card); }
        @Override public void came(Entry entry, Notes.Card card) {
            if (card != null) parts.notes.change("named " + entry.key, kept -> kept.cards.put(entry.key, card));
            host.listChanged();
        }
        @Override public void met(String key) { host.listChanged(); }
    }

    // ------------------------------------------------------------------ this phone comes in, or makes itself known

    JoinFinds.Around near(String number, List<String> at) { return new NearAsk(number, at, ways.nets, ways.timers, ways.chance); }

    /** That device was heard just now, and this is what it is called; `card` null: it did not say. */
    private void met(String key, Notes.Card card) {
        long at = clock.getAsLong();
        parts.notes.change((card == null ? "heard " : "card ") + key, kept -> {
            kept.heard.put(key, at);
            if (card != null) kept.cards.put(key, card);
        });
    }

    private final class Runs implements JoinRun.Host {
        @Override public JoinLanes.Door door(JoinRequest.To to) { return older && to.qr == null ? null : ways.doors.asks(); }
        @Override public Notes.Card card() { return host.card(); }
        @Override public Speaker speaker(boolean resumes) { return host.speaker(resumes); }
        @Override public JoinFinds.Server line(Speaker speaker, String key) {
            return new JoinLine(ways.server, Links.keyOf(key, speaker, Speaker.As.NEXT), ways.timers, ways.random);
        }
        @Override public JoinFinds.Around near(JoinRequest.To to) {
            return Joining.this.near(to.number, to.code == null ? new ArrayList<>() : to.code.at);
        }
        @Override public void leave(Consumer<RuntimeException> then) { host.leave(then); }
        @Override public void came(String root, String by, Notes.Card card) {
            met(by, card);
            host.came();
        }
        @Override public void idle() { host.idle(); }
        @Override public void changed() { host.changed(); }
    }

    /** The connection with which this phone stands at the meeting server anyway. Its end is the service's. */
    private static final class Standing implements JoinFinds.Server {
        private final Meeting meeting;
        Standing(Meeting meeting) { this.meeting = meeting; }
        @Override public void ready(long ms, Consumer<Boolean> then) { then.accept(true); }
        @Override public void find(String number, JoinFinds.Answer then) { meeting.find(number, then); }
        @Override public void wake() { }
        @Override public void stop() { }
    }

    private final class Rounds implements Introduce.Host {
        private final Open of;
        Rounds(Open of) { this.of = of; }

        @Override public List<String> unheard() {
            List<String> all = new ArrayList<>();
            Look look = parts.store.look();
            if (look.list == null) return all;
            Notes.Kept kept = parts.notes.read();
            for (String key : look.list.standing().in) if (!key.equals(of.me) && !kept.heard.containsKey(key)) all.add(key);
            return all;
        }
        @Override public void find(Consumer<List<JoinFinds.Met>> then) {
            if (of.near != null) of.near.stop();
            of.near = near(of.digits, new ArrayList<>());
            JoinFinds.everybody(of.near, new Standing(of.meeting), of.digits, () -> open != of, then);
        }
        @Override public void ask(JoinFinds.Met met, String pub, Consumer<ListAsk.Answer> then) {
            ListAsk.ask(met, pub, new ListAsk.Me(of.me, data -> of.speaker.sign(data, Speaker.As.NOW), of.speaker.way()), ways.timers, of.list, then);
        }
        @Override public void took(String pub, ListAsk.Answer answer) {
            if (open != of) return;
            if (answer.is == ListAsk.Is.LIST) {
                if (of.speaker.take(pub, answer.given) == null) return;
                met(pub, answer.card);
            } else if (answer.is == ListAsk.Is.NOTICE) of.speaker.hear(pub, answer.given);
            else return;
            host.listChanged();
        }
    }
}
