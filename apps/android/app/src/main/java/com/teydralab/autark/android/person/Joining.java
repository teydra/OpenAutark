// Joining with two digits, as the service has it, like the desktop's runtime/person/joining.ts: this phone's own request, the requests of
// new devices that wait here, and the rounds in which it makes itself known to a device that was off when it came in. The three share the
// counts on the disk, the ways to the others, and what happens when the list changes.
// Owns: putting JoinRun, Desk and Introduce together for whoever speaks now. Never: who speaks (MyIdService), a rule of joining (JoinRun,
// JoinRequest, Desk), who may press. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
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

    /** What the phone itself gives: its ways to the others and its chance. */
    static final class Ways {
        final Meeting.Server server;
        final Supplier<Net> nets;
        final Timers timers;
        final Chance chance;
        final DoubleSupplier random;
        Ways(Meeting.Server server, Supplier<Net> nets, Timers timers, Chance chance, DoubleSupplier random) {
            this.server = server;
            this.nets = nets;
            this.timers = timers;
            this.chance = chance;
            this.random = random;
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
        Introduce introduce;
        JoinFinds.Around near;
        final ListAsk.Slot list = new ListAsk.Slot();
        Open(Speaker speaker, Meeting meeting, String root, String me, Supplier<List<String>> places, Reach reach) {
            this.speaker = speaker;
            this.meeting = meeting;
            this.root = root;
            this.me = me;
            this.digits = PersonProof.numberOf(PersonProof.longOf(root));
            this.places = places;
            this.reach = reach;
        }
    }

    final JoinRun run;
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
    static PersonError staysIn(String root, JoinRequest.To to, boolean instead) {
        if (root != null && PersonProof.numberOf(PersonProof.longOf(root)).equals(to.number)) return PersonError.refuse("This phone is in this My ID already.");
        return instead ? null : PersonError.refuse("This phone already has a My ID.");
    }

    /** The service speaks for `me` now. Before its two ways begin: this is told of requests from their first moment. */
    void open(Speaker speaker, Meeting meeting, String root, String me, Supplier<List<String>> places) {
        close();
        Open now = open = new Open(speaker, meeting, root, me, places, new Reach(ways.timers));
        now.desk = new Desk(parts, speaker, now.reach, clock, ways.timers, new Waiting(now));
        now.introduce = new Introduce(new Rounds(now), clock, ways.timers);
        now.introduce.look();
    }

    /** The requests that wait here and the rounds end; this phone's own request goes on. */
    void close() {
        Open was = open;
        open = null;
        if (was == null) return;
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
        String left = open == null ? null : open.desk.noticeKind();
        if (left != null && (left.equals(announced) || Desk.State.BOTH.equals(left) || Desk.State.BOTH.equals(announced))) return;
        announced = null;
        host.ring(null);
    }

    void listed() {
        if (open != null) open.desk.listed();
        if (open != null) open.introduce.look();
    }

    void wake() { if (open != null) open.introduce.wake(); }

    // ------------------------------------------------------------------ a new device comes to this phone

    /** The nine digits, once the server has said yes: before, they may be somebody else's as well. */
    String number() { return open == null ? null : numberOf(open); }

    private String numberOf(Open of) { return of.root.equals(parts.notes.read().number) ? of.digits : null; }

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
    Desk.State asking() { return open == null ? null : open.desk.state(); }
    boolean quiet() { return open != null && open.desk.quiet(); }
    /** The entry the page is at; null: nobody can come in here. */
    String group() { return open == null ? null : open.desk.group(); }
    String waits() { return open == null ? null : open.desk.waits(); }
    boolean checking() { return open != null && open.desk.checking(); }

    void enter(String digits, Desk.Then then) { if (open == null) then.entered(Desk.Entered.no(Desk.No.NONE)); else open.desk.enter(digits, then); }
    void cancelEntry(String waits) { if (open != null) open.desk.cancelEntry(waits); }
    void decline() { if (open != null) open.desk.decline(); }
    /** What the code on the screen says, another value each time; null: there is no number yet. */
    String openCode() { return number() == null ? null : open.desk.openCode(); }
    void codeClosed() { if (open != null) open.desk.codeClosed(); }

    private final class Waiting implements Desk.Host {
        private final Open of;
        Waiting(Open of) { this.of = of; }

        @Override public byte[][] box() { return of.meeting.box(); }
        @Override public Notes.Card card() { return host.card(); }
        @Override public Desk.Place place() {
            String number = numberOf(of);
            return number == null ? null : new Desk.Place(number, Whom.fingerprintOf(of.me), of.places.get());
        }
        @Override public void changed() {
            rests();
            host.changed();
        }
        @Override public void ring(String kind) {
            announced = of.desk.noticeKind();
            host.ring(announced);
        }
        @Override public void came(Entry entry, Notes.Card card, String kind) {
            if (card != null) parts.notes.change("named " + entry.key, kept -> kept.cards.put(entry.key, card));
            host.listChanged();
        }
        @Override public void met(String key) { host.listChanged(); }
    }

    // ------------------------------------------------------------------ this phone comes in, or makes itself known

    private JoinFinds.Around near(String number, List<String> at) { return new NearAsk(number, at, ways.nets, ways.timers, ways.chance); }

    /** That device was heard just now, and this is what it is called; `card` null: it did not say. */
    private void met(String key, Notes.Card card) {
        long at = clock.getAsLong();
        parts.notes.change((card == null ? "heard " : "card ") + key, kept -> {
            kept.heard.put(key, at);
            if (card != null) kept.cards.put(key, card);
        });
    }

    private final class Runs implements JoinRun.Host {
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
