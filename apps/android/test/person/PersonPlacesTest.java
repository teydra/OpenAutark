package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.PeerChannel;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonLineTest.entries;
import static com.teydralab.autark.android.person.PersonLineTest.pub;
import static com.teydralab.autark.android.person.PersonLineTest.seed;
import static com.teydralab.autark.android.person.PersonLineTest.text;

/** What a new place on the own network does (Near, Links.found): it wakes its own device, at most so often, and no other one; and a phone asks
 *  there only while it keeps in touch with somebody, from the first other device on. */
public final class PersonPlacesTest {
    static final long BEGIN = 1_800_000_000_000L;

    private static String fp(String name) { return Whom.fingerprintOf(pub(name)); }

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        List<Map<String, Object>> own = new ArrayList<>();
        Map<String, PersonLineTest.Case> tests = new LinkedHashMap<>();
        tests.put("a device with a new place is tried at once, and the others rest on", one -> alone());
        tests.put("a hundred places in a minute make three tries more", one -> hundred());
        tests.put("the last place told is the one the next try uses", one -> last());
        tests.put("one device's empty account does not hold up another's place", one -> another());
        tests.put("the account is empty and no rest runs: an ordinary one begins", one -> noWay());
        tests.put("a place that was paid for is tried though the next one is not", one -> paid());
        tests.put("a place draws from the account while a line stands, and does nothing to the line", one -> stands());
        tests.put("a place of a device it does not keep in touch with does nothing", one -> nobody());
        tests.put("a device that left and came back elsewhere has its line within a second", one -> back());
        tests.put("a device that moves now and then has its line each time", one -> moves());
        tests.put("a phone that knows no other device asks nobody, until the first one comes", one -> first());
        tests.put("the record cannot be read at the start: it asks as soon as it can", one -> silentStart());
        tests.put("two devices that only just joined find each other within a second", one -> joined(false));
        tests.put("the last device leaves before the second question: no repeat waits", one -> leavesEarly());
        tests.put("alone again, it finds its next device within a second too", one -> joined(true));
        tests.put("the last device heard its removal: the next one is the first again", one -> afterRemoval());
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("places", own, one -> tests.get(text(one, "name")).run(one));
        PersonLineTest.ended("person places");
    }

    /** A network of the test: every question reaches every other phone on it, and a dial reaches whoever listens at that address. */
    static final class Street {
        final Time time = new Time(BEGIN);
        final Map<String, Door> doors = new LinkedHashMap<>();
        int asked;

        final class Door implements Net {
            final String address;
            Hears hears;
            Door(String address) { this.address = address; doors.put(address, this); }
            @Override public void start(Hears hears) { this.hears = hears; }
            @Override public void ask(byte[] message) {
                asked++;
                for (Door door : new ArrayList<>(doors.values())) if (door != this) time.post(() -> door.hears.message(message, address, NearWords.PORT));
            }
            @Override public void answer(byte[] message, String to, int port) { time.post(() -> doors.get(to).hears.message(message, address, NearWords.PORT)); }
            @Override public void dial(String to, int port, Consumer<Pipe> then, Runnable over) {
                Time.End[] pipe = time.pipe();
                time.post(() -> doors.get(to).hears.incoming(pipe[1], "192.168.1.9", proven -> {}));
                time.post(() -> then.accept(pipe[0]));
            }
            @Override public List<String> own() { return Collections.singletonList(address); }
            @Override public void look() {}
            @Override public void search(Hears hears) { throw new AssertionError("only a join searches"); }
            @Override public void dial(String to, int port, String path, int most, Consumer<Pipe> then) { throw new AssertionError("only a join asks at a path"); }
            @Override public void stop() { doors.remove(address); }
        }
    }

    /** B with its real lines: it dials A and C, because its fingerprint is the smallest. Each try and the place it went to is noted. */
    static final class Home implements Line.Around {
        final Time time;
        final Phone phone = new Phone();
        final Notes notes = new Notes(phone.disk);
        final Links links;
        /** When each device was tried, from the begin on, and where. */
        final Map<String, List<Long>> tries = new LinkedHashMap<>();
        final Map<String, List<Integer>> went = new LinkedHashMap<>();
        /** Where each was heard last, and where it is; null: there is no way. */
        final Map<String, Integer> told = new LinkedHashMap<>();
        final Map<String, Integer> where = new LinkedHashMap<>();
        final List<PeerChannel> lines = new ArrayList<>();
        /** Whether a try without a place there is one that fails; else there is no way at all. */
        boolean roads = true;
        Near near;

        Home() { this(new Time(BEGIN), "B", entries(Arrays.asList(0.0, 1.0, 2.0))); }

        Home(Time time, String me, List<Entry> list) {
            this.time = time;
            for (String name : new String[] { "A", "C" }) { tries.put(name, new ArrayList<>()); went.put(name, new ArrayList<>()); }
            PersonLineTest.holds(phone, me, list, time.at - Phone.DAY);
            phone.clock = time.at;
            time.moves = time.moves.andThen(now -> phone.clock = now);
            phone.speak();
            links = new Links(new Line.Deps(phone.store, phone.speaker, notes, () -> phone.clock, this), time, Collections.singletonList(new Links.Way() {
                @Override public boolean open(String to, Consumer<Pipe> then) { return near != null ? near.open(to, then) : dials(to, then); }
                @Override public void needed(boolean hasPeers) { if (near != null) near.needed(hasPeers); }
            }), () -> {});
        }

        private boolean dials(String to, Consumer<Pipe> then) {
            String name = to.equals(fp("A")) ? "A" : "C";
            Integer place = told.get(name);
            if (place == null && !roads) return false;
            tries.get(name).add(time.at - BEGIN);
            went.get(name).add(place);
            if (place == null || !place.equals(where.get(name))) { time.post(() -> then.accept(null)); return true; }
            Time.End[] pipe = time.pipe();
            PeerChannel.answer(pipe[1], DeviceKey.of(seed(name)), "my-id", key -> Crypto.b64url(key).equals(pub("B")), new PeerChannel.Done() {
                @Override public void open(PeerChannel channel) { lines.add(channel); }
                @Override public void failed() {}
            });
            time.post(() -> then.accept(pipe[0]));
            return true;
        }

        /** It starts, and so much time passes. */
        Home runs(long ms) { links.reach(); return passes(ms); }
        Home passes(long ms) { time.until(time.at + ms); return this; }
        void hears(String name, int place) { told.put(name, place); links.found(fp(name)); time.settle(); }
        void ends() { for (PeerChannel line : new ArrayList<>(lines)) line.close(); lines.clear(); time.settle(); }
        List<Long> from(String name, int at) { return tries.get(name).subList(Math.min(at, tries.get(name).size()), tries.get(name).size()); }

        /** On a street, with everything it needs on its own network. */
        static Home on(Street street, String address, String me, List<Entry> list) {
            Home home = new Home(street.time, me, list);
            home.near = new Near(street.new Door(address), street.time, () -> street.time.at, Crypto::random, PersonProof.longOf(home.phone.root()), fp(me), new NoNumber() {
                @Override public List<String> known() { return home.links.known(); }
                @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { home.links.answer(pipe, address, proven); }
                @Override public void found(String fp) { home.links.found(fp); }
            });
            home.near.listens(5_000);
            home.links.reach();
            return home;
        }

        @Override public Notes.Card card() { return new Notes.Card("My own device", "phone"); }
        @Override public void changed() { if (phone.is() == Look.Is.OUT) links.end(phone.store.look(), () -> {}); else links.tell(); }
        @Override public void noted() {}
    }

    // ------------------------------------------------------------------ a new place

    private static void alone() {
        Home calm = new Home().runs(20_000);
        Home home = new Home().runs(20_000);
        equal(Arrays.asList(0L, 2_000L, 6_000L, 14_000L), home.tries.get("A"), "the next one would be at 30 seconds");
        home.hears("A", 7);
        calm.passes(100_000);
        home.passes(100_000);
        equal(Arrays.asList(20_000L, 22_000L, 26_000L, 34_000L), home.from("A", 4).subList(0, 4), "at once, and its count begins anew");
        equal(7, home.went.get("A").get(4), "where it went");
        equal(30_000L, calm.from("A", 4).get(0), "without the place");
        check(home.tries.get("C").size() > 5, "the other device was tried too");
        equal(calm.tries.get("C"), home.tries.get("C"), "the other device's rests and their doubling");
    }

    private static void hundred() {
        Home calm = new Home().runs(80_000);
        Home home = new Home().runs(20_000);
        for (int place = 0; place < 100; place++) { home.hears("A", place); home.passes(600); }
        equal(Arrays.asList(20_000L, 20_600L, 21_200L, 23_200L, 27_200L, 35_200L, 51_200L), home.from("A", 4), "three at once, then its rests as ever");
        equal(calm.tries.get("C"), home.tries.get("C"), "none to another device because of it");
        home.passes(100);
        int before = home.tries.get("A").size();
        home.hears("A", 100);
        equal(Arrays.asList(80_100L), home.from("A", before), "one came back after a minute");
        home.passes(100);
        home.hears("A", 101);
        equal(before + 1, home.tries.get("A").size(), "and only one");
    }

    private static void last() {
        Home home = new Home().runs(20_000);
        for (int place = 1; place <= 5; place++) { home.hears("A", place); home.passes(100); }
        equal(Arrays.asList(1, 2, 3), home.went.get("A").subList(4, home.went.get("A").size()), "the places it went to at once");
        home.passes(3_000);
        equal(Arrays.asList(22_200L), home.from("A", 7), "at the end of the rest that runs");
        equal(5, home.went.get("A").get(7), "it goes to the last one");
    }

    private static void another() {
        Home home = new Home().runs(20_000);
        for (int place = 1; place <= 4; place++) { home.hears("A", place); home.passes(100); }
        equal(7, home.tries.get("A").size(), "the account is empty");
        int before = home.tries.get("C").size();
        home.hears("C", 50);
        equal(Arrays.asList(20_400L), home.from("C", before), "the other device at once");
    }

    private static void noWay() {
        Home home = new Home();
        home.roads = false;
        home.runs(20_000);
        equal(0, home.tries.get("A").size(), "no way, and no rest for it");
        for (int place = 1; place <= 3; place++) { home.hears("A", place); home.told.remove("A"); home.links.wake(); home.passes(100); }
        equal(3, home.tries.get("A").size(), "the account is empty, and nothing waits");
        home.passes(5_000);
        equal(3, home.tries.get("A").size(), "still nothing");
        home.hears("A", 4);
        equal(3, home.tries.get("A").size(), "not at once");
        home.passes(2_000);
        equal(Arrays.asList(27_300L), home.from("A", 3), "after the first rest");
        equal(4, home.went.get("A").get(3), "at the new place");
    }

    private static void paid() {
        Home home = new Home();
        home.roads = false;
        home.runs(1_000);
        home.links.reach(); // its turn is taken: what comes now waits for the next one
        for (int place = 1; place <= 4; place++) { home.told.put("A", place); home.links.found(fp("A")); } // three are paid for, the fourth is not
        home.passes(100);
        equal(Arrays.asList(1_020L), home.tries.get("A"), "tried at the next turn");
        equal(4, home.went.get("A").get(0), "at the last place");
    }

    private static void stands() {
        Home home = new Home();
        home.where.put("A", 1);
        home.told.put("A", 1);
        home.runs(1_000);
        check(home.links.online(pub("A")), "a line stands");
        for (int place = 2; place <= 4; place++) home.hears("A", place);
        home.passes(1_000);
        check(home.links.online(pub("A")) && home.tries.get("A").size() == 1, "it goes on, and nothing else is opened");
        home.ends();
        home.passes(5_000);
        int before = home.tries.get("A").size();
        home.hears("A", 5);
        equal(before, home.tries.get("A").size(), "those three drew from the account");
    }

    private static void nobody() {
        Home calm = new Home().runs(20_000);
        Home home = new Home().runs(20_000);
        for (int place = 0; place < 10; place++) home.links.found(fp("X"));
        calm.passes(60_000);
        home.passes(60_000);
        equal(calm.tries, home.tries, "every try as without it");
    }

    private static void back() {
        Home home = new Home();
        home.where.put("A", 1);
        home.runs(0).hears("A", 1);
        home.passes(5_000);
        check(home.links.online(pub("A")), "a line stands");
        home.where.remove("A");
        home.ends();
        home.passes(600_000);
        check(!home.links.online(pub("A")), "it is away");
        home.where.put("A", 2);
        home.hears("A", 2);
        home.passes(1_000);
        check(home.links.online(pub("A")), "its line within a second");
    }

    /** It asks twice on each new network and is in one place there: its line stands each time, opened once. */
    private static void moves() {
        Home home = new Home().runs(0);
        for (int place = 0; place < 6; place++) {
            home.where.put("A", place);
            int before = home.tries.get("A").size();
            home.hears("A", place);
            home.passes(1_000);
            check(home.links.online(pub("A")), "network " + place);
            home.passes(60_000);
            equal(before + 1, home.tries.get("A").size(), "tries on network " + place);
            home.where.remove("A");
            home.ends();
            home.passes(60_000);
        }
    }

    // ------------------------------------------------------------------ whom it asks for

    /** `home` lets the device of `add` in, as the joining does it. */
    private static void letsIn(Home home, Entry add) {
        Entry entry = home.phone.speaker.letIn(add.key, add.join, add.sig).entry;
        check(entry != null && entry.id().equals(add.id()), "it is in the list");
    }

    private static void first() {
        Street street = new Street();
        Home home = Home.on(street, "192.168.1.10", "A", entries(Arrays.asList(0.0)));
        home.passes(60_000);
        home.near.refresh();
        home.links.wake();
        home.passes(60_000);
        equal(0, street.asked, "questions while there is nobody to ask for");
        long since = street.time.at;
        letsIn(home, PersonLineTest.entry(1));
        home.links.tell();
        street.time.until(since);
        equal(1, street.asked, "it asks at once");
        street.time.until(since + Near.AGAIN_MS);
        equal(2, street.asked, "and once more, as at a start");
        home.passes(600_000);
        equal(2, street.asked, "and that was all");
    }

    private static void silentStart() {
        Street street = new Street();
        Home home = new Home(street.time, "A", entries(Arrays.asList(0.0, 1.0)));
        home.phone.disk.silent = true;
        home.near = new Near(street.new Door("192.168.1.10"), street.time, () -> street.time.at, Crypto::random, String.join("", Collections.nCopies(64, "a")), fp("A"), new NoNumber() {
            @Override public List<String> known() { return home.links.known(); }
            @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { proven.accept(false); }
            @Override public void found(String fp) {}
        });
        home.near.listens(5_000);
        home.links.reach();
        home.passes(10_000);
        equal(0, street.asked, "it does not know whether there is anybody");
        home.phone.disk.silent = false;
        home.passes(3_000);
        equal(2, street.asked, "it asks by itself");
    }

    /** A first device joins, then leaves of its own accord. The phone stays on the same network. */
    private static void aloneAgain(Street street, Home home, long after) {
        Phone peer = new Phone();
        peer.speak();
        home.phone.lets(peer);
        home.links.tell();
        home.passes(after);
        int questions = after < Near.AGAIN_MS ? 1 : 2;
        equal(questions, street.asked, "questions for the first device");
        peer.speaker.leave();
        peer.tells(home.phone);
        home.links.tell();
        home.passes(100);
        check(home.links.known().isEmpty(), "it has nobody left to ask for");
        equal(0, street.time.waiting(), "nothing waits while alone");
        home.passes(2 * Near.AGAIN_MS);
        equal(questions, street.asked, "no question while alone again");
    }

    private static void afterRemoval() {
        Street street = new Street();
        List<Entry> both = entries(Arrays.asList(0.0, 1.0));
        Home home = Home.on(street, "192.168.1.10", "A", both);
        Home other = Home.on(street, "192.168.1.11", "B", both);
        home.passes(5_000); // both rounds of questions are over
        check(home.links.online(pub("B")), "a line stands");
        int before = street.asked;
        home.phone.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList());
        home.links.tell();
        home.passes(100);
        check(home.notes.read().told.containsKey(pub("B")), "the removal was heard");
        boolean alone = home.links.known().isEmpty();
        equal(before, street.asked, "no new question on removal");
        other.near.stop();

        Phone next = new Phone();
        next.speak();
        home.phone.lets(next);
        home.links.tell();
        home.passes(0); // before the rest of the closed line ends
        equal(before + 1, street.asked, "it asks for the new device at once");
        check(alone, "nobody left to reach as soon as the receipt was noted");
        home.passes(Near.AGAIN_MS);
        equal(before + 2, street.asked, "and once more");
    }

    private static void leavesEarly() {
        Street street = new Street();
        Home home = Home.on(street, "192.168.1.10", "A", entries(Arrays.asList(0.0)));
        home.passes(5_000);
        aloneAgain(street, home, Near.AGAIN_MS / 2);
    }

    /** The phone learns of a new device only when that one's own questions are long gone. */
    private static void joined(boolean again) {
        for (String[] who : new String[][] { { "A", "B" }, { "B", "A" } }) { // whichever of the two opens the line
            Street street = new Street();
            boolean plain = who[0].equals("A");
            Home old = Home.on(street, "192.168.1.10", who[0], entries(Arrays.asList(plain ? 0.0 : 15.0)));
            old.passes(5_000);
            if (again) aloneAgain(street, old, 2 * Near.AGAIN_MS);
            Home joins = Home.on(street, "192.168.1.11", who[1], entries(plain ? Arrays.asList(0.0, 1.0) : Arrays.asList(15.0, 16.0)));
            joins.passes(3_000);
            check(!old.links.online(pub(who[1])), "the old one does not know it yet");
            int before = street.asked;
            letsIn(old, PersonLineTest.entry(plain ? 1 : 16));
            old.links.tell();
            old.passes(0);
            equal(before + 1, street.asked, "it asks at once");
            old.passes(1_000);
            check(old.links.online(pub(who[1])) && joins.links.online(pub(who[0])), "a line on both sides, " + who[1] + " joined " + who[0]);
            equal(before + 2, street.asked, "and once more, as at a start");
            old.passes(3_000);
            equal(before + 2, street.asked, "keeping the line asks nothing more");
        }
    }
}
