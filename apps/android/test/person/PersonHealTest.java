// My ID's notes while the disk fails, in the running app: one failed read costs nothing, what was missed comes back by itself, and a file that
// nobody can read any more goes aside whole. What must never happen: a phone that is linked loses its number, its names or who knows of a
// removal, through an update or through the repair itself. The waits and the file alone are in PersonMissedTest.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonServiceTest.HOUR;
import static com.teydralab.autark.android.person.PersonServiceTest.MINUTE;
import static com.teydralab.autark.android.person.PersonServiceTest.YEAR;
import static com.teydralab.autark.android.person.PersonServiceTest.free;
import static com.teydralab.autark.android.person.PersonServiceTest.meet;
import static com.teydralab.autark.android.person.PersonServiceTest.met;
import static com.teydralab.autark.android.person.PersonServiceTest.restarted;
import static com.teydralab.autark.android.person.PersonServiceTest.run;
import static com.teydralab.autark.android.person.PersonServiceTest.set;
import static com.teydralab.autark.android.person.PersonServiceTest.together;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.Says;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

public final class PersonHealTest {
    /** Where a file goes that nobody can read. */
    private static final String ASIDE = "notes.unreadable";

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("one read fails and a write follows: number, names and who knows still stand", PersonHealTest::once);
        tests.put("an update changes no byte until the first change", () -> update(0));
        tests.put("an update, and the notes cannot be read for ten minutes", () -> update(10 * MINUTE));
        tests.put("an update, and the notes cannot be read for almost an hour", () -> update(59 * MINUTE));
        tests.put("a file that was cut off goes aside after an hour of tries", () -> lost("{\"v\":1,\"number\":\"a number\",\"cards\":{", false));
        tests.put("a file that is too large goes aside after an hour of tries", () -> lost("{\"v\":1}" + blanks(512 * 1024), false));
        tests.put("a file the disk does not give back goes aside after an hour of tries", () -> lost("{\"v\":1}", true));
        tests.put("the number shows though its note cannot be written, and the server is not asked again", PersonHealTest::number);
        tests.put("a no to the number while the notes were never read keeps the My ID", PersonHealTest::no);
        tests.put("numbers that belong to somebody else are counted while nothing can be noted", PersonHealTest::taken);
        tests.put("missed notes come back by themselves", PersonHealTest::missed);
        tests.put("a removal and then a leaving while nothing can be noted: both come back", PersonHealTest::both);
        tests.put("a phone that left says so though its notes cannot be read", PersonHealTest::leaves);
        tests.put("a removed device hears its answer though the notes cannot be read for a second", () -> answered(1_000));
        tests.put("a removed device hears its answer though the notes cannot be read for almost an hour", () -> answered(59 * MINUTE));
        tests.put("everybody knows that a phone left: it comes to rest as soon as it can read that", PersonHealTest::rests);
        tests.put("My ID stops while a note is missing: one more try, and no timer stays", PersonHealTest::stops);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("heal", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person heal");
    }

    // ------------------------------------------------------------------ what stands in the file

    /** What a linked phone has to lose: its number, two names and who knows of a removal. */
    static void linked(Notes.Kept kept) {
        kept.number = "the number";
        kept.cards.put("office", new Notes.Card("Office", "pc").itsOwn());
        kept.cards.put("laptop", new Notes.Card("Laptop", "pc"));
        kept.knows.put("a removal", new ArrayList<>(Collections.singletonList("office")));
    }
    static Object all(Notes.Kept kept) { return Arrays.asList(kept.number, new TreeSet<>(kept.cards.keySet()), kept.knows); }

    static byte[] file(Phone.TestDisk disk) { return disk.files.get(Notes.FILE); }
    static byte[] aside(Phone.TestDisk disk) { return disk.files.get(ASIDE); }
    static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    static void same(byte[] wanted, byte[] got, String what) { check(Arrays.equals(wanted, got), what + ": " + (got == null ? "no file" : got.length + " bytes, not the same ones")); }

    /** What the file says to an app that starts now. This disk hears nothing of it. */
    static Notes.Kept stands(Phone.TestDisk disk) {
        Phone.TestDisk copy = new Phone.TestDisk();
        if (file(disk) != null) copy.files.put(Notes.FILE, file(disk).clone());
        return new Notes(copy).read();
    }

    private static String blanks(int count) {
        char[] blanks = new char[count];
        Arrays.fill(blanks, ' ');
        return new String(blanks);
    }

    private static Map<?, ?> row(Home home, Home other) {
        for (Object row : (List<?>) home.view().get("devices")) if (other.me().equals(((Map<?, ?>) row).get("key"))) return (Map<?, ?>) row;
        throw new AssertionError(other.name + " is not on the page of " + home.name);
    }
    private static String numberOf(Home home) { return PersonProof.numberOf(PersonProof.longOf(home.root())); }

    // ------------------------------------------------------------------ the tests

    private static void once() {
        Phone.TestDisk disk = new Phone.TestDisk();
        Notes running = new Notes(disk);
        check(running.change(PersonHealTest::linked), "a phone that is linked");
        Object before = all(stands(disk));
        long at = 0;
        for (boolean started : new boolean[] { false, true }) {
            Notes notes = started ? new Notes(disk) : running;
            String when = started ? "the app has just started" : "the app runs";
            byte[] file = file(disk);
            long one = ++at, next = ++at;
            disk.silent = true;
            boolean said = notes.change(kept -> kept.heard.put("laptop", one));
            disk.silent = false;
            same(file, file(disk), when + ", and one read fails: the file");
            check(!said, when + ": and it says that nothing was noted");
            check(notes.change(kept -> kept.heard.put("laptop", next)), when + ": the next note");
            equal(before, all(stands(disk)), when + ": what stood there");
            equal(next, stands(disk).heard.get("laptop"), when + ": and the new note");
        }
        disk.silent = true;
        equal(before, all(running.read()), "while it cannot be read, the app still knows what it read before");
    }

    /** The file as an app before this one wrote it, byte for byte. `ms`: so long it cannot be read after the first start. */
    private static void update(long ms) {
        Phone[] phones = together(2);
        Phone.TestDisk disk = phones[0].disk;
        String root = phones[0].root(), laptop = phones[1].me(), old = People.pub("an old phone"), gone = People.pub("a sold phone");
        String text = "{\"v\":1,\"number\":\"" + root + "\",\"cards\":{\"" + laptop + "\":{\"name\":\"Home PC\",\"kind\":\"pc\",\"own\":true},\"" + old + "\":{\"name\":\"Old phone\",\"kind\":\"phone\"}},"
            + "\"agents\":{\"an entry\":\"Builder\"},\"heard\":{\"" + laptop + "\":1800000000000,\"" + old + "\":1700000000000},\"knows\":{\"a removal\":[\"" + laptop + "\"]},\"told\":{\"" + gone + "\":1700000000001}}";
        Phone.TestDisk written = new Phone.TestDisk();
        written.files.put(Notes.FILE, bytes(text));
        check(new Notes(written).change(kept -> kept.number = "x") && new Notes(written).change(kept -> kept.number = root), "written twice");
        same(bytes(text), file(written), "that is how the app writes it");

        disk.files.put(Notes.FILE, bytes(text));
        World world = new World();
        Home office = world.home("Office", phones[0]);
        office.server = Says.AWAY;
        if (ms > 0) disk.mute = Notes.FILE;
        office.start();
        world.later(ms);
        same(bytes(text), file(disk), "while it cannot be read");
        disk.mute = null;
        world.later(6 * MINUTE);
        same(bytes(text), file(disk), "the app runs, and nothing changed");
        equal(set(Notes.FILE, PersonRecord.FILE, PersonRecord.MARKER), new TreeSet<>(disk.files.keySet()), "nothing went aside, and no half file stays");
        equal(numberOf(office), office.view().get("number"), "its number");

        Home other = world.home("Laptop", phones[1]);
        equal("Home PC", row(office, other).get("name"), "the name from before the update");
        other.start();
        world.later(MINUTE);
        met(office, other);
        String now = text.replace("{\"name\":\"Home PC\",\"kind\":\"pc\"", "{\"name\":\"Laptop\",\"kind\":\"phone\"").replace("\"" + laptop + "\":1800000000000", "\"" + laptop + "\":" + stands(disk).heard.get(laptop));
        equal(now, new String(file(disk), StandardCharsets.UTF_8), "the first change: the laptop's own name and when it was heard, and nothing else");
    }

    private static void lost(String broken, boolean bad) {
        Home[] before = meet(2);
        before[0].world.later(MINUTE);
        for (Home home : before) home.service.stop();
        Phone.TestDisk disk = before[0].phone.disk;
        disk.files.put(Notes.FILE, bytes(broken));
        if (bad) disk.bad.add(Notes.FILE);
        Home[] both = run(restarted(before[0]), restarted(before[1]));
        Home office = both[0], laptop = both[1];
        World world = office.world;
        long start = world.time.at - 5_000;
        met(both);
        world.time.until(start + 10 * MINUTE);
        office.wrong = YEAR;
        for (int looks = 0; looks < 30; looks++) { office.service.wake(); office.view(); }
        world.time.until(start + HOUR);
        same(bytes(broken), file(disk), "for an hour it stays, whatever the clock says and however often somebody looks");
        same(null, aside(disk), "and nothing goes aside");
        equal(numberOf(office), office.view().get("number"), "My ID goes on: the number");
        equal("Laptop", row(office, laptop).get("name"), "the name");
        met(both);
        world.time.until(start + HOUR + 2 * MINUTE);
        same(bytes(broken), aside(disk), "then it lies aside, whole");
        equal(office.root(), stands(disk).number, "the new file: the number");
        equal("Laptop", stands(disk).cards.get(laptop.me()).name, "the name");
        check(!disk.files.containsKey(Notes.NEXT), "no half file stays");
        String out = laptop.me();
        office.remove(laptop).good();
        world.later(1_000);
        equal("out", laptop.is(), "and removing works");
        check(stands(disk).told.containsKey(out), "with its note");
        same(bytes(broken), aside(disk), "what lies aside stays as it is");
    }

    private static void number() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        Phone.TestDisk disk = phone.phone.disk;
        phone.server = Says.AWAY;
        phone.first(false).good();
        disk.full = true;
        phone.server = Says.YES;
        world.later(MINUTE);
        equal(numberOf(phone), phone.view().get("number"), "the server said yes, so it shows");
        world.later(20 * MINUTE);
        equal(numberOf(phone), phone.view().get("number"), "and goes on to show");
        equal(null, stands(disk).number, "the disk is still full");
        disk.full = false;
        world.later(6 * MINUTE);
        equal(phone.root(), stands(disk).number, "the note came by itself");
        equal(1, Collections.frequency(phone.said, "take"), "how often the server was asked for it");
        check(Collections.frequency(phone.said, "have") <= Collections.frequency(phone.said, "hello"), "and at most once more on a new connection");
    }

    private static void no() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        phone.first(false).good();
        world.later(MINUTE);
        List<Object> is = Arrays.asList(phone.me(), phone.root(), phone.view().get("number"));
        equal(phone.root(), stands(phone.phone.disk).number, "its number is in the notes");
        phone.service.stop();
        World next = new World();
        Home again = next.home("Phone", restarted(phone));
        again.phone.disk.mute = Notes.FILE;
        again.server = Says.TAKEN;
        again.start();
        next.later(20_000);
        equal(Says.YES, again.server, "the server said no, once");
        equal(is.subList(0, 2), Arrays.asList(again.me(), again.root()), "what it cannot read may say that the number is its own, so nothing is given up");
        again.phone.disk.mute = null;
        next.later(6 * MINUTE);
        equal(is, Arrays.asList(again.me(), again.root(), again.view().get("number")), "the same My ID with its number");
    }

    private static void taken() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        Phone.TestDisk disk = phone.phone.disk;
        disk.stuck = Notes.FILE;
        phone.server = Says.OTHERS;
        phone.first(false).good();
        world.later(HOUR);
        equal(5, Collections.frequency(phone.said, "take"), "so many numbers it asked for, and no more");
        disk.stuck = null;
        world.later(6 * MINUTE);
        equal(5, stands(disk).taken.count, "and that is noted");
    }

    private static void missed() {
        Home[] all = meet(5);
        Home office = all[0], tablet = all[2], shelf = all[3];
        World world = office.world;
        Phone.TestDisk disk = office.phone.disk;
        world.later(MINUTE);
        List<String> out = Arrays.asList(all[1].me(), all[4].me()), there = Arrays.asList(tablet.me(), shelf.me());
        disk.stuck = Notes.FILE;
        Home[] go = { all[1], all[4] };
        // One that is out says `heard` only to the first that tells it: here that is the office, in whatever order the lines stand.
        for (Home one : go) for (Home other : all) if (other != office && other != one) world.end(one, other).slow = 500;
        for (Home one : go) {
            equal(Json.map("ok", true), office.remove(one).good(), "taken out");
            world.later(1_000);
            equal("out", one.is(), one.name + " heard it");
        }
        for (Home one : new Home[] { tablet, shelf }) equal(null, row(office, one).get("behind"), "the page knows that this one heard it too: " + one.name);
        check(stands(disk).knows.isEmpty() && stands(disk).told.isEmpty(), "none of it could be written");
        disk.stuck = null;
        world.later(5 * MINUTE);
        Notes.Kept now = stands(disk);
        equal(2, now.knows.size(), "both removals");
        for (List<String> knows : now.knows.values()) check(knows.containsAll(there), "who knows of a removal");
        check(now.told.keySet().containsAll(out), "that both heard it");
        equal(office.root(), now.number, "the number");
        check(now.cards.keySet().containsAll(out) && now.cards.keySet().containsAll(there), "the names");
        met(office, tablet, shelf);
    }

    private static void both() {
        Home[] all = meet(3);
        Home office = all[0], laptop = all[1], tablet = all[2];
        World world = office.world;
        Phone.TestDisk disk = office.phone.disk;
        world.later(MINUTE);
        String out = laptop.me(), root = office.root();
        byte[] file = file(disk);
        disk.mute = Notes.FILE;
        office.remove(laptop).good();
        world.later(1_000);
        Heard heard = office.first(true);
        world.later(1_000);
        equal("in", heard.good().get("is"), "in a new My ID, without the whole five seconds");
        equal(set(tablet.me()), tablet.in(), "the tablet knows of both");
        same(file, file(disk), "nothing was written over what cannot be read");
        disk.mute = null;
        world.later(6 * MINUTE);
        Notes.Kept now = stands(disk);
        List<String> knows = Collections.singletonList(tablet.me());
        equal(Arrays.asList(knows, knows), new ArrayList<>(now.knows.values()), "who knows of the removal and of the leaving");
        check(now.told.containsKey(out), "that the laptop heard it");
        check(!root.equals(office.root()) && office.root().equals(now.number), "the new number");
        check(now.cards.keySet().containsAll(Arrays.asList(out, tablet.me())), "the names");
    }

    private static void leaves() {
        Phone[] phones = together(3);
        Phone.TestDisk disk = phones[0].disk;
        String root = phones[0].root();
        check(new Notes(disk).change(kept -> { linked(kept); kept.number = root; }), "its notes");
        Object before = all(stands(disk));
        for (Phone one : phones) one.speak();
        phones[0].tells(phones[1]); // the laptop knows the tablet: one that left says nothing but that it left
        phones[0].speaker.leave();
        for (Phone one : phones) one.start();
        byte[] file = file(disk);
        disk.mute = Notes.FILE;
        Home[] all = run(phones);
        Home office = all[0], laptop = all[1], tablet = all[2];
        TreeSet<String> there = set(laptop.me(), tablet.me());
        for (Home one : new Home[] { laptop, tablet }) equal(there, one.in(), one.name + " heard at once that it left");
        office.world.later(MINUTE);
        equal("left", office.is(), "it left");
        equal(null, office.room, "everybody knows, so it is at rest");
        check(free(office), "its key is free");
        same(file, file(disk), "nothing was written over what cannot be read");
        disk.mute = null;
        office.world.later(6 * MINUTE);
        Notes.Kept now = stands(disk);
        List<String> knows = now.knows.remove(Line.entryId(Whom.leaveOf(office.look().list, office.me())));
        equal(there, knows == null ? null : new TreeSet<>(knows), "the note that both know it");
        now.knows.get("a removal").removeAll(there); // what else came from the two
        now.cards.keySet().removeAll(there);
        equal(before, all(now), "and all that stood there");
    }

    private static void answered(long ms) {
        Home[] all = meet(3);
        Home office = all[0], laptop = all[1], tablet = all[2];
        World world = office.world;
        Phone.TestDisk disk = office.phone.disk;
        world.later(MINUTE);
        String out = laptop.me();
        byte[] file = file(disk);
        equal(office.root(), stands(disk).number, "its number is in the notes");
        disk.mute = Notes.FILE;
        office.remove(laptop).good();
        world.later(1_000);
        equal("out", laptop.is(), "the laptop knows it");
        equal(null, laptop.room, "it has its answer and is at rest");
        check(free(laptop), "it gave its key back");
        equal(set(office.me(), tablet.me()), office.in(), "whom the office knows");
        equal(office.in(), tablet.in(), "whom the tablet knows");
        world.later(ms - 1_000);
        same(file, file(disk), "nothing was written over what cannot be read");
        equal(numberOf(office), office.view().get("number"), "the page still shows the number");
        equal("Tablet", row(office, tablet).get("name"), "and the name");
        disk.mute = null;
        world.later(6 * MINUTE);
        Notes.Kept now = stands(disk);
        check(now.told.containsKey(out), "the note that the laptop heard it");
        equal(Collections.singletonList(Collections.singletonList(tablet.me())), new ArrayList<>(now.knows.values()), "who knows of the removal");
        equal(office.root(), now.number, "the number");
        check(now.cards.keySet().containsAll(Arrays.asList(out, tablet.me())), "the names");
        same(null, aside(disk), "nothing went aside");
    }

    private static void rests() {
        Phone[] phones = together(2);
        phones[0].speak().leave();
        phones[0].start();
        Home[] both = run(phones);
        both[0].world.later(MINUTE);
        equal(null, both[0].room, "everybody knows");
        for (Home home : both) home.service.stop();
        Phone.TestDisk disk = both[0].phone.disk;
        byte[] file = file(disk);
        disk.mute = Notes.FILE;
        World world = new World();
        Home office = world.home("Office", restarted(both[0])).start();
        world.later(MINUTE);
        check(office.room != null, "it cannot read who knows, so it looks for them");
        disk.mute = null;
        world.later(6 * MINUTE);
        equal(null, office.room, "now it can, and is at rest");
        check(free(office), "its key is free");
        same(file, file(disk), "and there was nothing to write");
        office.service.stop();
        equal(0, world.time.waiting(), "timers");
    }

    private static void stops() {
        for (boolean works : new boolean[] { false, true }) {
            World world = new World();
            Home phone = world.home("Phone", new Phone()).start();
            Phone.TestDisk disk = phone.phone.disk;
            disk.stuck = Notes.FILE;
            phone.first(false).good();
            world.later(MINUTE);
            equal(numberOf(phone), phone.view().get("number"), "its number");
            equal(null, stands(disk).number, "which could not be noted yet");
            if (works) disk.stuck = null;
            phone.service.stop();
            equal(0, world.time.waiting(), "timers after the stop");
            equal(works ? phone.root() : null, stands(disk).number, "the note after one more try");
            disk.stuck = null;
            world.later(HOUR);
            equal(works ? phone.root() : null, stands(disk).number, "nothing is tried after the stop");
        }
    }
}
