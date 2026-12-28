// Owns: a whole phone that joins a My ID, by the calls its page makes, against devices the tests play: who gets in and who does not, what a stop, a
// kill or a silent partner leaves behind, and that lines and an old My ID stand until the new one has let it in.
// Never: the words and times of a join one by one (PersonJoinWordsTest, PersonJoinCasesTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonServiceTest.set;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.Says;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;
import java.util.function.Consumer;
import java.util.function.Supplier;

public class PersonJoinTest {
    private static final long SECOND = 1_000, MINUTE = PersonServiceTest.MINUTE, HOUR = PersonServiceTest.HOUR;

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        // who gets in
        tests.put("the number typed here, two digits typed there: it is in, by the server and with the own network beside it", PersonJoinTest::typed);
        tests.put("a scanned code: its own device alone is asked, without a place in the code by the server, without a server by its place", PersonJoinTest::scanned);
        tests.put("wrong digits end the request on every device, the digits of a request are worth nothing after it, and the next one has a new try", PersonJoinTest::wrong);
        tests.put("five wrong in a row: typing rests for an hour, also after a restart and a clock that is set back; a scan goes on", PersonJoinTest::five);
        tests.put("a device whose My ID has another number is not asked", PersonJoinTest::others);
        tests.put("a device that was removed lets nobody in", PersonJoinTest::removed);
        tests.put("a list without this phone in it lets it in nowhere; the one with it does", PersonJoinTest::withoutIt);
        tests.put("a list before the digits is none", PersonJoinTest::tooEarly);
        tests.put("the digits go to the page that shows them alone", PersonJoinTest::shown);
        tests.put("every talk has a key of its own, and every message of a join is small enough for a line that has proved nothing", PersonJoinTest::talks);
        // nobody is locked out
        tests.put("cancelled: the devices hear it, the phone is as quiet as before, and the next request brings it in", PersonJoinTest::cancelled);
        tests.put("a cancel while a request waits for its turn: it never begins", PersonJoinTest::neverBegins);
        tests.put("the server is away: a typed number says so and shows no digits", PersonJoinTest::offline);
        tests.put("the device that let it in goes off before the list came: the phone is in once it is back, listed once", PersonJoinTest::goesOff);
        tests.put("the device never got the last word: the phone says that it is not in, and the next request brings it in", PersonJoinTest::neverCame);
        tests.put("the key store is shut at the start after it was let in: it waits and comes in with the same key", PersonJoinTest::shut);
        tests.put("the disk is full before the digits are typed: nothing is looked at, and later it comes in", PersonJoinTest::fullDisk);
        tests.put("only the list cannot be written at the moment of the last word: that word does not go out, and later it does", PersonJoinTest::fullForTheWord);
        tests.put("killed at every step of joining: it is in after one more request at most, listed once", PersonJoinTest::killed);
        tests.put("the other own devices learn of it by the way that brought it in", PersonJoinTest::introduced);
        tests.put("it came in through a device that was out already: it hears so from the others", PersonJoinTest::throughRemoved);
        // what stands goes on
        tests.put("in a My ID: only with the person's yes, never its own number, and all lines stand until the new one let it in", PersonJoinTest::lines);
        tests.put("killed at every step of joining another My ID: it is in one of them or says that it left, and the old one hears it", PersonJoinTest::killedInstead);
        tests.put("the time ran out while it left its old My ID: it says that it is in none, also after a restart", PersonJoinTest::late);
        tests.put("it left, and nobody answers for the new one: it says so, also after a restart, and comes in once somebody does", PersonJoinTest::nobody);
        tests.put("it left, and the new one takes it out before the list came: it says that it is in none", PersonJoinTest::takenOut);
        tests.put("its old key does not open any more: with the person's yes it comes in with a new one", PersonJoinTest::newKey);
        tests.put("a device of its old My ID that was off while it left goes on listing it, until somebody takes it out there", PersonJoinTest::wasOff);
        Map<String, PersonLineTest.Case> cases = new LinkedHashMap<>();
        for (Map.Entry<String, Runnable> one : tests.entrySet()) cases.put(one.getKey(), any -> one.getValue().run());
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("join", own, one -> cases.get(PersonLineTest.text(one, "name")).run(one));
        PersonLineTest.ended("person join");
    }

    // ------------------------------------------------------------------ a phone and the devices of a My ID

    private static final String[] NAMES = { "Study", "Kitchen", "Hall" };

    /** The phone under test, and one or more devices of the My ID it joins. */
    static final class Play {
        World world = new World();
        final PlayedOld[] old;
        Home phone;
        /** The other device of the My ID the phone was in before; null: it was in none. */
        Home laptop;

        Play(int devices) { this(devices, new Phone(), null); }

        Play(int devices, Phone one, Phone other) {
            Phone[] phones = PersonServiceTest.together(devices);
            old = new PlayedOld[devices];
            for (int i = 0; i < devices; i++) {
                phones[i].speak();
                old[i] = world.places.device(NAMES[i], phones[i]);
                old[i].atServer = true;
            }
            begin(one, other);
        }

        /** A phone that is in a My ID with a laptop, and one device of another My ID. */
        static Play moves() {
            Phone[] mine = PersonServiceTest.together(2);
            Play play = new Play(1, mine[0], mine[1]);
            PersonServiceTest.met(play.phone, play.laptop);
            return play;
        }

        private void begin(Phone one, Phone other) {
            phone = world.home("Phone", one);
            laptop = other == null ? null : world.home("Laptop", other);
            phone.start();
            if (laptop != null) laptop.start();
            world.later(5 * SECOND);
        }

        /** The app of the phone starts anew, the laptop's too; the played devices go on. */
        Play restarted() {
            World next = new World();
            next.time.at = world.time.at;
            next.places.devices.addAll(world.places.devices);
            Says server = phone.server;
            long wrong = phone.wrong;
            Phone one = PersonServiceTest.restarted(phone), other = laptop == null ? null : PersonServiceTest.restarted(laptop);
            world = next;
            phone = world.home("Phone", one);
            phone.server = server;
            phone.wrong = wrong;
            laptop = other == null ? null : world.home("Laptop", other);
            phone.start();
            if (laptop != null) laptop.start();
            world.later(5 * SECOND);
            return this;
        }

        Play stopped() { phone.service.stop(); return restarted(); }

        Play types() { return types(false); }

        /** The number of the first device is typed on the phone; what comes of it in four seconds. */
        Play types(boolean instead) {
            says(answer -> phone.service.join(old[0].number(), null, instead, answer));
            world.later(4 * SECOND);
            return this;
        }

        /** The code on the screen of the first device is scanned. */
        Play scans(String... at) {
            old[0].value = Crypto.random(16);
            String code = ScanCode.text(old[0].number().replaceAll("[^0-9]", ""), old[0].fp(), old[0].value, Arrays.asList(at));
            says(answer -> phone.service.join(null, code, false, answer));
            world.later(4 * SECOND);
            return this;
        }

        void says(Consumer<MyIdService.Answer> press) {
            Heard heard = Heard.of(world, press::accept);
            equal(Json.map("ok", true), heard.good(), "pressed");
        }

        /** What the page that shows the digits gets. */
        @SuppressWarnings("unchecked")
        Map<String, Object> joining() {
            Object joining = Heard.of(world, answer -> phone.service.get(true, answer)).good().get("joining");
            return joining == null ? Json.map() : (Map<String, Object>) joining;
        }
        Object stop() { return joining().get("stop"); }
        String digits() {
            Object digits = joining().get("digits");
            if (digits == null) throw new AssertionError("no digits stand on the phone: " + joining().keySet() + ", stop " + stop());
            return (String) digits;
        }

        /** The person types on one of the devices what stands on the phone. */
        void lets(int which) { old[which].last().types(digits()); world.later(SECOND); }
        /** The person types something else. */
        void wrong(int which) {
            old[which].last().types(String.format(Locale.ROOT, "%02d", (Integer.parseInt(digits()) + 1) % 100));
            world.later(SECOND);
        }

        /** The devices of the My ID, as one of the played ones knows them. */
        TreeSet<String> in(int which) { return new TreeSet<>(old[which].phone.store.look().list.standing().in); }

        /** The phone is in, and in the list of the first device beside those that were there. */
        void isIn() {
            equal("in", phone.is(), "the phone");
            equal(old[0].root(), phone.root(), "the My ID it is in");
            TreeSet<String> all = set(phone.me());
            for (PlayedOld one : old) all.add(one.me());
            equal(all, phone.in(), "whom the phone knows");
        }
        void isOut(String is) {
            equal(is, phone.is(), "the phone");
            for (int i = 0; i < old.length; i++) equal(old.length, in(i).size(), "devices in the list of " + old[i].name);
        }
        boolean heard(int which, String word) {
            for (PlayedOld.Talk talk : old[which].talks) if (talk.words.contains(word)) return true;
            return false;
        }
    }

    // ------------------------------------------------------------------ who gets in

    private static void typed() {
        for (boolean near : new boolean[] { false, true }) {
            Play play = new Play(2);
            for (PlayedOld one : play.old) one.near = near;
            play.types();
            play.isOut("ask");
            equal(false, play.old[0].last().scanned, "typed");
            play.lets(0);
            play.isIn();
            check(play.old[1].last().end != null, "the other device stops asking its person");
            check(!play.heard(1, "join"), "the last word goes to the device that knew the digits");
            equal(null, play.stop(), "nothing went wrong");
            play.world.later(HOUR);
            play.isIn();
            equal(3, play.in(0).size(), "it is listed once");
        }
    }

    private static void scanned() {
        Play play = new Play(2).scans();
        equal(true, play.old[0].last().scanned, "scanned");
        equal(0, play.old[1].talks.size(), "requests at the other device");
        play.lets(0);
        play.isIn();

        play = new Play(2);
        play.phone.server = Says.AWAY;
        play.old[0].near = play.old[1].near = true;
        play.scans(play.old[0].address + ":" + PlayedOld.PORT);
        equal(true, play.old[0].last().near, "by its place in the own network");
        equal(0, play.old[1].talks.size(), "requests at the other device");
        play.lets(0);
        play.isIn();
    }

    private static void wrong() {
        Play play = new Play(2).types();
        String digits = play.digits();
        play.wrong(0);
        equal("no-match", play.stop(), "it says so");
        for (PlayedOld one : play.old) equal("no_match", one.last().end, one.name + " hears that it is over");
        equal(null, play.joining().get("digits"), "digits after the end");
        play.old[1].last().types(digits);
        play.world.later(MINUTE);
        play.isOut("ask");
        play.says(play.phone.service::joinAgain);
        play.world.later(4 * SECOND);
        play.lets(1);
        play.isIn();
    }

    private static void five() {
        Play play = new Play(1);
        for (int i = 0; i < 5; i++) { play.types(); play.wrong(0); check(play.stop() != null, "try " + i + " is over"); }
        int asked = play.old[0].talks.size();
        equal(5, asked, "requests");
        play.types();
        rests(play, "after five");
        play.stopped().types();
        rests(play, "after a restart");
        play.phone.wrong -= PersonServiceTest.YEAR;
        play.types();
        rests(play, "after the clock was set back");
        equal(asked, play.old[0].talks.size(), "nobody was asked meanwhile");
        play.scans();
        play.digits();
        play.phone.service.joinCancel();
        play.world.later(HOUR + SECOND);
        play.types();
        play.lets(0);
        play.isIn();
    }

    private static void rests(Play play, String when) {
        Map<String, Object> joining = play.joining();
        equal("rest", joining.get("stop"), when);
        long left = ((Number) joining.get("again")).longValue() - (play.world.time.at + play.phone.wrong);
        check(left > 0 && left <= HOUR, when + " it rests for an hour at most, not " + left);
    }

    private static void others() {
        Play play = new Play(1);
        PlayedOld other = new Play(1).old[0];
        List<Object> entries = new ArrayList<>();
        entries.add(other.entry());
        play.world.places.says = Json.map("t", "found", "root", other.root(), "entries", entries);
        play.types();
        play.world.later(MINUTE);
        equal(0, other.talks.size(), "requests at a device of another My ID");
        equal(null, play.joining().get("digits"), "digits");
        check(play.stop() != null, "it says that it found none");
        play.isOut("ask");
    }

    private static void removed() {
        Play play = new Play(2);
        PlayedOld office = play.old[0], out = play.old[1];
        takesOut(office, out.me());
        play.types();
        play.lets(1);
        equal("removed", play.stop(), "it says so");
        equal("ask", play.phone.is(), "the phone");
        check(!play.heard(1, "join"), "the last word stays here");
        equal(1, play.in(0).size(), "devices in the list");
        equal(2, play.in(1).size(), "devices in the list of the one that is out");
        play.types();
        play.lets(0);
        equal("in", play.phone.is(), "the phone, through a device that is in");
        equal(set(office.me(), play.phone.me()), play.phone.in(), "whom it knows");
    }

    private static void takesOut(PlayedOld by, String key) {
        equal(null, by.phone.speaker.remove(key, Collections.emptyList(), Collections.emptyList()).why, "taken out");
    }

    private static void withoutIt() {
        Play play = new Play(1).types();
        PlayedOld office = play.old[0];
        office.otherList = Phone.values(office.phone.store.look().list.entries);
        office.atServer = false; // the talk that stands goes on
        play.lets(0);
        check(!play.phone.is().equals("in"), "a list without it");
        office.atServer = true;
        play.world.later(10 * MINUTE);
        if (!play.phone.is().equals("in")) { play.phone.service.wake(); play.world.later(MINUTE); }
        play.isIn();
        equal(2, play.in(0).size(), "it is listed once");
    }

    private static void tooEarly() {
        Play play = new Play(1).types();
        play.old[0].last().list();
        play.world.later(MINUTE);
        play.isOut("ask");
        check(!play.heard(0, "join"), "nothing but the digits brings the last word out");
    }

    private static void shown() {
        Play play = new Play(1).types();
        play.digits();
        Map<?, ?> everybody = (Map<?, ?>) play.phone.view().get("joining");
        check(everybody != null && everybody.get("until") != null, "everybody sees that it asks");
        check(!everybody.containsKey("digits"), "and no digits");
    }

    private static void talks() {
        Play play = new Play(2);
        for (PlayedOld one : play.old) one.near = true;
        play.types();
        play.says(play.phone.service::joinAgain);
        play.world.later(4 * SECOND);
        play.lets(0);
        play.isIn();
        play.world.later(HOUR);
        List<Object> all = new ArrayList<>();
        for (PlayedOld one : play.old) all.addAll(one.opened);
        check(all.size() >= 5, "talks: " + all.size());
        equal(all.size(), new HashSet<>(all).size(), "keys the talks began with");
        for (String kind : new String[] { "ask", "say" }) {
            int longest = play.phone.longest.get(kind);
            check(longest + 16 <= Pipe.UNPROVED, kind + ": " + longest);
        }
    }

    // ------------------------------------------------------------------ nobody is locked out

    private static void cancelled() {
        Play play = new Play(1).types();
        play.phone.service.joinCancel();
        play.world.later(SECOND);
        equal("cancelled", play.old[0].last().end, "the device hears it");
        equal(null, play.phone.view().get("joining"), "nothing is left on the page");
        play.world.later(MINUTE);
        play.isOut("ask");
        equal(null, play.phone.room, "the own network rests");
        equal(0, play.world.time.waiting(), "nothing is planned");
        check(PersonServiceTest.free(play.phone), "its key is free");
        play.types();
        play.lets(0);
        play.isIn();
    }

    private static void neverBegins() {
        Play play = new Play(1);
        Heard heard = new Heard();
        play.phone.service.join(play.old[0].number(), null, false, heard);
        play.phone.service.joinCancel();
        play.world.later(MINUTE);
        heard.good();
        equal(0, play.old[0].talks.size(), "requests");
        equal(null, play.phone.view().get("joining"), "a request");
        play.types();
        play.lets(0);
        play.isIn();
    }

    private static void offline() {
        Play play = new Play(1);
        play.old[0].near = true;
        play.phone.server = Says.AWAY;
        play.types();
        equal(null, play.joining().get("digits"), "digits");
        play.world.later(MINUTE);
        equal("offline", play.stop(), "it says so");
        play.isOut("ask");
        play.phone.server = Says.YES;
        play.types();
        play.lets(0);
        play.isIn();
    }

    private static void goesOff() {
        for (boolean restart : new boolean[] { false, true }) {
            Play play = new Play(1).types();
            PlayedOld office = play.old[0];
            office.losesList = true;
            office.atServer = false;
            play.lets(0);
            String key = play.old[0].last().proven.peer;
            check(!play.phone.is().equals("in"), "no list came");
            play.world.later(HOUR);
            check(!play.phone.is().equals("in"), "still none");
            if (restart) play.stopped();
            office.atServer = true;
            if (!restart) play.phone.service.wake();
            play.world.later(MINUTE);
            play.isIn();
            equal(key, play.phone.me(), "the key it was let in with");
            equal(2, play.in(0).size(), "it is listed once");
        }
    }

    private static void neverCame() {
        for (boolean restart : new boolean[] { false, true }) {
            Play play = new Play(1).types();
            play.old[0].holdsJoin = true;
            play.lets(0);
            if (restart) play.restarted();
            play.world.later(2 * MINUTE);
            equal("late", play.stop(), "it says so");
            play.isOut("ask");
            play.old[0].holdsJoin = false;
            play.types();
            play.lets(0);
            play.isIn();
            equal(2, play.in(0).size(), "it is listed once");
        }
    }

    private static void shut() {
        Play play = new Play(1).types();
        play.old[0].losesList = true;
        play.old[0].atServer = false;
        play.lets(0);
        String key = play.old[0].last().proven.peer;
        play.phone.phone.seal.busy = true;
        play.old[0].atServer = true;
        play.stopped();
        play.world.later(2 * MINUTE);
        check(!play.phone.is().equals("in"), "its key does not open");
        play.phone.phone.seal.busy = false;
        play.world.later(2 * MINUTE);
        play.isIn();
        equal(key, play.phone.me(), "the same key");
        equal(2, play.in(0).size(), "it is listed once");
    }

    private static void fullDisk() {
        Play play = new Play(1).types();
        play.phone.phone.disk.full = true;
        play.lets(0);
        equal("late", play.stop(), "it says that it did not work");
        check(!play.heard(0, "end"), "no digits are looked at while a wrong try could not be written down");
        play.world.later(MINUTE);
        play.isOut("ask");
        play.phone.phone.disk.full = false;
        play.types();
        play.lets(0);
        play.isIn();
    }

    private static void fullForTheWord() {
        Play play = new Play(1).types();
        play.phone.phone.disk.stuck = PersonRecord.FILE;
        play.lets(0);
        check(play.heard(0, "end"), "the digits were right");
        check(!play.heard(0, "join"), "a word that is not written stays here");
        equal("cancelled", play.old[0].last().end, "the other device does not wait for it");
        equal("late", play.stop(), "it says that it did not work");
        play.world.later(MINUTE);
        play.isOut("ask");
        play.phone.phone.disk.stuck = null;
        play.types();
        play.lets(0);
        play.isIn();
    }

    private static void killed() {
        int kills = atEveryStep(() -> new Play(1), false, play -> {
            String is = play.phone.is();
            check(is.equals("ask") || is.equals("in"), "it asks, or it is in: " + is);
            if (is.equals("ask")) { play.types(); play.lets(0); }
            play.world.later(MINUTE);
            play.isIn();
            equal(2, play.in(0).size(), "it is listed once");
        });
        check(kills >= 6, "steps tried: " + kills);
    }

    /** A join from its press to the list, killed at every writing step. */
    private static int atEveryStep(Supplier<Play> begins, boolean instead, Consumer<Play> then) {
        int kills = 0;
        for (Phone.When when : Phone.When.values()) {
            for (int at = 0; ; at++) {
                Play play = begins.get();
                play.phone.phone.killAt(at, when);
                boolean dead = false;
                try { play.types(instead); play.lets(0); play.world.later(20 * SECOND); } catch (Phone.Killed now) { dead = true; }
                if (!dead) { play.isIn(); break; }
                kills++;
                play.restarted();
                play.world.later(MINUTE);
                try { then.accept(play); } catch (AssertionError wrong) { throw new AssertionError("killed " + when + " step " + at + ": " + wrong.getMessage(), wrong); }
            }
        }
        return kills;
    }

    private static void introduced() {
        Play play = new Play(2).types();
        play.lets(0);
        equal(2, play.in(1).size(), "the other one was not there when it came in");
        play.world.later(5 * MINUTE);
        equal("unknown", play.old[1].again.get(0), "at first");
        check(play.old[1].again.contains("list"), "then it has seen the way");
        equal(set(play.old[0].me(), play.old[1].me(), play.phone.me()), play.in(1), "whom the other one knows now");
        play.isIn();
    }

    private static void throughRemoved() {
        Play play = new Play(2);
        PlayedOld out = play.old[1], other = play.old[0];
        takesOut(other, out.me());
        other.atServer = false;
        play.types();
        play.lets(1);
        equal("in", play.phone.is(), "nobody knows better yet");
        // The played desk only answers join requests. This is now a conversation between two members.
        play.world.places.devices.clear(); // from here on the server routes between the running services
        other.phone.start();
        Home study = play.world.home("Study", other.phone).start();
        equal("in", study.is(), "the device with the newer list is back");
        play.world.later(HOUR);
        equal("out", play.phone.is(), "the phone");
        equal(set(study.me()), study.in(), "whom the other one knows");
    }

    // ------------------------------------------------------------------ what stands goes on

    private static void lines() {
        Play play = Play.moves();
        Home phone = play.phone, laptop = play.laptop;
        String root = phone.root(), me = phone.me(), own = PersonProof.numberOf(PersonProof.longOf(root));
        int lines = play.world.wires.size();
        Heard.of(play.world, answer -> phone.service.join(play.old[0].number(), null, false, answer)).bad();
        Heard.of(play.world, answer -> phone.service.join(own, null, true, answer)).bad();
        stands(play, root, lines, "refused");
        play.types(true);
        play.digits();
        stands(play, root, lines, "while it asks");
        play.wrong(0);
        stands(play, root, lines, "after wrong digits");
        play.types(true);
        phone.service.joinCancel();
        play.world.later(SECOND);
        stands(play, root, lines, "after a cancel");
        play.types(true);
        play.old[0].last().declines();
        play.world.later(SECOND);
        equal("declined", play.stop(), "the person said no");
        stands(play, root, lines, "after a no");
        play.types(true);
        play.lets(0);
        play.world.later(10 * SECOND);
        play.isIn();
        check(!laptop.in().contains(me), "the laptop heard that it left");
        equal("in", laptop.is(), "the laptop");
        equal(root, laptop.root(), "the My ID of the laptop");
    }

    private static void stands(Play play, String root, int lines, String when) {
        equal("in", play.phone.is(), when);
        equal(root, play.phone.root(), when + ": its My ID");
        PersonServiceTest.met(play.phone, play.laptop);
        equal(lines, play.world.wires.size(), when + ": lines so far");
    }

    private static void killedInstead() {
        String[] was = new String[2];
        int kills = atEveryStep(() -> {
            Play play = Play.moves();
            was[0] = play.phone.root();
            was[1] = play.phone.me();
            return play;
        }, true, play -> {
            String is = play.phone.is();
            check(is.equals("in") || is.equals("left"), "it is in, or it left: " + is);
            if (is.equals("left") || was[0].equals(play.phone.root())) { play.types(is.equals("in")); play.lets(0); }
            play.world.later(10 * MINUTE);
            play.isIn();
            equal(2, play.in(0).size(), "it is listed once");
            check(!play.laptop.in().contains(was[1]), "the laptop knows that it left");
            equal("in", play.laptop.is(), "the laptop");
        });
        check(kills >= 9, "steps tried: " + kills);
    }

    /** The phone is in no My ID and says so, also after a restart; then the next request brings it in. */
    private static void left(Play play, String stop) {
        play.isOut("left");
        equal(stop, play.stop(), "it says why");
        play.stopped();
        play.world.later(MINUTE);
        play.isOut("left");
        play.types();
        play.lets(0);
        play.isIn();
        equal(2, play.in(0).size(), "it is listed once");
    }

    private static void late() {
        Play play = Play.moves();
        play.types(true);
        play.world.end(play.laptop, play.phone).slow = HOUR;
        play.old[0].last().types(play.digits());
        play.world.later(500);
        play.phone.wrong += 2 * MINUTE; // it slept while it waited for the laptop
        play.world.later(20 * SECOND);
        check(!play.heard(0, "join"), "the last word came too late to go out");
        left(play, "late");

        // Its last word was written, and the other device did not get it.
        play = Play.moves();
        play.old[0].holdsJoin = true;
        play.types(true);
        play.lets(0);
        play.world.later(10 * SECOND);
        play.restarted();
        play.world.later(MINUTE);
        play.old[0].holdsJoin = false;
        left(play, "late");
    }

    private static void nobody() {
        Play play = Play.moves();
        play.types(true);
        play.old[0].losesList = true;
        play.old[0].atServer = false;
        play.lets(0);
        play.world.later(20 * MINUTE);
        equal("left", play.phone.is(), "the phone");
        equal("nobody", play.stop(), "it says why");
        play.stopped();
        play.world.later(20 * MINUTE);
        equal("left", play.phone.is(), "after a restart");
        equal("nobody", play.stop(), "it says why after a restart");
        play.old[0].atServer = true;
        play.says(play.phone.service::joinAgain);
        play.world.later(MINUTE);
        play.isIn();
        equal(2, play.in(0).size(), "it is listed once");
    }

    private static void takenOut() {
        Play play = Play.moves();
        PlayedOld office = play.old[0];
        play.types(true);
        office.losesList = true;
        office.atServer = false;
        play.lets(0);
        play.world.later(10 * SECOND);
        takesOut(office, office.last().proven.peer);
        office.atServer = true;
        office.losesList = false;
        play.world.later(10 * MINUTE);
        left(play, "removed");
    }

    private static void newKey() {
        for (boolean copied : new boolean[] { false, true }) {
            Play play = Play.moves();
            String me = play.phone.me();
            play.phone.service.stop();
            if (copied) play.phone.phone.seal.forget(); else play.phone.phone.seal.shuts();
            play.restarted();
            Play now = play;
            Heard.of(play.world, answer -> now.phone.service.join(now.old[0].number(), null, false, answer)).bad();
            play.types(true);
            play.lets(0);
            play.world.later(MINUTE);
            play.isIn();
            check(!me.equals(play.phone.me()), "a new key");
            equal(2, play.in(0).size(), "it is listed once");
            equal("in", play.laptop.is(), "the laptop");
            play.phone.phone.seal.opens();
            play.stopped();
            play.isIn();
        }
    }

    /** As on the PC it tells its old My ID while it leaves, and only the devices it has a line with then. After that its key there is gone. */
    private static void wasOff() {
        Phone[] mine = PersonServiceTest.together(2);
        Play play = new Play(1, mine[1], null);
        String me = play.phone.me();
        play.types(true);
        play.lets(0);
        play.world.later(MINUTE);
        play.isIn();
        Home laptop = play.world.home("Laptop", mine[0]).start();
        play.world.later(HOUR);
        check(laptop.in().contains(me), "nobody told the laptop");
        laptop.remove(me).good();
        equal(set(laptop.me()), laptop.in(), "taken out there");
        play.world.later(HOUR);
        equal("in", laptop.is(), "the laptop");
        play.isIn();
    }
}
