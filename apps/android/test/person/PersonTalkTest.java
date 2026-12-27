package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Whole phones of one person that talk through lines: nobody comes in who is not in the list, and nobody who is in it falls out. */
public final class PersonTalkTest {
    private static final long YEAR = 365 * Phone.DAY;

    public static void main(String[] args) {
        aNewDeviceIsKnownEverywhere();
        aRemovedDeviceHearsItsRemovalAndNothingElse();
        aRemovedDeviceBringsNobodyIn();
        aStrangerHearsNothingAndChangesNothing();
        whatIsNoMessageChangesNothing();
        aLineThatEndsInTheMiddleDropsNobody();
        aFullDiskDropsNobody();
        whatWaitsGoesWithTheLine();
        messagesCost();
        wrongSignaturesCostTheirSender();
        aRemovedDeviceDoesNotPayForOthers();
        onlySoManyNames();
        anAppKilledInTheMiddleOfAListDropsNobody();
        aClockThatIsAYearWrongDropsNobody();
        turnsAreFair();
        System.out.println("person talk: " + People.assertions + " checks");
    }

    /** One phone's end of a line. */
    private static final class Side implements Line.Around, Line.Channel {
        final Phone phone;
        final Notes notes;
        final Notes.Card card;
        final Patience patience;
        final List<String> said = new ArrayList<>();
        /** With `waits` a message lies here until its turn comes. */
        final List<Runnable> lying = new ArrayList<>();
        boolean waits;
        Side other;
        Line line;
        boolean open;

        Side(String name, Phone phone) {
            this.phone = phone;
            notes = new Notes(phone.disk);
            card = new Notes.Card(name, Notes.Card.PHONE);
            patience = new Patience(() -> phone.clock);
        }

        private boolean out(String peer) {
            Look look = phone.store.look();
            return look.list == null || !look.list.standing().in.contains(peer);
        }

        void to(Side side) {
            other = side;
            said.clear();
            open = true;
            String peer = side.phone.me();
            line = new Line(peer, this, new Line.Deps(phone.store, phone.speaker, notes, () -> phone.clock, this), new Patience.Purse() {
                @Override public boolean may() { return patience.may(peer, out(peer)); }
                @Override public boolean spend(Patience.Cost cost) { return patience.spend(peer, out(peer), cost); }
            }, work -> { if (waits) lying.add(work); else work.run(); });
        }

        void turn() {
            for (Runnable work : lying) work.run();
            lying.clear();
        }

        /** All this phone holds, as one message; `more` stands beside it. */
        Map<String, Object> list(Object... more) {
            Map<String, Object> list = Json.map("t", "list", "v", 1, "list", Phone.values(phone.store.look().list.entries), "card", card.map());
            list.putAll(Json.map(more));
            return list;
        }

        @Override public Notes.Card card() { return card; }
        @Override public void changed() {}
        @Override public void noted() {}
        @Override public void close() { open = false; }
        @Override public void send(Map<String, Object> message) {
            String text = Json.write(message);
            said.add(text);
            WIRE.add(() -> { if (other.open) other.line.gets(Json.parse(text)); });
        }

        Set<String> ids() {
            Set<String> ids = new HashSet<>();
            for (Entry entry : phone.store.look().list.entries) ids.add(entry.id());
            return ids;
        }
    }

    private static final Deque<Runnable> WIRE = new ArrayDeque<>();

    /** A line between both, of which only the first `arrive` messages arrive. How many there were. */
    private static int talk(Side a, Side b, int arrive) {
        WIRE.clear();
        a.to(b);
        b.to(a);
        a.line.tell();
        if (b.open) b.line.tell();
        int count = 0;
        for (; !WIRE.isEmpty(); count++) {
            if (count > 40) throw new AssertionError("they never stop talking");
            Runnable message = WIRE.remove();
            if (count < arrive) message.run();
        }
        return count;
    }

    private static int talk(Side a, Side b) { return talk(a, b, Integer.MAX_VALUE); }

    private static Side first(String name) { return new Side(name, Phone.begun()); }

    private static Side joined(String name, Side by) {
        Phone phone = new Phone();
        phone.speak();
        by.phone.lets(phone);
        return new Side(name, phone);
    }

    private static void removes(Side by, Side out) {
        equal(null, new Acts(by.phone.speaker, by.notes).remove(out.phone.me(), Collections.emptyList(), Collections.emptyList()), "it is removed");
    }

    private static void in(Side... sides) { for (Side side : sides) equal(Look.Is.IN, side.phone.is(), side.card.name + " is in"); }

    private static void aNewDeviceIsKnownEverywhere() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        Side c = joined("Tablet", b); // `a` does not know it yet
        check(!a.ids().equals(b.ids()), "one of them knows more");
        talk(a, b);
        equal(b.ids(), a.ids(), "both hold the same");
        talk(b, c);
        talk(a, b);
        in(a, b, c);
        equal("Tablet", a.notes.read().cards.get(c.phone.me()).name, "a name comes through the device between");
        check(a.open && b.open, "the line stays");
        String record = Arrays.toString(a.phone.record());
        check(talk(a, b) <= 4, "when nothing is new they say little");
        equal(record, Arrays.toString(a.phone.record()), "and nothing is written");
    }

    private static void aRemovedDeviceHearsItsRemovalAndNothingElse() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        Side c = joined("Lost phone", a);
        talk(a, b);
        talk(a, c);
        removes(a, c);
        equal(Collections.singletonList(Collections.emptyList()), new ArrayList<>(a.notes.read().knows.values()), "nobody knows of it yet, and that is noted");
        talk(a, b); // `b` was told by `a`, `c` was not
        equal(Collections.singletonList(Collections.singletonList(b.phone.me())), new ArrayList<>(a.notes.read().knows.values()), "now one does");
        String record = Arrays.toString(b.phone.record());
        talk(b, c);
        check(!b.said.isEmpty() && b.said.size() <= 2, "it hears that at once, and once more if its own list crossed it");
        for (String said : b.said) {
            equal(new HashSet<>(Arrays.asList("t", "v", "notice")), Json.object(said).keySet(), "its removal alone");
            for (Side side : Arrays.asList(a, b, c)) check(!said.contains(side.card.name), "no name");
            check(!said.contains(b.phone.me()), "not even who else is in");
        }
        equal(Look.Is.OUT, c.phone.is(), "it knows that it is out");
        check(!b.open, "the line is over");
        check(b.notes.read().told.containsKey(c.phone.me()), "and nobody tells it again");
        equal(record, Arrays.toString(b.phone.record()), "what it said changed nothing");
        in(a, b);
        equal(null, c.phone.speaker.give(a.phone.me()), "and it tells nobody a list any more");
    }

    private static void aRemovedDeviceBringsNobodyIn() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        Side thief = joined("Lost phone", a);
        talk(a, b);
        removes(a, thief);
        talk(a, b);
        Side his = joined("His PC", thief); // the lost one was offline and lets another one in
        String record = Arrays.toString(b.phone.record());
        talk(b, his);
        equal(Collections.emptyList(), b.said, "a device nobody of the list let in hears nothing");
        check(!b.open, "and has no line");
        talk(thief, b);
        for (String said : b.said) equal("notice", Json.object(said).get("t"), "the removed one hears that it is out");
        equal(record, Arrays.toString(b.phone.record()), "nothing of theirs is believed");
        check(!b.phone.store.look().list.standing().in.contains(his.phone.me()), "it is not in");
        check(!b.notes.read().cards.containsKey(his.phone.me()), "and its name is not kept");
        in(a, b);
    }

    private static void aStrangerHearsNothingAndChangesNothing() {
        Side a = first("Anna's phone");
        Side stranger = first("Somebody's phone");
        String record = Arrays.toString(a.phone.record());
        talk(a, stranger);
        equal(Collections.emptyList(), a.said, "a stranger hears nothing");
        check(!a.open, "and has no line");
        a.to(stranger);
        a.line.gets(Json.map("t", "list", "v", 1, "list", Phone.values(stranger.phone.store.look().list.entries), "card", stranger.card.map()));
        a.line.gets(Json.map("t", "heard", "v", 1));
        equal(Collections.emptyList(), a.said, "also when it speaks first");
        equal(record, Arrays.toString(a.phone.record()), "and is not believed");
        check(a.notes.read().cards.isEmpty() && a.notes.read().told.isEmpty() && a.notes.read().heard.isEmpty(), "and not noted");
        in(a);
    }

    private static void whatIsNoMessageChangesNothing() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        talk(a, b);
        String record = Arrays.toString(a.phone.record());
        for (String text : Arrays.asList("null", "7", "\"list\"", "[]", "{}", "{\"t\":7}", "{\"t\":\"list\"}", "{\"t\":\"list\",\"v\":1,\"list\":7}", "{\"t\":\"list\",\"v\":1,\"list\":[null,[],{}]}",
                "{\"t\":\"list\",\"v\":1,\"list\":[],\"card\":[],\"cards\":[],\"agents\":\"\"}", "{\"t\":\"notice\"}", "{\"t\":\"notice\",\"notice\":{\"chain\":[],\"removal\":null}}", "{\"t\":\"have\"}", "{\"t\":\"have\",\"h\":7}",
                "{\"t\":\"heard\"}", "{\"t\":\"tomorrow\",\"v\":2}")) {
            a.to(b);
            a.line.gets(Json.parse(text));
            check(a.open, "the line stays after " + text);
        }
        equal(record, Arrays.toString(a.phone.record()), "nothing changed");
        equal("Old phone", a.notes.read().cards.get(b.phone.me()).name, "it keeps its name");
        in(a, b);
    }

    private static void aLineThatEndsInTheMiddleDropsNobody() {
        for (int arrive = 0; ; arrive++) {
            Side a = first("Anna's phone");
            Side b = joined("Old phone", a);
            Side c = joined("Tablet", b);
            Side lost = joined("Lost phone", a);
            removes(a, lost);
            int all = talk(a, b, arrive);
            in(a, b, c);
            talk(a, b);
            talk(b, c);
            in(a, b, c);
            equal(a.ids(), b.ids(), "the next line brings all of it, after " + arrive);
            equal(a.ids(), c.ids(), "to the third as well");
            check(!c.phone.store.look().list.standing().in.contains(lost.phone.me()), "the removal too");
            if (arrive >= all) return;
        }
    }

    private static void aFullDiskDropsNobody() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        joined("Tablet", b);
        String record = Arrays.toString(a.phone.record());
        a.phone.disk.full = true;
        for (int time = 1; time <= 3; time++) {
            talk(a, b);
            equal(record, Arrays.toString(a.phone.record()), "the old state stands");
            in(a, b);
            check(!a.open, "the line ends, or the same list would come for ever");
            equal(Patience.FIRST_MS, a.patience.left(b.phone.me(), false), "a minute each time, for it is not the other one's fault; time " + time);
            a.phone.clock += Patience.FIRST_MS;
            b.phone.clock += Patience.FIRST_MS;
        }
        a.phone.disk.full = false;
        talk(a, b);
        equal(b.ids(), a.ids(), "and then it has the list");
    }

    private static void whatWaitsGoesWithTheLine() {
        for (int more = 0; more < 2; more++) {
            Side a = first("Anna's phone");
            Side b = joined("Old phone", a);
            joined("Tablet", b);
            String record = Arrays.toString(a.phone.record());
            a.to(b);
            a.waits = true;
            a.line.gets(b.list());
            for (int i = 1; i < Line.MAX_WAITING + more; i++) a.line.gets(Json.map("t", "heard", "v", 1));
            equal(more == 0, a.open, "so many may wait, and not one more");
            a.turn();
            if (more == 0) equal(b.ids(), a.ids(), "what waited is heard");
            else {
                equal(record, Arrays.toString(a.phone.record()), "nothing of what waited counts");
                check(a.notes.read().cards.isEmpty(), "nor its name");
            }
            equal(0L, a.patience.left(b.phone.me(), false), "and it may come again at once");
            in(a, b);
        }
    }

    private static void messagesCost() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        joined("Tablet", b);
        a.to(b);
        int count = 0;
        for (; a.open; count++) {
            if (count > Patience.CALM) throw new AssertionError("it may talk for ever");
            a.line.gets(Json.map("t", "heard", "v", 1));
        }
        check(count >= Patience.CALM / 2, "an honest device never comes near that: " + count);
        long wait = a.patience.left(b.phone.me(), false);
        equal(Patience.FIRST_MS, wait, "then it waits");
        in(a, b);
        a.phone.clock += wait;
        equal(0L, a.patience.left(b.phone.me(), false), "and comes again");
        talk(a, b);
        equal(b.ids(), a.ids(), "with all it has to say");
    }

    private static void wrongSignaturesCostTheirSender() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        Side c = joined("PC", a);
        Side d = joined("Second PC", a);
        joined("Tablet", c);
        joined("New phone", d);
        a.patience.spend(c.phone.me(), false, new Patience.Cost(0, 1, null));
        String record = Arrays.toString(a.phone.record());
        a.to(c);
        a.waits = true;
        a.line.gets(c.list());
        check(a.open, "something was left when this came in");
        a.patience.spend(b.phone.me(), false, new Patience.Cost(0, Patience.CALM + 1, Patience.How.STOPPED));
        a.turn();
        a.waits = false;
        check(!a.open, "no signature of one that sent a wrong one is looked at while nothing is left, also when its message came before");
        equal(record, Arrays.toString(a.phone.record()), "so nothing changed");
        a.to(c);
        a.line.gets(c.list());
        check(!a.open, "a new line changes nothing about that");
        equal(record, Arrays.toString(a.phone.record()), "nor does the list");
        a.to(d);
        a.line.gets(d.list());
        check(a.open && a.ids().containsAll(d.ids()), "one that never sent a wrong one is heard all the same");
        long wait = a.patience.left(c.phone.me(), false);
        check(wait > 0 && wait <= Patience.LONGEST_MS, "it waits: " + wait);
        a.phone.clock += wait;
        a.to(c);
        a.line.gets(c.list());
        check(a.ids().containsAll(c.ids()), "and then it is heard");
        in(a, b, c, d);
    }

    private static void aRemovedDeviceDoesNotPayForOthers() {
        Side a = first("Anna's phone");
        Side b = joined("Old phone", a);
        Side lost = joined("Lost phone", a);
        removes(a, lost);
        check(a.patience.spend(lost.phone.me(), true, new Patience.Cost(0, 1, null)), "one wrong signature ends nothing");
        a.patience.spend(b.phone.me(), false, new Patience.Cost(0, 2 * Patience.CALM, Patience.How.STOPPED));
        check(a.patience.may(lost.phone.me(), true), "what others owe is not its matter");
        equal(0L, a.patience.left(lost.phone.me(), true), "it may come at once");
        talk(a, lost);
        equal(Look.Is.OUT, lost.phone.is(), "and hears that it is out");
    }

    private static void onlySoManyNames() {
        for (int before : new int[] { 255, 256 }) {
            Side a = first("Anna's phone");
            Side b = joined("Old phone", a);
            Side c = joined("Tablet", a);
            Map<String, Object> cards = Json.map();
            for (int i = 0; i < before; i++) cards.put("nobody " + i, c.card.map());
            cards.put(c.phone.me(), c.card.map());
            a.to(b);
            a.line.gets(b.list("cards", cards));
            equal(before < 256, a.notes.read().cards.containsKey(c.phone.me()), "the first 256 names are looked at, and no more");
            check(a.open, "it costs nothing else");
        }
    }

    private static void anAppKilledInTheMiddleOfAListDropsNobody() {
        int stops = 0;
        for (Phone.When when : Phone.When.values()) {
            for (int step = 0; ; step++) {
                Side a = first("Anna's phone");
                Side b = joined("Old phone", a);
                Side c = joined("Tablet", b);
                String me = a.phone.me();
                a.phone.killAt(step, when);
                boolean killed = false;
                try { talk(a, b); } catch (Phone.Killed end) { killed = true; }
                a.phone.start();
                a.phone.speak();
                equal(me, a.phone.me(), "the same key after a stop " + when + " step " + step);
                in(a, b);
                talk(a, b);
                equal(b.ids(), a.ids(), "and the list after all");
                check(a.phone.store.look().list.standing().in.contains(c.phone.me()), "with the new device");
                if (!killed) break;
                stops++;
            }
        }
        check(stops >= 6, "it was stopped at every step: " + stops);
    }

    private static void aClockThatIsAYearWrongDropsNobody() {
        for (long wrong : new long[] { -YEAR, YEAR }) {
            Side a = first("Anna's phone");
            Side b = joined("Old phone", a);
            talk(a, b);
            b.phone.clock += wrong;
            Side c = joined("Tablet", b);
            talk(a, b);
            talk(b, c);
            in(a, b, c);
            equal(a.ids(), b.ids(), "both hold the same");
            for (Side side : Arrays.asList(a, b)) {
                Side peer = side == a ? b : a;
                equal(0L, side.patience.left(peer.phone.me(), false), "no line waits");
                Whom whom = Whom.of(side.phone.store.look(), side.notes.read(), side.phone.clock);
                Set<String> pins = new HashSet<>();
                for (Whom.Pin pin : whom.pins) pins.add(pin.pub);
                equal(new HashSet<>(Arrays.asList(peer.phone.me(), c.phone.me())), pins, "they look for each other");
            }
            b.phone.clock -= wrong; // the clock is set right again
            equal(0L, b.patience.left(a.phone.me(), false), "and no line waits after that");
            talk(a, b);
            in(a, b, c);
        }
    }

    /** A clock and timers that only move when the test says so. */
    static final class Hours implements Timers {
        private final List<Object[]> set = new ArrayList<>();
        long now = 1_800_000_000_000L;
        @Override public Object set(Runnable work, long ms) {
            Object[] timer = { now + ms, work };
            set.add(timer);
            return timer;
        }
        @Override public void clear(Object timer) { set.remove(timer); }
        void pass(long ms) {
            for (long end = now + ms; ; ) {
                Object[] next = null;
                for (Object[] timer : set) if ((Long) timer[0] <= end && (next == null || (Long) timer[0] < (Long) next[0])) next = timer;
                if (next == null) { now = end; return; }
                set.remove(next);
                now = Math.max(now, (Long) next[0]);
                ((Runnable) next[1]).run();
            }
        }
        int waiting() { return set.size(); }
    }

    private static void turnsAreFair() {
        Hours hours = new Hours();
        Turns turns = new Turns(hours, () -> hours.now);
        StringBuilder done = new StringBuilder();
        for (int i = 0; i < 50; i++) turns.add("loud", () -> { done.append('l'); hours.now += 5; });
        turns.add("calm", () -> done.append('c'));
        turns.add("broken", () -> { done.append('b'); throw new IllegalStateException("its own matter"); });
        turns.add("calm", () -> done.append('c'));
        hours.pass(400);
        check(done.toString().startsWith("llcblc") || done.toString().startsWith("lcblc"), "one that says much does not keep the others waiting: " + done);
        check(done.length() > 10, "and an error ends nothing but itself");
        turns.add("slow", () -> { done.append('s'); hours.now += 100_000; });
        hours.pass(101_000);
        check(done.indexOf("s") > 0, "slow work is done");
        turns.stop();
        int length = done.length();
        turns.add("late", () -> done.append('x'));
        hours.pass(100_000);
        equal(length, done.length(), "after the end nothing is done");
        equal(0, hours.waiting(), "and no timer stays");
    }
}
