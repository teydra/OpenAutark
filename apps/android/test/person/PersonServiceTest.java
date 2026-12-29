// My ID in the running app: when a phone speaks, what the person presses, and what must never happen – locked out because a key or a disk does not
// answer, the app was killed or a clock is wrong; a removed device that still lets somebody in. The lines, the own network and the connection to
// the meeting server have tests of their own; here they run together, between phones on one thread and one clock.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

public class PersonServiceTest {
    static final long MINUTE = 60_000, HOUR = 60 * MINUTE, YEAR = 365 * Phone.DAY;

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("a phone nobody pressed anything on says nothing and keeps nothing", PersonServiceTest::silent);
        tests.put("the first device: a key, a list, and a number once the server said yes", PersonServiceTest::first);
        tests.put("two devices find each other, and one takes the other out", PersonServiceTest::removes);
        tests.put("a laptop tells the tablet before the office that removed it: both hear back", () -> twoNotices(false));
        tests.put("a late second notice does not buy another ten seconds", () -> twoNotices(true));
        tests.put("a removed device begins a My ID of its own while its last word is on the way", PersonServiceTest::outBegins);
        tests.put("a removed device that is stopped ends its last line and gives its key back", PersonServiceTest::outStops);
        tests.put("a removed device lets nobody in while its last word is on the way, and is silent after ten seconds", PersonServiceTest::outAlone);
        tests.put("the key store fails at the start and works a minute later: the same key, still in", PersonServiceTest::sealed);
        tests.put("the key was made on another phone: asked once, never written, and the person begins anew", PersonServiceTest::copied);
        tests.put("the key store fails while the person presses: nothing is lost, and it goes on", PersonServiceTest::sealedPress);
        tests.put("killed at every step of the first start", PersonServiceTest::killedFirst);
        tests.put("killed at every step of taking a device out", PersonServiceTest::killedRemove);
        tests.put("killed at every step of a new My ID in the place of the present one", PersonServiceTest::killedInstead);
        tests.put("the clock stands a year wrong, before and after", PersonServiceTest::clock);
        tests.put("a clock that is set back does not hold a leaving", PersonServiceTest::clockWhileLeaving);
        tests.put("the server is away, silent, busy or blocked for an hour: the devices stay together, and the number comes", PersonServiceTest::hour);
        tests.put("a new My ID in the place of the present one: the others hear that this phone left", PersonServiceTest::instead);
        tests.put("the number is somebody else's: this phone begins anew and is found under the new one", PersonServiceTest::other);
        tests.put("the disk is silent for an hour, then full: nobody is dropped", PersonServiceTest::disk);
        tests.put("one change at a time, and a stop answers all of them", PersonServiceTest::turns);
        tests.put("a phone that left and was killed tells the others at the next start", PersonServiceTest::untold);
        tests.put("a device that is heard at a new place gets a line at once, not after the rest", PersonServiceTest::place);
        Map<String, PersonLineTest.Case> cases = new LinkedHashMap<>();
        for (Map.Entry<String, Runnable> one : tests.entrySet()) cases.put(one.getKey(), any -> one.getValue().run());
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("service", own, one -> cases.get(PersonLineTest.text(one, "name")).run(one));
        PersonLineTest.ended("person service");
    }

    // ------------------------------------------------------------------ the world they run in

    enum Says { YES, AWAY, NOTHING, BUSY, BLOCKED, TAKEN, OTHERS }

    /** One thread, one clock and one own network. */
    static final class World {
        final Time time = new Time(1_800_000_000_000L);
        final Map<String, Home> homes = new TreeMap<>();
        final List<Wire> wires = new ArrayList<>();
        /** Devices the test plays, for a phone that joins them. */
        final PlayedPlaces places = new PlayedPlaces();
        /** The meeting server between the phones that run here, in a world without played devices. */
        final PlayedMeeting meeting = new PlayedMeeting(time);
        /** The new way between them; null: this world has none. */
        PlayedAir air;
        /** Who has a version that knows the server's way alone, by name. */
        final java.util.Set<String> older = new TreeSet<>();
        void later(long ms) { time.until(time.at + ms); }

        Home home(String name, Phone phone) {
            Home home = new Home(this, name, phone);
            homes.put(home.address, home);
            return home;
        }
        /** The app of this phone starts anew at the same place, while the others go on. */
        Home again(Home was) {
            Home home = new Home(this, was.name, restarted(was), was.address);
            homes.put(home.address, home);
            return home;
        }
        /** The end of `at` of the line that stands between the two. */
        Time.End end(Home at, Home to) {
            for (int i = wires.size() - 1; i >= 0; i--) {
                Wire wire = wires.get(i);
                if (wire.ends[0].isClosed() || wire.ends[1].isClosed()) continue;
                if (wire.from == at && wire.to == to) return wire.ends[0];
                if (wire.from == to && wire.to == at) return wire.ends[1];
            }
            throw new AssertionError("no line between " + at.name + " and " + to.name);
        }
    }

    static final class Wire {
        final Home from, to;
        final Time.End[] ends;
        Wire(Home from, Home to, Time.End[] ends) { this.from = from; this.to = to; this.ends = ends; }
    }

    /** One phone with the app running. */
    static final class Home implements MyIdService.Host {
        final World world;
        final String name;
        final String address;
        final Phone phone;
        final Parts parts;
        final MyIdService service;
        Says server = Says.YES;
        /** How often the clock of this phone is off. */
        long wrong;
        int changes;
        /** What hears of a change as well. */
        Runnable tells = () -> {};
        int dials;
        final List<String> said = new ArrayList<>();
        /** The own network while the service has one, and how many it had. */
        Room room;
        int rooms;
        /** The one in which it looks for the devices of a number. */
        Room searching;
        /** It is in no network with the others. */
        boolean alone;
        /** Whom it gave an answer in the own network, by address. */
        final List<String> answered = new ArrayList<>();
        /** The lines of those who want to ask it something in the own network. */
        private final List<Time.End> askers = new ArrayList<>();

        Home(World world, String name, Phone phone) { this(world, name, phone, "192.168.1." + (10 + world.homes.size())); }
        Home(World world, String name, Phone phone, String address) {
            this.world = world;
            this.name = name;
            this.phone = phone;
            this.address = address;
            parts = Parts.open(true, () -> phone.disk, () -> phone.seal, this::now, Crypto::random);
            service = new MyIdService(parts, this::now, world.time, Crypto::random, () -> 0.5, this, this::dial, () -> new Room(this),
                    world.air == null || world.older.contains(name) ? Joining.Doors.NONE : world.air.doors());
        }

        private long now() { return world.time.at + wrong; }
        Home start() { service.start(); world.time.until(world.time.at); return this; }

        @Override public Notes.Card card() { return new Notes.Card(name, "phone"); }
        @Override public int companies() { return 2; }
        /** The PC it is linked to, and the companies it knows (LinkedTest). */
        MyIdService.Pc pc;
        List<String> mine;
        @Override public MyIdService.Pc pc() { return pc; }
        @Override public List<String> mine() { return mine; }
        @Override public void changed() { changes++; tells.run(); }
        /** What the person was told of new devices; "-": the notice went. */
        final List<String> rings = new ArrayList<>();
        @Override public void ring(String kind) { rings.add(kind == null ? "-" : kind); }
        /** The person's own name; what the People screen heard, and the notices about friends, "-" for one that went (FriendMeetTest). */
        String person;
        final List<Map<String, Object>> events = new ArrayList<>();
        final List<String> notices = new ArrayList<>();
        @Override public String myName() { return person; }
        /** The page that hears it as well. */
        java.util.function.Consumer<Map<String, Object>> hears = event -> {};
        @Override public void friends(Map<String, Object> event) { events.add(event); hears.accept(event); }
        @Override public void friendNotice(String kind, String friend, String name, String text) { notices.add(text == null ? "-" : (kind + " " + name + " " + text).trim()); }

        Look look() { return parts.store.look(); }
        String me() { return look().me; }
        String root() { return look().root; }
        TreeSet<String> in() { return new TreeSet<>(look().list.standing().in); }
        Map<String, Object> view() { return Heard.of(world, service::get).good(); }
        String is() { return (String) view().get("is"); }
        boolean online(Home other) {
            for (Object row : (List<?>) view().get("devices")) if (other.me().equals(((Map<?, ?>) row).get("key"))) return Boolean.TRUE.equals(((Map<?, ?>) row).get("online"));
            return false;
        }
        /** What the page hears that shows the digits, or where they are typed. */
        Map<String, Object> page() { return Heard.of(world, answer -> service.get(true, answer)).good(); }
        Heard enter(String digits) { return Heard.of(world, answer -> service.enter(digits, null, true, answer)); }
        Heard first(boolean instead) { return Heard.of(world, answer -> service.first(instead, answer)); }
        Heard remove(Home other) { return remove(other.me()); }
        Heard remove(String key) { return Heard.of(world, answer -> service.remove(key, new ArrayList<>(), new ArrayList<>(), answer)); }

        /** Somebody at `from` opens a line at the door of this phone with this first line. Null: there is none for it. As LanNet does it. */
        Pipe opens(String target, String from) {
            if (room == null || room.hears == null || !room.hears.asks(target)) return null;
            askers.removeIf(one -> one.isClosed());
            if (askers.size() >= LanNet.MAX_NEW || !room.hears.takes(from)) { room.hears.full(from); return null; }
            Net.Hears door = room.hears;
            Time.End[] both = world.time.pipe();
            askers.add(both[1]);
            world.time.post(() -> door.asked(both[1], from));
            return both[0];
        }

        /** The meeting server, for this phone alone. */
        private void dial(Consumer<Pipe> then) {
            dials++;
            if (server == Says.AWAY) { world.time.post(() -> then.accept(null)); return; }
            Time.End[] both = world.time.pipe();
            Consumer<Map<String, Object>> back = frame -> both[1].sendText(Json.write(frame));
            both[1].listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean isText) {
                    check(isText, "no data on the discovery socket");
                    Map<String, Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
                    String t = (String) frame.get("t");
                    said.add(t);
                    check(!java.util.Arrays.asList("ask", "asked", "say", "end", "open", "pair").contains(t), "discovery only: " + t);
                    if (t.equals("hello")) world.meeting.comes(frame, back);
                    if (t.equals("hello")) both[1].sendText(Json.write(Json.map("t", "ready", "directOnly", true, "fp", Whom.fingerprintOf((String) frame.get("pub")), "online", new ArrayList<>())));
                    if (!t.equals("take") && !t.equals("have")) { if (server != Says.NOTHING) between(frame); return; }
                    if (t.equals("have") && server == Says.YES) world.meeting.takes(frame, back);
                    switch (server) {
                        case YES: both[1].sendText(Json.write(Json.map("t", "number", "ref", frame.get("ref"), "yes", true))); break;
                        case TAKEN: server = Says.YES; both[1].sendText(Json.write(Json.map("t", "number", "ref", frame.get("ref"), "yes", false))); break;
                        case OTHERS: check(Collections.frequency(said, "take") < 20, name + " asks and asks"); both[1].sendText(Json.write(Json.map("t", "number", "ref", frame.get("ref"), "yes", false))); break;
                        case BUSY: both[1].sendText(Json.write(Json.map("t", "error", "ref", frame.get("ref"), "code", "busy", "wait", 60.0))); break;
                        case BLOCKED: both[1].sendText(Json.write(Json.map("t", "error", "ref", frame.get("ref"), "code", "blocked", "wait", 60.0))); break;
                        default:
                    }
                }
                private void between(Map<String, Object> frame) {
                    if ("find".equals(frame.get("t"))) world.time.lookup();
                    if ("intro".equals(frame.get("t"))) world.meeting.intro(frame, back, world.places);
                    else if ("find".equals(frame.get("t")) && (!world.places.devices.isEmpty() || !world.meeting.find(frame, back))) world.places.find(frame, back);
                }
                @Override public void closed() { world.meeting.dropped(back); }
            });
            world.time.post(() -> then.accept(both[0]));
            if (server != Says.NOTHING) world.time.post(() -> both[1].sendText(Json.write(Json.map("t", "challenge", "v", 1.0, "n", "n1", "max", 2.0, "numbers", 1.0))));
        }
    }

    /** The own network as one phone sees it. */
    static final class Room implements Net {
        private final Home home;
        Hears hears;
        /** Who asks for the devices of a number, and nothing else. */
        private Hears asks;
        Room(Home home) { this.home = home; }

        @Override public List<String> own() { return Collections.singletonList(home.address); }
        @Override public void look() {}
        @Override public void start(Hears hears) { home.room = this; home.rooms++; this.hears = hears; home.world.time.post(() -> hears.listens(5000)); }
        @Override public void search(Hears hears) { asks = hears; home.searching = this; home.world.time.post(() -> { if (asks != null) asks.listens(5001); }); }
        @Override public void ask(byte[] message) {
            for (Home other : home.world.homes.values()) if (other != home) tell(other, message, asks == null ? NearWords.PORT : 5001);
            if (asks != null) home.world.places.asked(message, home.world.time, asks);
        }
        @Override public void answer(byte[] message, String address, int port) {
            home.answered.add(address);
            Home other = home.world.homes.get(address);
            if (other == null) return;
            if (port != 5001) { tell(other, message, NearWords.PORT); return; }
            if (home.alone || other.alone) return;
            home.world.time.post(() -> { if (other.searching != null && other.searching.asks != null) other.searching.asks.message(message, home.address, NearWords.PORT); });
        }
        /** `from`: the port of this phone it comes from. */
        private void tell(Home other, byte[] message, int from) {
            if (home.alone || other.alone) return;
            home.world.time.post(() -> { if (other.room != null) other.room.hears.message(message, home.address, from); });
        }
        @Override public void dial(String address, int port, Consumer<Pipe> then, Runnable over) {
            Home other = home.world.homes.get(address);
            if (other.room == null || home.alone || other.alone) { home.world.time.post(() -> { then.accept(null); over.run(); }); return; }
            Time.End[] both = home.world.time.pipe();
            home.world.wires.add(new Wire(home, other, both));
            home.world.time.post(() -> then.accept(both[0]));
            home.world.time.post(() -> other.room.hears.incoming(both[1], "192.168.1.9", proven -> {}));
        }
        @Override public void dial(String address, int port, String path, int most, Consumer<Pipe> then) {
            Home other = home.world.homes.get(address);
            // Install the listener before the played door's very first message can arrive.
            home.world.time.post(() -> then.accept(other == null ? home.world.places.line(address, port, path, home.world.time)
                    : home.alone || other.alone ? null : other.opens(path, home.address)));
        }
        @Override public void stop() {
            asks = null;
            if (home.room == this) home.room = null;
            if (home.searching == this) home.searching = null;
        }
    }

    /** What an answer said; it may say one thing once. */
    static final class Heard implements MyIdService.Answer {
        Map<String, Object> is;
        PersonError no;
        private int words;
        @Override public void is(Map<String, Object> answer) { words++; is = answer; }
        @Override public void no(PersonError why) { words++; no = why; }

        static Heard of(World world, Consumer<Heard> asks) {
            Heard heard = new Heard();
            asks.accept(heard);
            world.time.until(world.time.at);
            return heard;
        }
        boolean came() { check(words < 2, "one answer, not " + words); return words == 1; }
        Map<String, Object> good() { check(came() && no == null, "an answer: " + (no == null ? "none" : no.code + ": " + no.getMessage())); return is; }
        String bad() { check(came() && no != null, "a refusal"); return no.code; }
    }

    /** Phones that are in one list, the first of them its first device. */
    static Phone[] together(int count) {
        Phone[] phones = new Phone[count];
        for (int i = 0; i < count; i++) { phones[i] = new Phone(); phones[i].speak(); }
        phones[0].speaker.begin(false);
        for (int i = 1; i < count; i++) phones[0].lets(phones[i]);
        for (Phone phone : phones) phone.start();
        return phones;
    }

    /** The same. `first`: of two lines opened at the same moment between the first and the last of them, that of the first stays. */
    static Phone[] together(int count, boolean first) {
        while (true) {
            Phone[] phones = together(count);
            if (Whom.fingerprintOf(phones[0].me()).compareTo(Whom.fingerprintOf(phones[count - 1].me())) < 0 == first) return phones;
        }
    }

    private static final String[] NAMES = { "Office", "Laptop", "Tablet", "Shelf", "Attic" };

    /** They run, and every one has a line to every other. */
    static Home[] run(Phone... phones) {
        World world = new World();
        Home[] homes = new Home[phones.length];
        for (int i = 0; i < phones.length; i++) homes[i] = world.home(NAMES[i], phones[i]);
        for (Home home : homes) home.start();
        world.later(5_000);
        return homes;
    }
    static void met(Home... homes) { for (Home a : homes) for (Home b : homes) if (a != b) check(a.online(b), a.name + " has a line to " + b.name); }
    static Home[] meet(int count) { Home[] homes = run(together(count)); met(homes); return homes; }

    static TreeSet<String> set(String... keys) { return new TreeSet<>(Arrays.asList(keys)); }
    /** The answer after a leaving that nobody or everybody heard. */
    static Heard later(Home home, Heard heard) { home.world.later(6_000); return heard; }
    static boolean free(Home home) {
        PersonStore.Speaking tried = home.parts.store.speak(false);
        if (tried.speaker != null) tried.speaker.release();
        return tried.why != PersonStore.Silent.BUSY;
    }

    // ------------------------------------------------------------------ the tests

    private static void silent() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        world.later(HOUR);
        equal("ask", phone.is(), "what the page shows");
        equal(0, phone.dials, "connections");
        equal(null, phone.room, "the own network");
        equal(0, world.time.waiting(), "timers");
        equal(0, phone.phone.disk.files.size(), "files");
        equal("not_found", phone.remove("nobody").bad(), "there is nothing to take out");
        phone.service.wake();
        world.later(MINUTE);
        equal(0, phone.phone.disk.files.size() + phone.dials + world.time.waiting(), "after a wake");
        phone.service.stop();
    }

    private static void first() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        phone.server = Says.AWAY;
        Map<String, Object> view = phone.first(false).good();
        equal("in", view.get("is"), "it is in");
        equal(null, view.get("number"), "no number yet");
        check(phone.changes > 0, "the page hears of it");
        String me = phone.me(), root = phone.root();
        equal("conflict", phone.first(false).bad(), "it is in one already");
        equal(me, phone.me(), "and keeps it");
        phone.server = Says.YES;
        world.later(MINUTE);
        String number = (String) phone.view().get("number");
        equal(PersonProof.numberOf(PersonProof.longOf(root)), number, "its number");
        phone.service.stop();
        equal(0, world.time.waiting(), "timers after the stop");
        equal(null, phone.room, "the own network after the stop");
        equal("unavailable", phone.first(true).bad(), "nothing begins after the stop");
        Home again = run(restarted(phone))[0];
        equal(Arrays.asList(me, root, number), Arrays.asList(again.me(), again.root(), again.view().get("number")), "after the next start");
    }
    static Phone restarted(Home home) { home.phone.start(); return home.phone; }

    private static void removes() {
        Home[] all = meet(3);
        Home office = all[0], laptop = all[1], tablet = all[2];
        World world = office.world;
        String out = laptop.me();
        equal(Json.map("ok", true), office.remove(laptop).good(), "taken out");
        world.later(1_000);
        equal(set(office.me(), tablet.me()), office.in(), "whom the office knows");
        equal(office.in(), tablet.in(), "whom the tablet knows");
        equal("out", laptop.is(), "the laptop knows it");
        equal("Office", laptop.view().get("outBy"), "and by whom");
        equal(null, laptop.room, "it is not to be found any more");
        check(free(laptop), "it gave its key back");
        met(office, tablet);
        world.later(HOUR);
        check(!office.in().contains(out), "it stays out");
        equal("not_found", laptop.remove(office).bad(), "it changes nothing in the list");
        equal(2, office.in().size(), "the others stay");
        equal("not_found", office.remove(out).bad(), "twice");
    }

    /** The laptop passes on what the office did before the office's own notice gets through. */
    private static void twoNotices(boolean slowAnswer) {
        Home[] all = meet(3);
        Home office = all[0], laptop = all[1], tablet = all[2];
        World world = office.world;
        Time.End between = world.end(office, laptop);
        Time.End last = world.end(tablet, office);
        last.slow = 1_000;
        if (slowAnswer) world.end(office, tablet).slow = HOUR;
        String out = tablet.me();
        office.remove(tablet).good();
        world.later(500);
        equal("out", tablet.is(), "the tablet knows");
        check(laptop.parts.notes.read().told.containsKey(out), "the laptop heard back");
        check(!office.parts.notes.read().told.containsKey(out), "the office has not yet");
        check(!last.isClosed(), "the office can still tell it");
        List<Object> held = Line.maps(tablet.look().list.entries);

        world.later(1_000);
        if (slowAnswer) {
            world.later(Links.LAST_MS - 2_000);
            check(!last.isClosed(), "the last word is on the way");
            world.later(1_000);
            check(!office.parts.notes.read().told.containsKey(out), "no receipt was delivered");
        } else {
            for (Home home : Arrays.asList(office, laptop)) {
                Notes.Kept kept = home.parts.notes.read();
                check(kept.told.containsKey(out), home.name + " heard back");
                check(!home.in().contains(out), "it stays out");
                for (Whom.Pin pin : Whom.of(home.look(), kept, world.time.at).pins) check(!pin.pub.equals(out), "no pin for it");
            }
        }
        check(last.isClosed() && tablet.room == null && free(tablet), "the tablet is silent");
        check(tablet.look().is == Look.Is.OUT && held.equals(Line.maps(tablet.look().list.entries)), "still out with the same list");
        check(!between.isClosed(), "the other two kept their line");
        met(office, laptop);
    }

    /** The office takes the laptop out and never gets its last word. */
    private static Home[] unanswered() {
        Home[] both = meet(2);
        both[0].world.end(both[0], both[1]).slow = 2 * HOUR;
        both[0].remove(both[1]).good();
        both[0].world.later(500);
        equal("out", both[1].is(), "the laptop knows it");
        check(!both[0].world.end(both[1], both[0]).isClosed(), "its last word is on the way");
        return both;
    }

    private static void outBegins() {
        Home[] both = unanswered();
        Home office = both[0], laptop = both[1];
        Time.End line = office.world.end(laptop, office);
        String old = laptop.root(), key = laptop.me();
        equal("in", laptop.first(false).good().get("is"), "at once");
        check(line.isClosed(), "the old line ended");
        check(!old.equals(laptop.root()) && !key.equals(laptop.me()), "another My ID with another key");
        office.world.later(MINUTE);
        equal("in", laptop.is(), "the end of the old line changes nothing");
        check(laptop.room != null && laptop.view().get("number") != null, "it speaks as that");
        equal(set(laptop.me()), laptop.in(), "alone");
        equal(set(office.me()), office.in(), "the office is alone too");
    }

    private static void outStops() {
        Home[] both = unanswered();
        Time.End line = both[0].world.end(both[1], both[0]);
        both[1].service.stop();
        both[0].world.time.settle();
        check(line.isClosed(), "the line ended");
        check(free(both[1]), "the key is free");
    }

    private static void outAlone() {
        Home[] both = unanswered();
        World world = both[0].world;
        Home laptop = both[1];
        Time.End line = world.end(laptop, both[0]);
        Time.End[] knock = world.time.pipe();
        laptop.room.hears.incoming(knock[1], "192.168.1.9", proven -> check(!proven, "nobody proves anything here"));
        world.time.settle();
        check(knock[0].isClosed() && knock[0].came.isEmpty(), "whoever knocks is not answered");
        world.later(Links.LAST_MS - 1_000);
        check(!line.isClosed(), "it waits for the office");
        world.later(1_000);
        check(line.isClosed() && laptop.room == null && free(laptop), "after ten seconds it is silent");
        int dials = laptop.dials;
        laptop.service.wake();
        world.later(HOUR);
        equal(dials, laptop.dials, "and stays so");
        equal("out", laptop.is(), "what the page shows");
    }

    private static void sealed() {
        Phone[] phones = together(2);
        phones[1].seal.busy = true;
        byte[] record = phones[1].record();
        String me = phones[1].me();
        Home[] both = run(phones);
        Home laptop = both[1];
        equal("sealed", laptop.is(), "what the page shows");
        check(laptop.changes > 0, "the page hears of it");
        equal(0, laptop.dials, "it says nothing");
        both[0].world.later(MINUTE);
        equal("sealed", laptop.is(), "a minute later");
        check(Arrays.equals(record, phones[1].record()), "its record is as it was");
        phones[1].seal.busy = false;
        both[0].world.later(MINUTE);
        equal("in", laptop.is(), "it opens again");
        equal(me, laptop.me(), "the same key");
        met(both);
        laptop.service.stop();
        phones[1].seal.busy = true;
        Home later = both[0].world.home("Laptop again", restarted(laptop)).start();
        equal("sealed", later.is(), "sealed once more");
        both[0].world.later(6_000);
        phones[1].seal.busy = false;
        both[0].world.later(6_000);
        equal("sealed", later.is(), "the next try of its own comes later");
        both[0].world.later(0);
        equal("in", later.is(), "the page opens: tried at once");
    }

    private static void copied() {
        Phone phone = Phone.begun();
        phone.seal.forget();
        byte[] record = phone.record();
        String root = phone.root();
        phone.start();
        Home home = run(phone)[0];
        equal("copied", home.is(), "what the page shows");
        home.world.later(HOUR);
        equal(0, home.dials + home.world.time.waiting(), "it does not try again");
        check(Arrays.equals(record, phone.record()), "nothing is written");
        equal("in", home.first(true).good().get("is"), "the person begins anew");
        check(!root.equals(home.root()), "another My ID");
    }

    private static void sealedPress() {
        Home office = run(together(1))[0];
        String root = office.root();
        office.phone.seal.busy = true;
        equal("unavailable", later(office, office.first(true)).bad(), "no key store, no new My ID");
        office.world.later(10_000);
        office.phone.seal.busy = false;
        office.world.later(MINUTE);
        check(!office.is().equals("sealed"), "it speaks again");
        check(office.is().equals("left") || office.root().equals(root), "it left, or it is still in: " + office.is());
        equal("in", later(office, office.first(true)).good().get("is"), "the second press");
        check(!root.equals(office.root()), "another My ID");
    }

    /** `press` runs with the app killed at each of its writing steps in turn; `then` sees the phones after the next start. */
    private static int killed(int phones, BiConsumer<Home[], Integer> press, Consumer<Home[]> then) {
        int kills = 0;
        for (Phone.When when : Phone.When.values()) {
            for (int at = 0; ; at++) {
                Home[] homes = phones == 0 ? run(new Phone()) : meet(phones);
                homes[0].phone.killAt(at, when);
                boolean dead = false;
                try { press.accept(homes, at); homes[0].world.later(20_000); } catch (Phone.Killed now) { dead = true; }
                if (!dead) break;
                kills++;
                Phone[] again = new Phone[homes.length];
                for (int i = 0; i < homes.length; i++) again[i] = restarted(homes[i]);
                Home[] next = run(again);
                next[0].world.later(MINUTE);
                try { then.accept(next); } catch (AssertionError wrong) { throw new AssertionError("killed " + when + " step " + at + ": " + wrong.getMessage(), wrong); }
            }
        }
        return kills;
    }

    private static void killedFirst() {
        int kills = killed(0, (homes, at) -> homes[0].first(false), next -> {
            Home phone = next[0];
            String is = phone.is();
            check(is.equals("ask") || is.equals("in"), "it asks, or it is in: " + is);
            if (is.equals("ask")) phone.first(false).good();
            phone.world.later(MINUTE);
            check(phone.view().get("number") != null, "its number");
            String me = phone.me();
            phone.service.stop();
            Home once = run(restarted(phone))[0];
            equal("in", once.is(), "after one more start");
            equal(me, once.me(), "with the same key");
        });
        check(kills >= 6, "steps tried: " + kills);
    }

    private static void killedRemove() {
        int kills = killed(3, (homes, at) -> homes[0].remove(homes[1]), next -> {
            Home office = next[0], laptop = next[1], tablet = next[2];
            equal("in", office.is(), "the office is in");
            if (office.in().size() == 3) { met(next); office.remove(laptop).good(); office.world.later(1_000); }
            equal(set(office.me(), tablet.me()), office.in(), "whom it knows");
            equal(office.in(), tablet.in(), "whom the tablet knows");
            equal("out", laptop.is(), "the laptop heard it");
            for (Object row : (List<?>) office.view().get("devices")) equal(null, ((Map<?, ?>) row).get("behind"), "the page says that the tablet knows it");
        });
        check(kills >= 6, "steps tried: " + kills);
    }

    private static void killedInstead() {
        String[] old = new String[2];
        int kills = killed(2, (homes, at) -> { old[0] = homes[0].root(); old[1] = homes[0].me(); homes[0].first(true); }, next -> {
            Home office = next[0], laptop = next[1];
            String is = office.is();
            check(is.equals("in") || is.equals("left"), "it is in, or it left: " + is);
            if (old[0].equals(office.root())) later(office, office.first(true)).good();
            office.world.later(MINUTE);
            equal("in", office.is(), "it is in");
            check(!old[0].equals(office.root()), "another My ID");
            check(!laptop.in().contains(old[1]), "the laptop knows that it left");
            equal("in", laptop.is(), "the laptop is in the old one");
        });
        check(kills >= 9, "steps tried: " + kills);
    }

    private static void clock() {
        for (long wrong : new long[] { YEAR, -YEAR }) {
            Phone[] phones = together(3);
            World world = new World();
            Home office = world.home("Office", phones[0]), laptop = world.home("Laptop", phones[1]), tablet = world.home("Tablet", phones[2]);
            laptop.wrong = wrong;
            for (Home home : new Home[] { office, laptop, tablet }) home.start();
            world.later(HOUR);
            met(office, laptop, tablet);
            laptop.remove(tablet).good();
            world.later(MINUTE);
            equal(set(office.me(), laptop.me()), office.in(), "the office takes the removal");
            equal("out", tablet.is(), "the tablet hears it");
            laptop.wrong = 0;
            world.later(HOUR);
            met(office, laptop);
            laptop.service.stop();
            world.homes.remove(laptop.address);
            Home again = world.home("Laptop again", restarted(laptop)).start();
            world.later(MINUTE);
            equal("in", again.is(), "after a start with the right clock");
            met(office, again);
        }
    }

    private static void clockWhileLeaving() {
        Home[] both = meet(2);
        World world = both[0].world;
        String root = both[0].root();
        both[1].world.end(both[1], both[0]).slow = HOUR; // the laptop does not hear of it
        Heard heard = both[0].first(true);
        world.later(1_000);
        check(!heard.came(), "it gives the laptop a moment");
        both[0].wrong = -YEAR;
        world.later(MyIdService.LEAVE_LOOKS * MyIdService.LEAVE_MS);
        equal("in", heard.good().get("is"), "after five seconds it goes on");
        check(!root.equals(both[0].root()), "another My ID");
    }

    private static void hour() {
        for (Says says : new Says[] { Says.AWAY, Says.NOTHING, Says.BUSY, Says.BLOCKED }) {
            Phone[] phones = together(2);
            World world = new World();
            Home office = world.home("Office", phones[0]), laptop = world.home("Laptop", phones[1]);
            office.server = laptop.server = says;
            office.start();
            laptop.start();
            String me = office.me(), root = office.root();
            for (int i = 0; i < 12; i++) { world.later(5 * MINUTE); met(office, laptop); }
            equal(null, office.view().get("number"), "no number");
            equal(says == Says.AWAY || says == Says.NOTHING ? "offline" : "soon", office.view().get("waits"), "what the page shows");
            office.server = laptop.server = Says.YES;
            world.later(10 * MINUTE);
            equal(Arrays.asList(me, root), Arrays.asList(office.me(), office.root()), "the same key and the same root");
            check(office.view().get("number") != null, "its number after " + says);
            equal(office.view().get("number"), laptop.view().get("number"), "the same one on both");
        }
    }

    private static void instead() {
        Home[] both = meet(2);
        Home office = both[0], laptop = both[1];
        String me = office.me(), root = office.root();
        equal("conflict", office.first(false).bad(), "it has one");
        equal(root, office.root(), "and keeps it");
        Heard heard = office.first(true);
        office.world.later(1_000);
        equal("in", heard.good().get("is"), "in the new one, without the whole five seconds");
        check(!root.equals(office.root()) && !me.equals(office.me()), "another My ID with another key");
        equal(set(laptop.me()), laptop.in(), "the laptop knows that it left");
        equal("in", laptop.is(), "the laptop is still in its own");
        office.world.later(MINUTE);
        check(!laptop.view().get("number").equals(office.view().get("number")), "two numbers");
        equal(2, office.rooms, "the own network began anew");
    }

    private static void other() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        phone.server = Says.AWAY;
        phone.first(false).good();
        String root = phone.root(), me = phone.me();
        phone.server = Says.TAKEN;
        world.later(MINUTE);
        check(!root.equals(phone.root()) && !me.equals(phone.me()), "another root and another key");
        equal(PersonProof.numberOf(PersonProof.longOf(phone.root())), phone.view().get("number"), "its new number");
        equal(2, phone.rooms, "the own network knows the new one");
        phone.service.stop();
        check(free(phone), "the key is free");
    }

    private static void disk() {
        Home[] both = meet(2);
        Home office = both[0], laptop = both[1];
        World world = office.world;
        office.phone.disk.silent = true;
        Heard asked = Heard.of(world, office.service::get);
        equal("unavailable", asked.bad(), "the page hears that it is not to be read");
        equal("unavailable", office.remove(laptop).bad(), "nor changed");
        world.later(HOUR);
        office.phone.disk.silent = false;
        world.later(2 * MINUTE);
        met(both);
        equal(2, office.in().size(), "nobody was dropped");
        office.phone.disk.full = true;
        equal("unavailable", office.remove(laptop).bad(), "a full disk takes nobody out");
        world.later(MINUTE);
        equal("in", laptop.is(), "the laptop heard of nothing");
        office.phone.disk.full = false;
        world.later(MINUTE);
        met(both);
        office.remove(laptop).good();
        world.later(1_000);
        equal("out", laptop.is(), "now it did");
    }

    private static void turns() {
        Home[] both = meet(2);
        Home office = both[0], laptop = both[1];
        office.world.end(laptop, office).slow = HOUR;
        Heard first = office.first(true);
        Heard second = office.remove(laptop);
        check(!first.came() && !second.came(), "the second waits for the first");
        office.world.later(6_000);
        equal("in", first.good().get("is"), "the first ended");
        equal("not_found", second.bad(), "the second saw what the first left");
        both = meet(2);
        both[0].world.end(both[1], both[0]).slow = HOUR;
        first = both[0].first(true);
        second = both[0].remove(both[1]);
        both[0].service.stop();
        equal("unavailable", first.bad(), "the stop answers the first");
        equal("unavailable", second.bad(), "and the second");
        both[1].service.stop();
        both[0].world.later(2 * HOUR);
        equal("left", both[0].look().is.name().toLowerCase(java.util.Locale.ROOT), "it left, and began nothing after the stop");
    }

    private static void place() {
        place(true);
        place(false);
    }

    /** Of two devices the one with the larger fingerprint leaves the other one the first two seconds, at a new place too. */
    private static void place(boolean first) {
        Home[] all = run(together(3, first));
        met(all);
        Home office = all[0], tablet = all[1], laptop = all[2];
        World world = office.world;
        laptop.service.stop();
        tablet.service.stop();
        int[] laptops = hangsUp(laptop), tablets = hangsUp(tablet);
        world.later(10 * MINUTE);
        int before = laptops[0];
        while (laptops[0] == before) world.later(1_000);
        world.later(10_000);
        int other = tablets[0];
        equal(before + 1, laptops[0], "the office rests after a try");
        String nonce = Crypto.b64url(new byte[16]);
        office.room.hears.message(NearWords.say(false, nonce, 5_001, PersonProof.longOf(laptop.root()), Whom.fingerprintOf(laptop.me())), laptop.address, NearWords.PORT);
        world.later(1_000);
        equal(before + (first ? 2 : 1), laptops[0], "the new place is tried " + (first ? "at once" : "in a moment"));
        if (!first) world.later(1_500);
        equal(before + 2, laptops[0], "it was tried");
        equal(other, tablets[0], "the other device rests on");
    }

    /** Something else answers at the place of a device that is off, and hangs up; how often it was called. */
    private static int[] hangsUp(Home home) {
        int[] lines = new int[1];
        home.room = new Room(home);
        home.room.hears = new Net.Hears() {
            @Override public void listens(int port) {}
            @Override public void message(byte[] data, String address, int port) {}
            @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { lines[0]++; pipe.close(); }
        };
        return lines;
    }

    private static void untold() {
        Home[] both = meet(2);
        Home office = both[0], laptop = both[1];
        String me = office.me();
        office.world.end(laptop, office).slow = HOUR;
        office.first(true);
        office.service.stop();
        check(laptop.in().contains(me), "the laptop did not hear it");
        laptop.service.stop();
        Home[] next = run(restarted(office), restarted(laptop));
        equal("left", next[0].is(), "the person chooses");
        next[0].world.later(MINUTE);
        equal(set(next[1].me()), next[1].in(), "the laptop heard it now");
        equal(null, next[0].room, "and the phone that left came to rest");
        check(free(next[0]), "its key is free");
        equal("in", next[1].is(), "and stays in");
    }
}
