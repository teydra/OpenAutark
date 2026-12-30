// Two devices find each other over relays that lose, double, delay, refuse and flood (29.12.2026): the phone's own classes against a PC
// written here from the design alone, and against another phone. Time runs twenty times faster, and a sleeping phone is a clock that
// jumps: nothing happens in it until something wakes it, as on a real one.
// Not here: the bytes (FindClassesTest, relay/FindVectorsTest), the data channel, or real relays (FindRound).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

public final class FindTest {
    private static final int SPEED = 20;
    private static int assertions;
    static String offer, answer, passedOffer, passedAnswer;

    /** Fast time that can jump, as a phone's does while it sleeps. A computer that is short of memory halts the whole test for a moment, which would be many seconds here: such a halt counts as `HALT` at most. */
    static final class Fast implements Due.Time {
        final int speed;
        private static final long HALT = 40_000_000;
        private long ran, seen = System.nanoTime();
        private volatile long slept;
        volatile long wrong;
        Fast(int speed) {
            this.speed = speed;
            Thread runs = new Thread(() -> { while (true) { elapsed(); try { Thread.sleep(5); } catch (InterruptedException over) { return; } } }, "fast-time");
            runs.setDaemon(true);
            runs.start();
        }
        @Override public long elapsed() {
            synchronized (this) {
                long now = System.nanoTime();
                ran += Math.min(HALT, now - seen);
                seen = now;
                return ran * speed / 1_000_000 + slept;
            }
        }
        @Override public long wall() { return 1_800_000_000_000L + elapsed() + wrong; }
        @Override public long real(long ms) { return Math.max(1, ms / speed); }
        void sleep(long ms) { slept += ms; }
    }

    /** A phone: the app's classes, and in place of the app a list of what they told it. */
    static final class Phone implements Finder.App, AutoCloseable {
        final byte[] seed = Crypto.random(32), pub = Crypto.ed25519Public(seed);
        final String key = Strict.b64url(pub);
        final Due due;
        final Clock clock;
        final Lines lines;
        final Finder finder;
        final Set<String> listed = ConcurrentHashMap.newKeySet();
        final List<String> links = new CopyOnWriteArrayList<>(), offers = new CopyOnWriteArrayList<>(), answers = new CopyOnWriteArrayList<>();
        final List<String> addresses = new CopyOnWriteArrayList<>(), heard = new CopyOnWriteArrayList<>(), old = new CopyOnWriteArrayList<>(), rows = new CopyOnWriteArrayList<>();
        final List<Map<String, Object>> words = new CopyOnWriteArrayList<>();
        volatile boolean admits = true;
        /** Its network lets nothing straight through; `company`: a PC of its company passes on. */
        volatile boolean blocked, company;
        /** Tries through a PC this side leaves without an answer. */
        volatile int lost;
        final List<Room> rooms = new CopyOnWriteArrayList<>();
        final List<String> through = new CopyOnWriteArrayList<>();
        volatile int asked;

        Phone(Due.Time time, List<String> hosts, java.util.function.Function<String, String> url, java.util.function.Function<String, Long> date) {
            due = new Due(time);
            clock = new Clock(due, hosts, date);
            lines = new Lines(due, clock, hosts, url);
            finder = new Finder(due, clock, lines, pub, theirs -> Roots.pair(seed, theirs), this);
        }

        Phone(SmallRelays relays, Due.Time time) { this(time, relays.hosts(), relays::url, host -> time.wall()); }

        void knows(Finder.Other... others) {
            for (Finder.Other other : others) listed.add(other.key);
            finder.others(Arrays.asList(others));
        }

        @Override public void offer(String key, Finder.Exchange exchange) {
            offers.add(key);
            exchange.with(offer).thenAccept(sdp -> { if (sdp.equals(answer)) { links.add(key); finder.linked(key, true); } });
        }
        @Override public void answer(String key, String sdp, Consumer<String> send) {
            answers.add(key);
            if (!sdp.equals(offer)) return;
            send.accept(answer);
            links.add(key);
            finder.linked(key, true);
        }
        @Override public void offer(String key, Pass pass, Finder.Exchange exchange) {
            if (!blocked) { offer(key, exchange); return; }
            offers.add(key);
            exchange.with(pass == null ? offer : passedOffer).thenAccept(sdp -> { if (pass != null && sdp.equals(passedAnswer)) runs(key, pass); });
        }
        @Override public void answer(String key, String sdp, Pass pass, Consumer<String> send) {
            if (!blocked) { answer(key, sdp, send); return; }
            answers.add(key);
            if (pass != null && lost > 0) { lost--; return; }
            send.accept(pass == null ? answer : passedAnswer);
            if (pass != null && sdp.equals(passedOffer)) runs(key, pass);
        }
        private void runs(String key, Pass pass) {
            through.add(pass.user);
            links.add(key);
            finder.linked(key, true);
        }
        @Override public void passage(Consumer<Finder.Passage> then) {
            asked++;
            Room room = company ? new Room(due.time) : null;
            if (room != null) rooms.add(room);
            then.accept(room);
        }
        @Override public void addresses(String key, List<String> at) { addresses.addAll(at); }
        @Override public void heard(String key) { heard.add(key); }
        @Override public void old(String key, boolean thisOne) { old.add(key + thisOne); }
        @Override public void word(String key, Map<String, Object> word, Runnable stored) { words.add(word); stored.run(); }
        @Override public boolean knows(String key) { return listed.contains(key); }
        @Override public void row(String key, List<Object> rows, Runnable stored) {
            this.rows.add(key);
            if (!admits) return;
            listed.add(key);
            finder.others(Collections.singletonList(Finder.Other.listed(key, true, false, null)));
            stored.run();
        }
        @Override public void close() { finder.close(); due.post(lines::close); }
    }

    /** A room at a company PC: two logins that meet, until it is given back. */
    static final class Room implements Finder.Passage {
        private static int made;
        final Pass mine, theirs;
        volatile boolean ended;
        Room(Due.Time time) {
            int number = ++made;
            mine = login(time, "a" + number);
            theirs = login(time, "b" + number);
        }
        static Map<String, Object> words(Due.Time time, String user) {
            return Strict.map("urls", new ArrayList<Object>(Arrays.asList("turn:198.51.100.7:47813?transport=udp", "turn:198.51.100.7:47813?transport=tcp")),
                "user", user, "word", "0123456789abcdefABCDEF_-", "until", time.wall() / 1000 + 600);
        }
        private static Pass login(Due.Time time, String user) {
            Pass pass = Pass.of(words(time, user));
            that(pass != null, "a login as the PC gives it");
            return pass;
        }
        @Override public Pass mine() { return mine; }
        @Override public Pass theirs() { return theirs; }
        @Override public void end() { ended = true; }
        boolean holds(Phone one, Phone two) {
            return one.through.contains(mine.user) && two.through.contains(theirs.user) || one.through.contains(theirs.user) && two.through.contains(mine.user);
        }
    }

    /** A PC as the design has it, by its own small code: answers a hello with a hello, takes the offer meant for it, answers. */
    static final class Pc implements Lines.Inbox, AutoCloseable {
        final byte[] seed, pub;
        final String key, run = Words.doc();
        java.util.function.Function<String, String> answers = sdp -> answer;
        final Due due;
        final Clock clock;
        final Lines lines;
        final byte[] phone;
        final Lines.Way way, door;
        final Set<String> seen = new HashSet<>();
        final List<String> got = new CopyOnWriteArrayList<>();
        final List<Map<String, Object>> all = new CopyOnWriteArrayList<>();
        volatile String address = "198.51.100.7:47812", n;
        volatile boolean deaf, onlyDoor, stands, plain;
        volatile long version = 1;
        /** The login its hellos bring, from when its own first try failed. */
        volatile Map<String, Object> brings;
        private long nAt;

        Pc(Due.Time time, List<String> hosts, java.util.function.Function<String, String> url, byte[] phone) { this(time, hosts, url, phone, Crypto.random(32)); }
        Pc(Due.Time time, List<String> hosts, java.util.function.Function<String, String> url, byte[] phone, byte[] seed) {
            this.seed = seed;
            pub = Crypto.ed25519Public(seed);
            key = Strict.b64url(pub);
            due = new Due(time);
            clock = new Clock(due, hosts, host -> time.wall());
            lines = new Lines(due, clock, hosts, url);
            this.phone = phone;
            way = new Lines.Way(Roots.pair(seed, phone), false);
            door = new Lines.Way(Roots.door(pub), true);
            due.post(() -> lines.stand(this));
        }
        Pc(SmallRelays relays, Due.Time time, byte[] phone) { this(time, relays.hosts(), relays::url, phone); }

        Finder.Other listed() { return Finder.Other.listed(key, false, true, null); }
        @Override public byte[] place() { return Roots.place(pub); }
        @Override public Collection<Lines.Way> ways() { return onlyDoor ? Arrays.asList(door) : Arrays.asList(way, door); }
        @Override public void stands(boolean stands) { this.stands = stands; }
        @Override public void heard(Lines.Way way, byte[] json) {
            Map<String, Object> message = Messages.read(json, null).message;
            if (message == null || message.get("f").equals(run) || !seen.add((String) message.get("m")) || deaf) return;
            String t = (String) message.get("t");
            got.add(t);
            all.add(message);
            if (plain) return; // it only listens
            if (t.equals("hello")) say(Strict.map("t", "hello", "n", number(), "relays", 1L, "a", Collections.singletonList(address), "pass", brings));
            if (t.equals("offer") && message.get("re").equals(n) && message.get("to").equals(run)) {
                say(Strict.map("t", "answer", "to", message.get("f"), "re", message.get("n"), "sdp", answers.apply((String) message.get("sdp"))));
                n = null; // the next try has its own
            }
            if (t.equals("say") && (Long) message.get("k") == (Long) message.get("of") - 1) say(Strict.map("t", "got", "doc", message.get("doc")));
        }
        /** The number of its hello stays the same for 40 seconds, as the PC has it: an offer to its first hello counts after its second. */
        synchronized String number() {
            long at = due.time.elapsed();
            if (n == null || at - nAt > 40_000) { n = Strict.hex(Crypto.random(16)); nAt = at; }
            return n;
        }
        void say(Map<String, Object> body) {
            Map<String, Object> message = Strict.map("v", version, "m", Words.doc(), "f", run);
            message.putAll(body);
            due.post(() -> lines.send(Roots.place(phone), way, topic -> message, 20_000, null));
        }
        /** Its knock: the same hello at 0, 4, 12 and 30 s, until an offer comes. */
        void knock() {
            due.post(() -> {
                for (long at : new long[] {0, 4_000, 12_000, 30_000}) due.after(at, () -> { if (count("offer") == 0) say(Strict.map("t", "hello", "n", number(), "relays", 1L)); });
            });
        }
        Map<String, Object> last(String t) { Map<String, Object> last = null; for (Map<String, Object> one : all) if (one.get("t").equals(t)) last = one; return last; }
        long count(String t) { return got.stream().filter(t::equals).count(); }
        @Override public void close() { due.post(lines::close); }
    }

    private interface Scene { void play() throws Exception; }

    public static void main(String[] args) throws Exception {
        sdp();
        Map<String, Scene> scenes = new LinkedHashMap<>();
        scenes.put("meets", FindTest::meets);
        scenes.put("bad relays", FindTest::badRelays);
        scenes.put("losses", FindTest::losses);
        scenes.put("two phones", FindTest::phones);
        scenes.put("through a PC", FindTest::throughPc);
        scenes.put("network", FindTest::network);
        scenes.put("sleep", FindTest::sleep);
        scenes.put("night", FindTest::night);
        scenes.put("flood", FindTest::flood);
        scenes.put("trickle", FindTest::trickle);
        scenes.put("first meeting", FindTest::firstMeeting);
        scenes.put("words", FindTest::words);
        scenes.put("heard late", FindTest::heardLate);
        scenes.put("removed", FindTest::removed);
        scenes.put("wake", FindTest::wake);
        scenes.put("clock", FindTest::clock);
        scenes.put("late time", FindTest::lateTime);
        scenes.put("dead lines", FindTest::deadLines); scenes.put("dead one by one", FindTest::deadOneByOne);
        scenes.put("drips", FindTest::drips);
        scenes.put("bad offer", FindTest::badOffer);
        scenes.put("login on the way", FindTest::loginOnTheWay);
        scenes.put("chatter", FindTest::chatter);
        scenes.put("versions", FindTest::versions);
        List<String> wrong = new ArrayList<>();
        StringBuilder counts = new StringBuilder();
        for (Map.Entry<String, Scene> scene : scenes.entrySet()) {
            if (args.length > 0 && !args[0].equals(scene.getKey())) continue; // one scene alone
            int had = assertions;
            try { scene.getValue().play(); } catch (AssertionError failed) { wrong.add(scene.getKey() + ": " + failed.getMessage()); }
            counts.append(scene.getKey()).append(' ').append(assertions - had).append(", ");
        }
        if (!wrong.isEmpty()) throw new AssertionError(String.join("; ", wrong));
        System.out.println("Finding each other over bad relays: " + counts + "in all " + assertions + " assertions");
        System.exit(0);
    }

    static void sdp() throws Exception {
        Path file = Paths.get(System.getProperty("autark.android", "."), "../desktop/test/link-vectors/find-v1.json");
        for (Object value : Strict.list(Strict.object(Files.readAllBytes(file)).get("sdp"))) {
            Map<String, Object> one = Strict.object(value);
            if (one.get("out") != null && (Long) one.get("try") == 2 && passedOffer == null) passedOffer = (String) one.get("out");
            if (one.get("out") == null || (Long) one.get("try") != 1) continue;
            if (one.get("op").equals("offer")) { if (offer == null) offer = (String) one.get("out"); } else if (answer == null) answer = (String) one.get("out");
        }
        that(offer != null && answer != null, "the vectors hold an offer and an answer");
        offer = SdpCheck.own(offer, true, 1); // in the order it goes out
        answer = SdpCheck.own(answer, false, 1);
        passedOffer = SdpCheck.own(passedOffer, true, 2);
        String relayed = Arrays.stream(passedOffer.split("\r\n")).filter(line -> line.contains(" typ relay")).findFirst().get(), straight = Arrays.stream(answer.split("\r\n")).filter(line -> line.contains(" typ ")).findFirst().get();
        passedAnswer = SdpCheck.own(answer.replace(straight, straight + "\r\n" + relayed), false, 2);
        that(passedAnswer.contains(" typ relay") && !String.valueOf(SdpCheck.own(passedAnswer, false, 1)).contains(" typ relay"), "a relayed address only in try 2");
    }

    private static void meets() throws Exception {
        Fast time = new Fast(SPEED / 4); // its limit is short, and a busy computer needs its time for the seals
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
            phone.knows(pc.listed());
            within(time, 12_000, () -> phone.links.contains(pc.key), "phone and PC meet");
            that(phone.offers.size() == 1 && phone.addresses.contains(pc.address), "one offer, and the PC's address of now");
            within(time, 90_000, () -> { int lines = 0; for (SmallRelays.Relay relay : relays.all.values()) for (SmallRelays.Line line : relay.lines) if (!line.topics.isEmpty()) lines++; return lines == 6; }, "each stands at three relays");
            long hellos = pc.count("hello");
            pass(time, 200_000);
            that(pc.count("hello") == hellos, "no knock while the link stands");
            phone.finder.linked(pc.key, false);
            within(time, 12_000, () -> phone.links.size() == 2, "the link dropped and is back");
            limits(relays);
        }
    }

    private static void badRelays() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(14, time)) {
            int i = 0;
            for (SmallRelays.Relay relay : relays.all.values()) {
                if (i % 7 == 0) relay.refuses = true;
                if (i % 7 == 1) relay.closesSubs = true;
                if (i % 7 == 2) relay.no = "blocked: not on the list";
                if (i % 7 == 3) relay.mute = true;
                i++;
            }
            for (int round = 0; round < 4; round++) {
                try (Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
                    phone.finder.looking(true);
                    phone.knows(pc.listed());
                    within(time, 45_000, () -> phone.links.contains(pc.key), "they meet although four of seven relays are bad, round " + round);
                }
            }
        }
    }

    private static void losses() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time)) {
            for (SmallRelays.Relay relay : relays.all.values()) { relay.loses = 0.5; relay.doubles = 0.5; relay.latest = 3_000; }
            // Chance decides how many tries it takes: of 60 meetings 57 took under 40 seconds, the last ones 93, 155 and 278.
            int offers = 0, soon = 0;
            for (int round = 0; round < 5; round++) {
                try (Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
                    phone.finder.looking(true);
                    phone.knows(pc.listed());
                    long began = time.elapsed();
                    within(time, 1_200_000, () -> phone.links.contains(pc.key), "they meet although half is lost and the rest late or double, round " + round);
                    if (time.elapsed() - began < 50_000) soon++;
                    offers += phone.offers.size();
                }
            }
            that(soon >= 2, "most meet soon: " + soon + " of 5");
            that(offers <= 20, "no storm of offers: " + offers);
        }
    }

    private static void phones() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time)) {
            for (int round = 0; round < 4; round++) {
                try (Phone one = new Phone(relays, time); Phone two = new Phone(relays, time)) {
                    one.knows(Finder.Other.listed(two.key, true, true, null));
                    if (round > 1) pass(time, 3_000);
                    two.knows(Finder.Other.listed(one.key, true, true, null));
                    within(time, 45_000, () -> one.links.contains(two.key) && two.links.contains(one.key), "two phones meet, round " + round);
                    that(one.offers.isEmpty() != two.offers.isEmpty() && one.answers.isEmpty() == two.answers.isEmpty() == false, "one of them offers");
                }
            }
            // My ID: nobody is told the kind of the other. The smaller number offers, on a PC too; one that only ever answers is reached as well.
            for (int round = 0; round < 6; round++) {
                try (Phone one = new Phone(relays, time); Phone two = new Phone(relays, time)) {
                    one.knows(Finder.Other.listed(two.key, null, true, null));
                    two.knows(Finder.Other.listed(one.key, null, true, null));
                    within(time, 45_000, () -> one.links.contains(two.key) && two.links.contains(one.key), "two of unknown kind meet, round " + round);
                    Phone smaller = one.finder.run.compareTo(two.finder.run) < 0 ? one : two;
                    that(!smaller.offers.isEmpty() && (smaller == one ? two : one).offers.isEmpty(), "the smaller number offers");
                }
                try (Phone one = new Phone(relays, time); Pc pc = new Pc(relays, time, one.pub)) {
                    one.finder.looking(true);
                    one.knows(Finder.Other.listed(pc.key, null, true, null));
                    within(time, 90_000, () -> one.links.contains(pc.key), "one that only answers is reached, round " + round);
                }
            }
        }
    }

    /** Two networks that block each other: the second try goes through a company PC, and only that one gets through here. */
    private static void throughPc() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time)) {
            for (int round = 0; round < 6; round++) {
                try (Phone one = new Phone(relays, time); Phone two = new Phone(relays, time)) {
                    Phone smaller = one.finder.run.compareTo(two.finder.run) < 0 ? one : two, larger = smaller == one ? two : one;
                    one.blocked = two.blocked = true;
                    smaller.company = round % 3 != 1;
                    larger.company = round % 3 != 0;
                    one.knows(Finder.Other.listed(two.key, true, true, null));
                    two.knows(Finder.Other.listed(one.key, true, true, null));
                    String who = round % 3 == 0 ? "the one that offers has a PC" : round % 3 == 1 ? "the one that answers has a PC" : "both have a PC";
                    within(time, 60_000, () -> one.links.contains(two.key) && two.links.contains(one.key), "they meet through a PC, " + who);
                    List<Room> rooms = new ArrayList<>(one.rooms);
                    rooms.addAll(two.rooms);
                    within(time, 5_000, () -> rooms.stream().filter(room -> !room.ended).count() == 1, "one room is kept, " + who);
                    Room room = rooms.stream().filter(kept -> !kept.ended).findFirst().get();
                    that(room.holds(one, two), "both came in with the two logins of the room that is kept, " + who);
                    pass(time, 60_000);
                    that(!room.ended, "the room stands as long as the link, " + who);
                    one.company = two.company = false;
                    one.finder.linked(two.key, false);
                    two.finder.linked(one.key, false);
                    within(time, 5_000, () -> room.ended, "the room is given back with the link, " + who);
                }
            }
            try (Phone one = new Phone(relays, time); Phone two = new Phone(relays, time)) {
                one.blocked = two.blocked = true;
                one.finder.looking(true);
                two.finder.looking(true);
                one.knows(Finder.Other.listed(two.key, true, true, null));
                two.knows(Finder.Other.listed(one.key, true, true, null));
                pass(time, 150_000);
                that(one.links.isEmpty() && two.links.isEmpty(), "without a PC they do not meet");
                that(one.asked >= 1 && one.asked <= 3 && two.asked <= 3, "a phone asks its company once a minute at most: " + one.asked + " and " + two.asked);
            }
            // The first try through the PC comes to nothing: the next knock brings the same login again.
            for (boolean offers : new boolean[] {true, false}) {
                try (Phone one = new Phone(relays, time); Phone two = new Phone(relays, time)) {
                    Phone smaller = one.finder.run.compareTo(two.finder.run) < 0 ? one : two, larger = smaller == one ? two : one;
                    one.blocked = two.blocked = true;
                    (offers ? smaller : larger).company = true;
                    larger.lost = 1;
                    one.knows(Finder.Other.listed(two.key, true, true, null));
                    two.knows(Finder.Other.listed(one.key, true, true, null));
                    String who = offers ? "the one that offers has a PC" : "the one that answers has a PC";
                    within(time, 90_000, () -> one.links.contains(two.key) && two.links.contains(one.key), "a lost try through a PC is followed by another, " + who);
                    that(one.rooms.size() + two.rooms.size() == 1, "in the same room, " + who);
                }
            }
            // A PC asks its own company and brings the login in its hello, also while the phone still tries the straight way.
            for (int round = 0; round < 2; round++) {
                try (Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
                    phone.blocked = phone.company = true;
                    pc.answers = sdp -> sdp.equals(passedOffer) ? passedAnswer : answer;
                    phone.knows(pc.listed());
                    within(time, 20_000, () -> phone.offers.size() == 1 && pc.count("offer") == 1, "the straight way is tried first");
                    if (round == 1) pass(time, 12_000);
                    that(phone.links.isEmpty(), "and does not get through");
                    pc.brings = Room.words(time, "pc" + round);
                    pc.say(Strict.map("t", "hello", "n", pc.number(), "relays", 1L, "pass", pc.brings));
                    within(time, 60_000, () -> phone.links.contains(pc.key), "phone and PC meet through the PC that passes on, round " + round);
                    that(phone.through.contains("pc" + round) && phone.asked == 0, "with the login the PC brought; the phone asks nobody");
                }
            }
        }
    }

    /** From Wi-Fi to mobile data: the old sockets look open, and nothing comes through them. */
    private static void network() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
            phone.knows(pc.listed());
            within(time, 12_000, () -> phone.links.size() == 1, "a link before the network changes");
            pass(time, 12_000);
            Set<SmallRelays.Line> before = new HashSet<>();
            for (SmallRelays.Relay relay : relays.first(Roots.place(phone.pub), 12)) for (SmallRelays.Line line : relay.lines) before.add(line);
            for (SmallRelays.Line line : before) line.dead = true;
            phone.due.post(phone.lines::moved);
            phone.finder.linked(pc.key, false);
            phone.finder.moved();
            pc.due.post(pc.lines::moved);
            within(time, 25_000, () -> phone.links.size() == 2, "a new link over the new network");
        }
    }

    /** Asleep for 30 minutes: lines gone without a word, the PC behind a new address, and one alarm. */
    private static void sleep() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            Fast awake = time;
            Pc pc = new Pc(relays, awake, phone.pub);
            phone.knows(pc.listed());
            within(time, 12_000, () -> phone.links.size() == 1, "a link before the sleep");
            pc.address = "203.0.113.9:47812";
            for (SmallRelays.Relay relay : relays.all.values()) relay.silence();
            time.sleep(31 * 60_000);
            pc.due.post(pc.lines::moved);
            pass(time, 5_000);
            phone.finder.linked(pc.key, false); // the app's own check of its link, when the alarm wakes it
            phone.due.post(phone.lines::check);
            within(time, 60_000, () -> phone.links.size() == 2, "after 31 minutes of sleep the link is back");
            that(phone.addresses.contains("203.0.113.9:47812"), "and the PC's new address came with it");
            pc.close();
        }
    }

    /** Eight hours in the pocket and the PC switched off: one alarm each half hour, and next to nothing sent. */
    private static void night() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            byte[] seed = Crypto.random(32);
            phone.knows(Finder.Other.listed(Strict.b64url(Crypto.ed25519Public(seed)), false, true, null));
            within(time, 90_000, () -> knocks(relays) >= 4, "four knocks");
            int before = knocks(relays);
            for (int half = 0; half < 16; half++) {
                time.sleep(30 * 60_000);
                phone.due.post(phone.lines::check);
                pass(time, 12_000);
            }
            int night = knocks(relays) - before;
            // On a busy computer a knock is now and then followed by one more: 15 to 18 were seen. Two each time would be about 32.
            that(night >= 12 && night <= 24, "about one knock each half hour: " + night);
            Pc pc = new Pc(time, relays.hosts(), relays::url, phone.pub, seed); // switched on in the morning
            within(time, 30_000, () -> pc.stands, "the PC listens");
            pc.knock();
            within(time, 60_000, () -> phone.links.contains(pc.key), "and in the morning it still hears a knock under the topics of now");
            pc.close();
        }
    }

    private static void flood() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
            phone.knows();
            List<SmallRelays.Relay> three = relays.first(Roots.place(phone.pub), 3);
            within(time, 60_000, () -> three.stream().allMatch(relay -> relay.asked() >= 3), "the phone stands at the first three");
            Lines.Way door = new Lines.Way(Roots.door(phone.pub), true);
            for (int minute = 0; minute < 3; minute++) {
                for (SmallRelays.Relay relay : three) for (int i = 0; i < 100; i++) relays.pass(relay, junk(door, time, true));
                pass(time, 61_000);
            }
            that(phone.rows.isEmpty(), "who only fills the door gets nowhere");
            Set<String> doors = new HashSet<>();
            long hour = Roots.hour(time.wall() / 1000);
            for (long at = hour - 1; at <= hour + 1; at++) doors.add(Roots.topic(door.topic, at));
            for (SmallRelays.Relay relay : three) for (SmallRelays.Line line : relay.lines) that(Collections.disjoint(line.topics, doors) || line.topics.size() > 3, "a flooded door is no longer asked for");
            phone.knows(pc.listed());
            within(time, 12_000, () -> phone.links.contains(pc.key), "its PC finds it at the same relays");
            // Now the topic of the pair itself, seen by somebody at a relay, on the first of them only.
            phone.finder.linked(pc.key, false);
            for (int minute = 0; minute < 4; minute++) {
                for (int i = 0; i < 100; i++) relays.pass(three.get(0), junk(pc.way, time, false));
                pass(time, 61_000);
            }
            that(three.get(0).lines.stream().noneMatch(line -> !Collections.disjoint(line.topics, doors)), "after three such minutes the phone stands elsewhere");
            int links = phone.links.size();
            phone.finder.linked(pc.key, false);
            within(time, 25_000, () -> phone.links.size() > links, "and is still found");
        }
    }

    /** An event for this way: `door`: a well-formed knock of a made-up device, else bytes nobody can open. */
    private static Map<String, Object> junk(Lines.Way way, Due.Time time, boolean door) {
        long now = time.wall() / 1000;
        byte[] json = door ? Messages.write(Strict.map("v", 1L, "t", "meet", "m", Words.doc(), "f", Words.doc(), "ts", now, "key", Strict.b64url(Crypto.ed25519Public(Crypto.random(32))))) : new byte[100];
        String content = Roots.seal(door ? way.seal : Crypto.random(32), json, Crypto.random(12));
        return Strict.map("id", Strict.hex(Crypto.random(32)), "kind", 21059L, "tags", Arrays.asList(Arrays.asList("p", Roots.topic(way.topic, Roots.hour(now)))), "content", content);
    }

    /** Big events at the door, fewer than a flood has: the hour's share ends them, and the pair is still found. */
    private static void trickle() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
            phone.knows();
            List<SmallRelays.Relay> three = relays.first(Roots.place(phone.pub), 3);
            Lines.Way door = new Lines.Way(Roots.door(phone.pub), true);
            long hour = Roots.hour(time.wall() / 1000);
            Set<String> doors = new HashSet<>();
            for (long at = hour - 1; at <= hour + 1; at++) doors.add(Roots.topic(door.topic, at));
            within(time, 60_000, () -> three.stream().allMatch(relay -> relay.lines.stream().anyMatch(line -> !Collections.disjoint(line.topics, doors))), "its door is asked for");
            Map<String, Object> big = Strict.map("id", Strict.hex(Crypto.random(32)), "kind", 21059L, "tags", Arrays.asList(Arrays.asList("p", Roots.topic(door.topic, hour))), "content", String.join("", Collections.nCopies(50_000, "A")));
            for (SmallRelays.Relay relay : three) for (int i = 0; i < 30; i++) relays.pass(relay, big);
            within(time, 20_000, () -> three.stream().allMatch(relay -> relay.lines.stream().allMatch(line -> Collections.disjoint(line.topics, doors))), "more than an hour's share, and the door is no longer asked for");
            phone.knows(pc.listed());
            within(time, 12_000, () -> phone.links.contains(pc.key), "its PC finds it all the same");
        }
    }

    private static void firstMeeting() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone fresh = new Phone(relays, time); Phone old = new Phone(relays, time)) {
            old.knows();
            fresh.finder.looking(true);
            List<Map<String, Object>> row = Collections.singletonList(Strict.map("device", Strict.map("key", fresh.key)));
            fresh.knows(Finder.Other.listed(old.key, true, false, row));
            within(time, 60_000, () -> fresh.links.contains(old.key) && old.links.contains(fresh.key), "a device the other never heard of shows its rows and is linked");
            that(old.rows.equals(Collections.singletonList(fresh.key)), "the rows were judged once");
            try (Phone stranger = new Phone(relays, time)) {
                old.admits = false;
                stranger.knows(Finder.Other.listed(old.key, true, false, row));
                within(time, 20_000, () -> old.rows.contains(stranger.key), "a stranger's rows are judged too");
                pass(time, 20_000);
                that(!old.links.contains(stranger.key) && stranger.links.isEmpty() && stranger.heard.isEmpty(), "and without their yes it hears nothing at all");
            }
        }
    }

    private static void words() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time)) {
            for (SmallRelays.Relay relay : relays.all.values()) { relay.loses = 0.4; relay.doubles = 0.3; }
            try (Phone one = new Phone(relays, time); Phone two = new Phone(relays, time)) {
                one.knows(Finder.Other.listed(two.key, true, true, null));
                two.knows(Finder.Other.listed(one.key, true, true, null));
                char[] much = new char[9_500];
                Arrays.fill(much, 'x');
                boolean[] got = new boolean[1];
                one.finder.say(two.key, Words.doc(), Strict.map("w", "text", "msg", Strict.map("text", new String(much))), () -> got[0] = true);
                within(time, 120_000, () -> got[0], "a message in three pieces arrives");
                pass(time, 40_000);
                that(two.words.size() == 1 && ((String) Strict.object(two.words.get(0).get("msg")).get("text")).length() == 9_500, "once, and whole");
                limits(relays);
            }
        }
    }

    /** An app that opens just after the last try hears the word soon, and not only when it says something again. */
    private static void heardLate() throws Exception {
        Due due = new Due(new Fast(100));
        List<Long> sent = new CopyOnWriteArrayList<>();
        Words words = new Words(due, body -> sent.add(due.time.elapsed()), (word, stored) -> {});
        try {
            due.post(() -> words.say("00", Strict.map("w", "text", "msg", Strict.map("text", "hi")), null));
            within(due.time, 40_000, () -> sent.size() == 4, "four tries: " + sent);
            pass(due.time, 60_000);
            that(sent.size() == 4, "then it waits: " + sent);
            due.post(words::heard);
            within(due.time, 40_000, () -> sent.size() == 8, "heard: four more " + sent);
            due.post(words::heard);
            due.post(words::heard);
            within(due.time, 40_000, () -> sent.size() > 8, "heard right after the last one: again all the same " + sent);
            that(sent.get(8) - sent.get(7) >= 29_000, "but not at once: " + sent);
            due.post(() -> { words.heard(); words.got("00"); });
            pass(due.time, 60_000);
            that(sent.size() <= 9 + 1, "and never after it has arrived: " + sent);
            sent.clear();
            due.post(() -> words.say("01", Strict.map("w", "text", "msg", Strict.map("text", "one")), null));
            pass(due.time, 20_000);
            due.post(() -> words.say("02", Strict.map("w", "text", "msg", Strict.map("text", "two")), null));
            within(due.time, 40_000, () -> sent.size() == 8, "two words of different age: " + sent);
            due.post(words::heard);
            within(due.time, 90_000, () -> sent.size() == 16, "both once more: " + sent);
            pass(due.time, 300_000);
            that(sent.size() == 16, "and they do not wake each other while nobody is heard: " + sent);
        } finally { due.stop(); }
    }

    private static void removed() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone here = new Phone(relays, time); Phone gone = new Phone(relays, time)) {
            here.knows(Finder.Other.removed(gone.key, Strict.map("w", "gone", "entry", Strict.map("t", "remove"))));
            gone.knows(Finder.Other.listed(here.key, true, true, null));
            within(time, 30_000, () -> !gone.words.isEmpty(), "a device that was taken out hears it");
            that("gone".equals(gone.words.get(0).get("w")) && here.offers.isEmpty() && here.answers.isEmpty() && gone.offers.isEmpty() && here.heard.isEmpty(), "and nothing else");
        }
    }

    private static void wake() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time); Pc small = new Pc(relays, time, phone.pub)) {
            phone.knows();
            pass(time, 4_000);
            List<String> topics = new CopyOnWriteArrayList<>(), said = new CopyOnWriteArrayList<>();
            phone.finder.wake(small.pub, topic -> { topics.add(topic); return Strict.map("op", "wake", "box", topic); }, answer -> said.add(String.valueOf(answer)));
            within(time, 15_000, () -> said.equals(Collections.singletonList("got")), "the small process has the request to start");
            that(topics.contains(Roots.topic(small.way.topic, Roots.hour(time.wall() / 1000))), "signed for the topic it came under");
            phone.finder.wake(Crypto.ed25519Public(Crypto.random(32)), topic -> Strict.map("op", "wake"), answer -> said.add(String.valueOf(answer)));
            within(time, 60_000, () -> said.size() == 2, "nobody there");
            that(said.get(1).equals("null"), "is said as nothing");
        }
    }

    private static void clock() throws Exception {
        Fast time = new Fast(SPEED), wrong = new Fast(SPEED);
        wrong.wrong = 3 * 3_600_000L + 400_000;
        try (SmallRelays relays = new SmallRelays(12, time);
             Phone phone = new Phone(wrong, relays.hosts(), relays::url, host -> time.elapsed() < 20_000 || host.equals("relay1.example") ? null : time.wall()); Pc pc = new Pc(relays, time, phone.pub)) {
            phone.finder.looking(true);
            phone.knows(pc.listed());
            within(time, 150_000, () -> phone.links.contains(pc.key), "a phone three hours ahead finds its PC, also when the first look brought no time");
            that(Math.abs(phone.clock.seconds() - time.wall() / 1000) < 30, "by the relays' time");
            wrong.wrong = 0; // set right by the network
            that(Math.abs(phone.clock.seconds() - time.wall() / 1000) < 30, "and is not off when its own clock is set right");
        }
    }

    /** Nobody looks, so after its first knocks the phone rests for half an hour: a time that becomes right only then starts them again. */
    private static void lateTime() throws Exception {
        for (boolean byRelays : new boolean[] {true, false}) {
            Fast time = new Fast(SPEED), wrong = new Fast(SPEED);
            wrong.wrong = 3 * 3_600_000L;
            try (SmallRelays relays = new SmallRelays(12, time)) {
                for (SmallRelays.Relay relay : relays.all.values()) relay.no = "invalid: created_at is too far off";
                try (Phone phone = new Phone(wrong, relays.hosts(), relays::url, host -> byRelays && time.elapsed() > 45_000 ? time.wall() : null); Pc pc = new Pc(relays, time, phone.pub)) {
                    phone.knows(pc.listed());
                    pass(time, 45_000);
                    for (SmallRelays.Relay relay : relays.all.values()) relay.no = null;
                    that(phone.links.isEmpty(), "with a wrong time nobody hears it");
                    if (!byRelays) wrong.wrong = 0;
                    within(time, 120_000, () -> phone.links.contains(pc.key), "with the right time it is heard at once" + (byRelays ? ", by the relays" : ", set by the network"));
                }
            }
        }
    }

    /** The lines died in sleep, and the resting knock leaves before the phone knows: its answer goes nowhere, so one more follows. */
    private static void deadLines() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            byte[] seed = Crypto.random(32);
            phone.knows(Finder.Other.listed(Strict.b64url(Crypto.ed25519Public(seed)), false, true, null));
            within(time, 90_000, () -> knocks(relays) >= 4, "four knocks");
            for (SmallRelays.Relay relay : relays.first(Roots.place(phone.pub), 3)) relay.silence();
            Pc pc = new Pc(time, relays.hosts(), relays::url, phone.pub, seed);
            within(time, 30_000, () -> pc.stands, "the PC listens");
            time.sleep(30 * 60_000);
            phone.due.post(phone.lines::check);
            within(time, 60_000, () -> phone.links.contains(pc.key), "a phone whose lines died in its sleep is found when it wakes");
            pc.close();
        }
    }

    /** The same, but one of the lines is known to be over and replaced before the others: there is always one that seems to stand. The second time the PC does
        not know the relay of that one, so its answer to a knock in between goes past the only line the phone has. */
    private static void deadOneByOne() throws Exception {
        deadOneByOne(true);
        deadOneByOne(false);
    }

    private static void deadOneByOne(boolean shared) throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            byte[] seed = Crypto.random(32);
            phone.knows(Finder.Other.listed(Strict.b64url(Crypto.ed25519Public(seed)), false, true, null));
            within(time, 90_000, () -> knocks(relays) >= 4, "four knocks");
            List<SmallRelays.Relay> own = relays.first(Roots.place(phone.pub), 3);
            for (SmallRelays.Relay relay : own) relay.silence();
            List<String> hosts = relays.hosts();
            if (!shared) hosts.remove(own.get(0).host);
            Pc pc = new Pc(time, hosts, relays::url, phone.pub, seed);
            within(time, 30_000, () -> pc.stands, "the PC listens");
            time.sleep(30 * 60_000);
            within(time, 60_000, () -> pc.count("hello") > 0, "it hears the resting knock");
            own.get(0).cut();
            phone.due.post(phone.lines::check);
            // The knock ten seconds after the last one may come before the dead lines are found out; the next is due a minute later.
            within(time, 150_000, () -> phone.links.contains(pc.key), "lines that are found dead one after the other bring one more knock too");
            pc.close();
        }
    }

    private static void drips() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            for (SmallRelays.Relay relay : relays.first(Roots.place(phone.pub), 3)) relay.drips = true;
            phone.knows();
            within(time, 40_000, () -> phone.finder.standing(), "relays that answer without end do not hold the phone");
        }
    }

    /** An offer with a connection that is refused, from a phone whose hello got lost: the next good one still counts. */
    private static void badOffer() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            Pc other = new Pc(relays, time, phone.pub);
            phone.finder.looking(true);
            other.deaf = true;
            Finder.Other listed = Finder.Other.listed(other.key, true, false, null);
            phone.knows(listed);
            String f = Words.doc(); // the smaller number offers
            while (f.compareTo(phone.finder.run) > 0) f = Words.doc();
            String from = f;
            pass(time, 3_000);
            other.deaf = false;
            other.plain = true;
            within(time, 90_000, () -> other.count("hello") > 0, "it knocks");
            other.say(Strict.map("t", "offer", "f", from, "to", phone.finder.run, "re", other.last("hello").get("n"), "n", Strict.hex(Crypto.random(16)), "sdp", "v=0"));
            pass(time, 15_000);
            long hellos = other.count("hello");
            within(time, 150_000, () -> other.count("hello") > hellos, "and knocks on after an offer that was no good");
            other.close();
        }
    }

    /** The one that offers gets a PC in the middle of a try: its hello with the login crosses the offer to the number it knew before. */
    private static void loginOnTheWay() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
            Pc other = new Pc(relays, time, phone.pub);
            other.plain = phone.blocked = true;
            within(time, 30_000, () -> other.stands, "it listens");
            phone.knows(Finder.Other.listed(other.key, true, true, null));
            String f = Words.doc(); // the smaller number offers
            while (f.compareTo(phone.finder.run) > 0) f = Words.doc();
            within(time, 30_000, () -> other.count("hello") > 0, "it knocks");
            Object n = other.last("hello").get("n"), login = Room.words(time, "late");
            other.say(Strict.map("t", "hello", "f", f, "n", Strict.hex(Crypto.random(16)), "relays", 1L));
            pass(time, 2_000);
            long hellos = other.count("hello");
            other.say(Strict.map("t", "hello", "f", f, "n", Strict.hex(Crypto.random(16)), "relays", 1L, "pass", login));
            within(time, 8_000, () -> other.count("hello") > hellos, "it says hello once more");
            other.say(Strict.map("t", "offer", "f", f, "to", phone.finder.run, "re", n, "n", Strict.hex(Crypto.random(16)), "sdp", offer));
            other.say(Strict.map("t", "offer", "f", f, "to", phone.finder.run, "re", n, "n", Strict.hex(Crypto.random(16)), "sdp", passedOffer, "pass", login));
            within(time, 8_000, () -> phone.through.contains("late"), "the offer to the number it had before the login counts");
            that(phone.answers.size() == 1, "and the one without the login gets no answer");
            other.close();
        }
    }

    /** A relay that keeps talking: answers to nothing, ends of nothing. */
    private static void chatter() throws Exception {
        Fast time = new Fast(SPEED);
        for (String text : new String[] {"[\"OK\",\"" + String.join("", java.util.Collections.nCopies(64, "0")) + "\",true,\"\"]", "[\"EOSE\",\"f\"]", "[\"AUTH\",\"x\"]"}) {
            try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time)) {
                phone.knows();
                within(time, 30_000, () -> phone.finder.standing(), "it stands");
                SmallRelays.Relay loud = relays.first(Roots.place(phone.pub), 1).get(0);
                within(time, 30_000, () -> loud.lines.size() == 1, "at the first relay too");
                SmallRelays.Line line = loud.lines.get(0);
                StringBuilder filled = new StringBuilder(text);
                while (filled.length() < 8_000) filled.append(' ');
                for (int i = 0; i < 100 && !line.socket.isClosed(); i++) line.send(filled.toString());
                within(time, 30_000, () -> !loud.lines.contains(line), "a relay that talks without end is left: " + text.substring(0, 8));
            }
        }
    }

    private static void versions() throws Exception {
        Fast time = new Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(12, time); Phone phone = new Phone(relays, time); Pc pc = new Pc(relays, time, phone.pub)) {
            pc.deaf = true;
            phone.knows(pc.listed());
            within(time, 60_000, () -> phone.finder.standing() && pc.stands, "both listen"); // a busy computer takes longer than a fixed pause
            Map<String, Object> later = new LinkedHashMap<>(Strict.map("v", 2L, "t", "hello", "m", Words.doc(), "f", Words.doc(), "ts", time.wall() / 1000));
            Map<String, Object> event = Strict.map("id", Strict.hex(Crypto.random(32)), "kind", 21059L, "tags", Arrays.asList(Arrays.asList("p", Roots.topic(pc.way.topic, Roots.hour(time.wall() / 1000)))),
                "content", Roots.seal(pc.way.seal, Strict.write(later).getBytes(StandardCharsets.UTF_8), Crypto.random(12)));
            pc.deaf = false;
            pc.got.clear();
            // Said again until it is heard: a line may count as standing a moment before its relay has read what it asks for.
            for (int i = 0; i < 12 && !pc.got.contains("old"); i++) {
                for (SmallRelays.Relay relay : relays.first(Roots.place(phone.pub), 3)) relays.pass(relay, event);
                long end = time.elapsed() + 5_000;
                while (!pc.got.contains("old") && time.elapsed() < end) Thread.sleep(5);
            }
            within(time, 60_000, () -> pc.got.contains("old"), "a newer version is answered with `old`");
            pc.say(Strict.map("t", "old"));
            within(time, 60_000, () -> phone.old.contains(pc.key + false), "an older app is named as the one to update");
        }
    }

    // ------------------------------------------------------------------ help

    /** A knock goes to five relays, and to further ones in place of those that are slow to take it, but only once to each. */
    private static int knocks(SmallRelays relays) {
        int most = 0;
        for (SmallRelays.Relay relay : relays.all.values()) most = Math.max(most, relay.events.size());
        return most;
    }

    /** At most 60 a minute from each of the two devices. */
    private static void limits(SmallRelays relays) {
        for (SmallRelays.Relay relay : relays.all.values()) {
            List<Long> at = new ArrayList<>(relay.events);
            for (int i = 0; i + 120 < at.size(); i++) that(at.get(i + 120) - at.get(i) >= 55_000, "at most 60 a minute from each");
            for (int i = 0; i + 8 < at.size(); i++) that(at.get(i + 8) - at.get(i) >= 2_000, "at most one a second from each");
        }
    }

    static void pass(Due.Time time, long ms) throws InterruptedException {
        long end = time.elapsed() + ms;
        while (time.elapsed() < end) Thread.sleep(Math.max(1, time.real(end - time.elapsed())));
    }

    static void within(Due.Time time, long ms, BooleanSupplier until, String what) throws InterruptedException {
        long end = time.elapsed() + ms;
        while (!until.getAsBoolean() && time.elapsed() < end) Thread.sleep(5);
        that(until.getAsBoolean(), what);
    }

    static void that(boolean holds, String what) {
        assertions++;
        if (!holds) throw new AssertionError(what);
    }
}
