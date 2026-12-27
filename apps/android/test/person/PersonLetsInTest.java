// Owns: whole phones that let a new device in – over the meeting server, in the own network and by both ways, typed and scanned; the door of the own
// network as a guest finds it; and a phone whose app ends at each writing step of letting one in.
// Never: the rules of the desk one by one (PersonDeskTest), those of the new device (PersonJoinTest), real sockets (PersonNearTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.Says;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;

public class PersonLetsInTest {
    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;
    private static final String GUEST = "192.168.1.77";

    private enum Way {
        SERVER("over the server"), NEAR("in the own network, without the server"), BOTH("by both ways");
        final String by;
        Way(String by) { this.by = by; }
    }

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        for (Way way : Way.values()) {
            if (way == Way.NEAR) tests.put("typed " + way.by + ": no digits without the server", PersonLetsInTest::offline);
            else tests.put("typed " + way.by + ": both are in one My ID", () -> comesIn(way, false));
            tests.put("scanned " + way.by + ": both are in one My ID", () -> comesIn(way, true));
            tests.put("other digits " + way.by + ": it stays outside, and comes in with its next request", () -> wrong(way));
            tests.put("nobody knows it " + way.by + ": every request ends, and there is one missed request", () -> declined(way));
            tests.put("the new device takes it back " + way.by + ": nobody asks any more", () -> cancelled(way));
        }
        tests.put("the other devices of the person know the new one, and have a line to it", PersonLetsInTest::known);
        tests.put("digits count only from this screen, two of them, for the entry that is open", PersonLetsInTest::typed);
        tests.put("the code on the screen: none without a number, and another value each time", PersonLetsInTest::code);
        tests.put("in the own network the right number hears which device this is, and another one hears nothing", PersonLetsInTest::door);
        tests.put("the own network hears nothing before the server said yes to the number", PersonLetsInTest::noNumber);
        tests.put("who comes over the own network with the digits gets the list", PersonLetsInTest::nearIn);
        tests.put("one line brings one request", PersonLetsInTest::oneRequest);
        tests.put("a line ends that says something else, or nothing, and with its request", PersonLetsInTest::lineEnds);
        tests.put("a line has an end, whatever is said on it", PersonLetsInTest::life);
        tests.put("so many lines at once from one address, and one from another still finds the door open", PersonLetsInTest::knocks);
        tests.put("a phone that is taken out while somebody waits: the request ends, the others stay together", PersonLetsInTest::takenOut);
        tests.put("a new My ID in the place of the present one: who waits for the old one is sent away", PersonLetsInTest::instead);
        tests.put("the app ends at each step of letting one in: it is in once, or it can ask again", PersonLetsInTest::killed);
        Map<String, PersonLineTest.Case> cases = new LinkedHashMap<>();
        for (Map.Entry<String, Runnable> one : tests.entrySet()) cases.put(one.getKey(), any -> one.getValue().run());
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("lets in", own, one -> cases.get(PersonLineTest.text(one, "name")).run(one));
        PersonLineTest.ended("person lets in");
    }

    // ------------------------------------------------------------------ two whole phones

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static int missed(Home home) {
        byte[] file = home.phone.disk.files.get(Tries.FILE);
        return file == null ? 0 : ((Number) Json.object(new String(file, StandardCharsets.UTF_8)).get("missed")).intValue();
    }

    /** The office is in and has its number, the laptop is new. */
    private static final class Pair {
        final World world;
        final Home laptop;
        final Way way;
        Home office;

        Pair(Way way) {
            this.way = way;
            Home[] homes = PersonServiceTest.run(PersonServiceTest.together(1)[0], new Phone());
            office = homes[0];
            laptop = homes[1];
            world = office.world;
            world.later(MINUTE);
            if (way == Way.SERVER) office.alone = laptop.alone = true;
            if (way != Way.NEAR) return;
            office.service.stop();
            office = world.again(office);
            office.server = Says.AWAY;
            laptop.server = Says.AWAY;
            office.start();
            world.later(MINUTE);
        }

        String number() {
            Object number = office.view().get("number");
            check(number != null, "the office has its number");
            return (String) number;
        }

        Pair asks(boolean scanned) {
            String number = scanned ? null : number(), url = scanned ? office.service.openCode() : null;
            equal(Json.map("ok", true), Heard.of(world, answer -> laptop.service.join(number, url, false, answer)).good(), "pressed");
            world.later(5 * SECOND);
            return this;
        }

        /** What stands on the laptop, for the page that shows the digits. */
        Map<String, Object> joining() {
            Map<String, Object> joining = cast(laptop.page().get("joining"));
            return joining == null ? Json.map() : joining;
        }
        String digits() {
            Object digits = joining().get("digits");
            check(digits != null, "no digits stand on the laptop, stop " + joining().get("stop"));
            return (String) digits;
        }
        /** Null: nobody asks. */
        Map<String, Object> asking() { return cast(office.view().get("asking")); }

        Map<String, Object> types(String digits) {
            Heard heard = office.enter(digits);
            world.later(2 * SECOND);
            return heard.good();
        }

        void isIn() {
            equal("in", laptop.is(), "the laptop");
            equal(office.root(), laptop.root(), "one My ID");
            equal(PersonServiceTest.set(office.me(), laptop.me()), office.in(), "whom the office knows");
            equal(office.in(), laptop.in(), "whom the laptop knows");
            equal(null, asking(), "somebody still asks");
            equal(null, joining().get("stop"), "a stop");
            equal(null, joining().get("digits"), "its digits still stand");
            world.later(MINUTE);
            if (way != Way.SERVER) PersonServiceTest.met(office, laptop);
            check(Json.write(office.view().get("devices")).contains("\"Laptop\""), "the office knows its name");
            equal("in", laptop.is(), "a minute later");
        }

        void isOut() {
            equal("ask", laptop.is(), "the laptop");
            equal(PersonServiceTest.set(office.me()), office.in(), "whom the office knows");
            equal(null, asking(), "somebody still asks");
        }
    }

    private static String other(String digits) { return String.format(Locale.ROOT, "%02d", (Integer.parseInt(digits) + 1) % 100); }

    private static void comesIn(Way way, boolean scanned) {
        Pair pair = new Pair(way);
        int before = pair.office.changes;
        pair.asks(scanned);
        String digits = pair.digits();
        Map<String, Object> elsewhere = cast(pair.laptop.view().get("joining"));
        equal(null, elsewhere.get("digits"), "the digits on another page");
        check(elsewhere.get("until") != null, "how long they stand");
        check(pair.office.changes > before, "the pages of the office hear of it");
        Map<String, Object> asking = pair.asking();
        check(asking != null, "nobody asks");
        TreeSet<String> says = PersonServiceTest.set("count", "kind", "until");
        if (scanned) says.add("scanned");
        equal(says, new TreeSet<>(asking.keySet()), "what every page of the office hears");
        equal(1, ((Number) asking.get("count")).intValue(), "how many ask");
        equal("phone", asking.get("kind"), "what asks");
        Map<String, Object> page = pair.office.page();
        equal(PersonServiceTest.set("group"), new TreeSet<>(cast(cast(page.get("asking")).get("entry")).keySet()), "what the page hears where the digits are typed");
        check(!Json.write(page).contains("Laptop"), "its name, before it proved anything");
        equal(Json.map("ok", true, "device", "Laptop"), pair.types(digits), "the answer");
        pair.isIn();
    }

    private static void offline() {
        Pair pair = new Pair(Way.NEAR).asks(false);
        equal(null, pair.joining().get("digits"), "no digits yet");
        pair.isOut();
        pair.world.later(MINUTE);
        equal(null, pair.joining().get("digits"), "no digits without a server answer");
        equal(0, missed(pair.office), "no missed request");
        pair.isOut();
    }

    private static void wrong(Way way) {
        Pair pair = new Pair(way).asks(way == Way.NEAR);
        equal(Json.map("no", "no-match"), pair.types(other(pair.digits())), "the answer");
        equal("no-match", pair.joining().get("stop"), "what the laptop shows");
        equal(1, missed(pair.office), "tries that are counted");
        pair.isOut();
        if (way == Way.NEAR) pair.asks(true); // the scan that was tried is spent
        else {
            equal(Json.map("ok", true), Heard.of(pair.world, pair.laptop.service::joinAgain).good(), "pressed again");
            pair.world.later(5 * SECOND);
        }
        equal(Json.map("ok", true, "device", "Laptop"), pair.types(pair.digits()), "the next answer");
        pair.isIn();
    }

    private static void declined(Way way) {
        Pair pair = new Pair(way).asks(way == Way.NEAR);
        pair.digits();
        pair.office.service.decline();
        pair.world.later(2 * SECOND);
        equal("declined", pair.joining().get("stop"), "what the laptop shows");
        equal(1, missed(pair.office), "one missed request");
        pair.isOut();
    }

    private static void cancelled(Way way) {
        Pair pair = new Pair(way).asks(way == Way.NEAR);
        check(pair.asking() != null, "it asks");
        pair.laptop.service.joinCancel();
        pair.world.later(2 * SECOND);
        equal(Json.map(), pair.joining(), "what the laptop shows");
        equal(1, missed(pair.office), "one missed request");
        pair.isOut();
    }

    private static void known() {
        Phone[] two = PersonServiceTest.together(2);
        Home[] homes = PersonServiceTest.run(two[0], two[1], new Phone());
        Home office = homes[0], laptop = homes[1], tablet = homes[2];
        World world = office.world;
        world.later(MINUTE);
        String number = (String) office.view().get("number");
        Heard.of(world, answer -> tablet.service.join(number, null, false, answer)).good();
        world.later(5 * SECOND);
        check(office.view().get("asking") != null && laptop.view().get("asking") != null, "both hear that somebody asks");
        Heard heard = laptop.enter((String) cast(tablet.page().get("joining")).get("digits"));
        world.later(5 * SECOND);
        equal(Json.map("ok", true, "device", "Tablet"), heard.good(), "the answer");
        equal(null, office.view().get("asking"), "somebody still asks the other one");
        TreeSet<String> all = PersonServiceTest.set(office.me(), laptop.me(), tablet.me());
        for (Home home : homes) equal(all, home.in(), "whom the " + home.name + " knows");
        world.later(MINUTE);
        PersonServiceTest.met(homes);
    }

    private static void typed() {
        Pair pair = new Pair(Way.SERVER).asks(false);
        Home office = pair.office;
        String digits = pair.digits();
        equal("forbidden", Heard.of(pair.world, answer -> office.service.enter(digits, null, false, answer)).bad(), "digits from elsewhere");
        for (String text : new String[] { "", "1", "123", "ab", "4 2", "\uff14\uff12", null }) equal("bad_request", office.enter(text).bad(), "no two digits");
        equal(Json.map("no", "none"), Heard.of(pair.world, answer -> office.service.enter(digits, "another", true, answer)).good(), "another entry");
        equal(0, missed(office), "tries that are counted");
        equal(1, ((Number) pair.asking().get("count")).intValue(), "it still asks");
        equal(Json.map("ok", true, "device", "Laptop"), pair.types(" " + digits + " "), "the answer");
        pair.isIn();
    }

    private static void code() {
        World world = new World();
        Home phone = world.home("Phone", new Phone()).start();
        equal(null, phone.service.openCode(), "a code of a phone without a My ID");
        phone.server = Says.AWAY;
        phone.first(false).good();
        world.later(MINUTE);
        equal(null, phone.service.openCode(), "a code without a number");
        phone.server = Says.YES;
        world.later(5 * MINUTE);
        String one = phone.service.openCode(), two = phone.service.openCode();
        check(one != null && two != null, "a code");
        check(!one.equals(two), "the same value twice");
        phone.service.codeClosed();
    }

    // ------------------------------------------------------------------ the door in the own network

    /** Somebody at `from` with a line to the phone. */
    private static final class Guest implements Pipe.Listener {
        final Home home;
        final Pipe pipe;
        final List<Map<String, Object>> heard = new ArrayList<>();
        boolean closed;
        PlayedNew.Asks one;

        private Guest(Home home, Pipe pipe) {
            this.home = home;
            this.pipe = pipe;
            pipe.listen(this);
            home.world.time.until(home.world.time.at);
        }
        /** Null: the door stays shut. */
        static Guest at(Home home, String number, String from) {
            Pipe pipe = home.opens(NearAskWords.path(number, NearWords.newNonce(Crypto::random)), from);
            return pipe == null ? null : new Guest(home, pipe);
        }

        @Override public void message(byte[] data, boolean text) {
            Map<String, Object> word = Json.object(new String(data, StandardCharsets.UTF_8));
            heard.add(word);
            if (one == null) return;
            if ("say".equals(word.get("t"))) one.there.say((String) word.get("c"));
            if ("end".equals(word.get("t"))) one.there.end((String) word.get("code"));
        }
        @Override public void closed() { closed = true; }

        Map<String, Object> entry() { return cast(((List<?>) heard.get(0).get("entries")).get(0)); }

        PlayedNew.Asks asks(PlayedNew who) {
            one = who.asks((String) entry().get("pub"), (String) entry().get("box"), false);
            one.there.hear(new JoinTalk.Ear() {
                @Override public void word(String word) { says(Json.map("t", "say", "c", word)); }
                @Override public void end(String code) { says(code == null ? Json.map("t", "end") : Json.map("t", "end", "code", code)); }
            });
            asks();
            return one;
        }
        /** Its request, as it is. */
        void asks() {
            says(Json.map("t", "ask", "e", one.e, "c", one.c));
            home.world.time.until(home.world.time.at);
        }
        void says(Map<String, Object> word) { pipe.sendText(Json.write(word)); }
    }

    private static Home office() {
        Home office = PersonServiceTest.run(PersonServiceTest.together(1))[0];
        office.world.later(MINUTE);
        return office;
    }
    private static String number(Home home) { return PersonProof.numberOf(PersonProof.longOf(home.root())); }
    private static PlayedNew shelf(Home home) { return new PlayedNew("Shelf", home.root(), "42", null, home.world.time::post); }

    /** Did it answer somebody who asks for this number? */
    private static boolean answers(Home home, String number) {
        home.answered.clear();
        home.room.hears.message(NearAskWords.who(number, NearWords.newNonce(Crypto::random)), GUEST, 40_000);
        home.world.time.until(home.world.time.at);
        return home.answered.contains(GUEST);
    }

    private static void door() {
        Home office = office();
        String number = number(office), another = number(office());
        check(answers(office, number), "it says that it is here");
        check(!answers(office, another), "it answers another number");
        equal(null, Guest.at(office, another, GUEST), "a line for another number");
        Guest guest = Guest.at(office, number, GUEST);
        check(guest != null, "a line for its number");
        equal(1, guest.heard.size(), "words before anybody asked");
        equal(PersonServiceTest.set("root", "entries"), new TreeSet<>(guest.heard.get(0).keySet()), "what it says");
        equal(office.root(), guest.heard.get(0).get("root"), "its My ID");
        equal(1, ((List<?>) guest.heard.get(0).get("entries")).size(), "it speaks for itself alone");
        equal(PersonServiceTest.set("pub", "links", "box", "boxSig"), new TreeSet<>(guest.entry().keySet()), "what it says of itself");
        equal(office.me(), guest.entry().get("pub"), "its key");
        equal(null, office.view().get("asking"), "a line alone asks nothing");
    }

    private static void noNumber() {
        World world = new World();
        Home office = world.home("Office", new Phone());
        office.server = Says.AWAY;
        office.start();
        office.first(false).good();
        world.later(MINUTE);
        check(!answers(office, number(office)), "it answers");
        equal(null, Guest.at(office, number(office), GUEST), "a line");
        office.server = Says.YES;
        world.later(5 * MINUTE);
        equal(number(office), office.view().get("number"), "its number");
        check(answers(office, number(office)), "it answers now");
        check(Guest.at(office, number(office), GUEST) != null, "and opens");
    }

    private static void nearIn() {
        Home office = office();
        PlayedNew shelf = shelf(office);
        Guest guest = Guest.at(office, number(office), GUEST);
        PlayedNew.Asks one = guest.asks(shelf);
        check(office.view().get("asking") != null, "it asks");
        Heard heard = office.enter("42");
        check(one.proven != null, "both sides know the digits");
        one.joins();
        office.world.time.until(office.world.time.at);
        equal(Json.map("ok", true, "device", "Shelf"), heard.good(), "the answer");
        equal(Speaker.Joined.IN, one.takes(), "it takes the list");
        equal(PersonServiceTest.set(office.me(), shelf.key), office.in(), "whom the office knows");
        office.world.later(SECOND);
        check(guest.closed, "its line ends");
    }

    private static void oneRequest() {
        Home office = office();
        Guest guest = Guest.at(office, number(office), GUEST);
        guest.asks(shelf(office));
        check(office.view().get("asking") != null, "it asks");
        guest.asks();
        office.world.later(SECOND);
        check(guest.closed, "its line ends");
        equal(null, office.view().get("asking"), "and its request with it");
    }

    private static void lineEnds() {
        Home office = office();
        for (String text : new String[] { "hello", "{}", "{\"t\":\"ask\"}", "{\"t\":\"ask\",\"c\":\"x\"}", "[]" }) {
            Guest guest = Guest.at(office, number(office), GUEST);
            guest.pipe.sendText(text);
            office.world.time.until(office.world.time.at);
            check(guest.closed, "a line that says " + text);
        }
        Guest silent = Guest.at(office, number(office), GUEST);
        office.world.later(NearAsk.FIRST_MS - 1);
        check(!silent.closed, "it has its time");
        office.world.later(2);
        check(silent.closed, "and no more");
        Guest guest = Guest.at(office, number(office), GUEST);
        PlayedNew.Asks one = guest.asks(shelf(office));
        office.world.later(JoinWords.OPEN_MS - SECOND);
        check(!guest.closed && one.end == null && office.view().get("asking") != null, "its request waits");
        office.world.later(2 * SECOND);
        check(guest.closed && one.end != null, "the line ends with its request");
        equal(null, office.view().get("asking"), "nobody asks");
    }

    private static void life() {
        Time time = new Time(1_000);
        Time.End[] both = time.pipe();
        NearAsked.hear(both[1], Json.map("root", "r"), time, (talk, e, c) -> {});
        both[0].sendText(Json.write(Json.map("t", "ask", "e", "e", "c", "c")));
        time.until(time.at + NearAsked.LIFE_MS - 1);
        both[0].sendText(Json.write(Json.map("t", "say", "c", "still here")));
        time.settle();
        check(!both[0].isClosed(), "it has its time");
        time.until(time.at + 1);
        check(both[0].isClosed(), "and no more");
        equal(0, time.waiting(), "timers");
    }

    private static void knocks() {
        Pair pair = new Pair(Way.SERVER).asks(false);
        Home office = pair.office;
        for (int i = 0; i < 20; i++) {
            Guest guest = Guest.at(office, pair.number(), GUEST);
            check(guest != null, "line " + (i + 1));
            guest.pipe.close(1000);
            pair.world.time.settle();
        }
        equal(null, pair.asking().get("full"), "somebody was sent away");
        equal(null, Guest.at(office, pair.number(), GUEST), "one more line at once");
        equal(null, pair.asking().get("full"), "a local refusal does not fill the server places");
        check(Guest.at(office, pair.number(), "192.168.1.78") != null, "a line from another address");
        pair.types(pair.digits());
        pair.isIn();
    }

    // ------------------------------------------------------------------ what ends a request from this side

    private static void takenOut() {
        Home[] homes = PersonServiceTest.meet(3);
        Home office = homes[0], laptop = homes[1], tablet = homes[2];
        World world = office.world;
        world.later(MINUTE);
        PlayedNew.Asks one = world.meeting.knocks(shelf(office), office.me(), false);
        world.later(SECOND);
        check(office.view().get("asking") != null, "somebody asks");
        List<String> keep = Collections.singletonList(tablet.me());
        equal(Json.map("no", "changed"), laptop.remove(office).good(), "the tablet needs a decision");
        equal(Json.map("ok", true), Heard.of(world, answer -> laptop.service.remove(office.me(), keep, keep, answer)).good(), "the person keeps the tablet");
        world.later(2 * SECOND);
        equal("out", office.is(), "the office");
        check(one.end != null, "the request ends");
        equal(null, office.view().get("asking"), "nobody asks");
        equal(Json.map("no", "none"), office.enter("42").good(), "digits typed now");
        equal(PersonServiceTest.set(laptop.me(), tablet.me()), laptop.in(), "whom the laptop knows");
        PersonServiceTest.met(laptop, tablet);
    }

    private static void instead() {
        Home office = office();
        String old = office.root();
        PlayedNew.Asks one = office.world.meeting.knocks(shelf(office), office.me(), false);
        office.world.later(SECOND);
        check(office.view().get("asking") != null, "somebody asks");
        PersonServiceTest.later(office, office.first(true)).good();
        check(!old.equals(office.root()), "another My ID");
        check(one.end != null, "the request ends");
        equal(null, office.view().get("asking"), "nobody asks");
        equal(Json.map("no", "none"), office.enter("42").good(), "digits typed now");
        equal(PersonServiceTest.set(office.me()), office.in(), "whom it knows");
    }

    private static void killed() {
        int kills = 0;
        for (Phone.When when : Phone.When.values()) {
            for (int at = 0; killedAt(at, when); at++) kills++;
        }
        check(kills >= 6, "steps tried: " + kills);
    }

    /** False: there is no such step. */
    private static boolean killedAt(int at, Phone.When when) {
        Home office = office();
        World[] now = { office.world };
        PlayedNew shelf = new PlayedNew("Shelf", office.root(), "42", null, work -> now[0].time.post(work));
        PlayedNew.Asks one = office.world.meeting.knocks(shelf, office.me(), false);
        office.world.later(SECOND);
        Heard heard = new Heard();
        boolean dead = false;
        office.phone.killAt(at, when);
        try {
            office.service.enter("42", null, true, heard);
            office.world.later(SECOND);
            one.joins();
            office.world.later(SECOND);
        } catch (Phone.Killed end) { dead = true; }
        if (!dead) return false;
        boolean told = one.list() != null || heard.is != null && Boolean.TRUE.equals(heard.is.get("ok"));
        World next = new World();
        next.time.at = office.world.time.at;
        now[0] = next;
        Home again = next.home("Office", PersonServiceTest.restarted(office)).start();
        next.later(MINUTE);
        String where = "killed " + when + " step " + at + ": ";
        equal("in", again.is(), where + "the office");
        int entries = 0;
        for (Entry entry : again.look().list.entries) if (entry.kind == Entry.Kind.ADD && entry.key.equals(shelf.key)) entries++;
        check(entries <= 1, where + "it stands in the list more than once");
        check(entries == 1 || !told, where + "it was told that it is in, and is not");
        if (entries == 1) {
            PlayedNew.Asks more = next.meeting.wantsList(shelf, again.me());
            next.later(SECOND);
            check(more.list() != null, where + "it gets the list once more, end " + more.end);
            equal(Speaker.Joined.IN, more.takes(), where + "it takes the list");
        } else {
            PlayedNew.Asks more = next.meeting.knocks(shelf(again), again.me(), false);
            next.later(SECOND);
            Heard then = again.enter("42");
            check(more.proven != null, where + "it can ask again, end " + more.end);
            more.joins();
            next.later(SECOND);
            equal(true, then.good().get("ok"), where + "the answer");
            equal(Speaker.Joined.IN, more.takes(), where + "it takes the list");
        }
        equal(2, again.in().size(), where + "whom the office knows");
        return true;
    }
}
