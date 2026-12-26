// The answer to a leaving (My ID): a phone that is in says to a device that left by itself that this is known here, as its last word on
// that line, and waits until the other one closes it. A phone that left notes who said so and closes the line. As the PC's links.test.ts.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonLineTest.entries;
import static com.teydralab.autark.android.person.PersonLineTest.pub;
import static com.teydralab.autark.android.person.PersonLineTest.seed;

import com.teydralab.autark.android.person.PersonLinksTest.Device;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PeerChannel;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public final class PersonAnswerTest {
    private static final List<String> NONE = Collections.emptyList();
    private static final String ANSWER = "have, left: true";

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("a device that left hears that this is known, whatever else this phone holds; the line stands until it closes it, ten seconds at most", PersonAnswerTest::known);
        tests.put("it closes the line: done at once", PersonAnswerTest::closed);
        tests.put("after that word nothing more is told there, and nothing it says counts", PersonAnswerTest::nothingMore);
        tests.put("it hears it on a line that stands when another device brought the news", PersonAnswerTest::standing);
        tests.put("a phone that left notes who knows it, and closes that line itself", PersonAnswerTest::closesItself);
        tests.put("the mark says nothing to a phone that is in: it tells its list again and notes nothing", PersonAnswerTest::notForMe);
        tests.put("one that left has a place at the meeting server only while one is free", PersonAnswerTest::places);
        tests.put("one that left and was taken out as well hears its removal and nothing else", PersonAnswerTest::takenOut);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("answer", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person answer");
    }

    /** A device of this person that opens one line; what is said there the test sends and reads. */
    private static final class Hand {
        final List<String> heard = new ArrayList<>();
        PeerChannel channel;
        boolean closed;

        Hand(Device to, String name) {
            Time.End[] pipe = to.time.pipe();
            to.links.answer(pipe[1], "192.168.1.9", proven -> {});
            PeerChannel.dial(pipe[0], DeviceKey.of(seed(name)), "my-id", Crypto.fromB64url(to.phone.me()), new PeerChannel.Done() {
                @Override public void open(PeerChannel open) {
                    channel = open;
                    open.listen(new PeerChannel.Listener() {
                        @Override public void message(Map<String, Object> message) {
                            heard.add(message.get("t") + (message.containsKey("left") ? ", left: " + message.get("left") : ""));
                        }
                        @Override public void closed() { closed = true; }
                    });
                }
                @Override public void failed() { closed = true; }
            });
            to.time.until(to.time.at + 100);
        }

        void lists(List<Entry> list) { channel.send(Json.map("t", "list", "v", 1, "list", Phone.values(list))); }
        String last() { return heard.get(heard.size() - 1); }
    }

    /** The office holds a tablet the laptop never heard of, so their lists stay different ones. The laptop left while nobody was there. */
    private static final class Left {
        final Time time = new Time(1_800_000_000_000L);
        final Device office = new Device(time, "A", entries(Arrays.asList(0.0, 1.0)));
        final List<Entry> leaving;

        Left() {
            lets(office.phone, "C");
            Phone laptop = phone("B", entries(Arrays.asList(0.0, 1.0)));
            laptop.speaker.leave();
            check(Whom.of(laptop.store.look(), new Notes(laptop.disk).read(), laptop.clock).left.isEmpty(), "it names nobody but itself, and that is no other");
            leaving = laptop.speaker.give(pub("A")).list;
        }

        /** The laptop says so on a new line. */
        Hand told() {
            Hand line = new Hand(office, "B");
            line.lists(leaving);
            passes(100);
            check(!in("B"), "the office knows it");
            return line;
        }
        boolean in(String name) { return office.phone.store.look().list.standing().in.contains(pub(name)); }
        void passes(long ms) { time.until(time.at + ms); }
    }

    private static Phone phone(String name, List<Entry> list) {
        Phone phone = new Phone();
        PersonLineTest.holds(phone, name, list, phone.clock - Phone.DAY);
        phone.speak();
        return phone;
    }

    private static void lets(Phone by, String next) {
        String join = People.joinOf(next);
        String yes = Crypto.b64url(Crypto.sign(seed(next), Crypto.utf8(Entry.joinText(by.root(), by.me(), pub(next), join))));
        check(by.speaker.letIn(pub(next), join, yes).entry != null, next + " is in");
    }

    private static List<String> pins(Device device) {
        List<String> pubs = new ArrayList<>();
        for (Whom.Pin pin : device.links.pins()) pubs.add(pin.pub);
        return pubs;
    }

    private static List<String> pubs(String... names) {
        List<String> pubs = new ArrayList<>();
        for (String name : names) pubs.add(pub(name));
        return pubs;
    }

    // ------------------------------------------------------------------ the one that answers

    private static void known() {
        Left all = new Left();
        Hand line = all.told();
        long since = all.time.at - 100;
        equal(Arrays.asList("list", ANSWER), line.heard, "all it hears");
        equal(pubs("C", "B"), pins(all.office), "the meeting server is told to keep that way open");
        equal(Collections.singletonList(Whom.fingerprintOf(pub("C"))), all.office.links.known(), "and nobody looks for it");
        check(new Hand(all.office, "B").closed, "it gets no other line");
        check(!line.closed, "and the one it has stands");
        int others = all.office.others;
        all.time.until(since + Links.LAST_MS / 2);
        all.office.links.reach();
        all.office.links.wake();
        all.time.until(since + Links.LAST_MS - 100);
        check(!line.closed, "a moment before the end");
        equal(others, all.office.others, "the meeting server hears nothing yet");
        all.time.until(since + Links.LAST_MS + 200);
        check(line.closed, "ten seconds are over");
        equal(others + 1, all.office.others, "now the meeting server hears of it");
        equal(pubs("C"), pins(all.office), "who is left");
        all.passes(PersonServiceTest.MINUTE);
        equal(others + 1, all.office.others, "once");
    }

    private static void closed() {
        Left all = new Left();
        Hand line = all.told();
        int others = all.office.others;
        line.channel.close();
        all.time.settle();
        check(!all.office.links.online(pub("B")), "the line is gone");
        equal(others + 1, all.office.others, "the meeting server hears of it");
        equal(pubs("C"), pins(all.office), "who is left");
    }

    private static void nothingMore() {
        Left all = new Left();
        Hand line = all.told();
        Device office = all.office;
        long heard = office.notes.read().heard.get(pub("B"));
        lets(office.phone, "D");
        office.links.tell();
        office.links.reach();
        all.passes(3_000);
        line.channel.send(Json.map("t", "have", "v", 1, "h", Line.digestOf(office.phone.store.look().list.entries)));
        line.channel.send(Json.map("t", "have", "v", 1, "h", "other", "left", true));
        line.channel.send(Json.map("t", "heard", "v", 1));
        line.lists(all.leaving);
        all.passes(3_000);
        equal(Arrays.asList("list", ANSWER), line.heard, "nothing came after the answer");
        equal(heard, office.notes.read().heard.get(pub("B")), "when it was heard");
        check(!office.notes.read().told.containsKey(pub("B")), "it was not removed, so nobody notes that it heard of that");
        check(!line.closed, "the line stands");
    }

    private static void standing() {
        Left all = new Left();
        Hand laptop = new Hand(all.office, "B"), tablet = new Hand(all.office, "C");
        tablet.lists(all.leaving);
        all.passes(1_000);
        check(!all.in("B"), "the office heard it from the tablet");
        equal(ANSWER, laptop.last(), "the laptop hears it on its line");
        check(!laptop.closed && !tablet.closed, "both lines stand");
        check(!tablet.heard.contains(ANSWER), "the tablet left nothing");
        all.passes(Links.LAST_MS);
        check(laptop.closed && !tablet.closed, "and only that one ends");
    }

    private static void places() {
        Left all = new Left();
        Hand line = all.told();
        Phone office = all.office.phone;
        String root = office.root(), join = People.joinOf("T");
        check(office.speaker.letIn(People.pub("T"), join, People.sign("T", Entry.joinText(root, office.me(), People.pub("T"), join))).entry != null, "T is in");
        List<Object> more = new ArrayList<>();
        for (int i = 0; i < Whom.MOST - 3; i++) more.add(add(root, "T", "more " + i));
        equal(more.size(), office.speaker.take(People.pub("T"), more).news, "they are in");
        equal(Whom.MOST, pins(all.office).size(), "one place was free");
        equal(pub("B"), pins(all.office).get(Whom.MOST - 1), "and the one that left has it, as the last");
        equal(1, office.speaker.take(People.pub("T"), Collections.singletonList(add(root, "T", "one more"))).news, "one more is in");
        equal(Whom.MOST, pins(all.office).size(), "no more than the meeting server takes");
        check(!pins(all.office).contains(pub("B")), "those that are in go first");
        check(!line.closed, "its line stands all the same");
    }

    private static Map<String, Object> add(String root, String by, String next) {
        String from = People.pub(by), key = People.pub(next), join = People.joinOf(next);
        return Json.map("t", "add", "root", root, "by", from, "key", key, "join", join,
                "yes", People.sign(by, Entry.addText(root, from, key, join)), "sig", People.sign(next, Entry.joinText(root, from, key, join)));
    }

    private static void takenOut() {
        Left all = new Left();
        Device office = all.office;
        Phone tablet = phone("C", office.phone.store.look().list.entries);
        Entry removal = tablet.speaker.remove(pub("B"), NONE, NONE).entry;
        equal(1, office.phone.speaker.take(pub("B"), Phone.values(all.leaving)).news, "it left");
        equal(Collections.singleton(pub("B")), Whom.of(office.phone.store.look(), office.notes.read(), office.phone.clock).left, "by itself");
        equal(1, office.phone.speaker.take(pub("C"), Phone.values(Collections.singletonList(removal))).news, "and was taken out");
        check(Whom.of(office.phone.store.look(), office.notes.read(), office.phone.clock).left.isEmpty(), "that counts more");
        equal(pubs("C", "B"), pins(office), "this phone looks for it until it has heard that");
        equal(Collections.singletonList("notice"), new Hand(office, "B").heard, "all it hears");
    }

    // ------------------------------------------------------------------ the one that left

    private static void closesItself() {
        Time time = new Time(1_800_000_000_000L);
        Device office = new Device(time, "A", entries(Arrays.asList(0.0, 1.0))), laptop = new Device(time, "B", entries(Arrays.asList(0.0, 1.0)));
        lets(office.phone, "C");
        String leaving = Line.entryId(laptop.phone.speaker.leave()), before = Line.entryId(PersonLineTest.entry(1));
        laptop.notes.change(kept -> { kept.knows.put(leaving, new ArrayList<>()); kept.knows.put(before, new ArrayList<>()); });
        reaches(office, laptop);
        reaches(laptop, office);
        office.links.reach();
        laptop.links.reach();
        time.until(time.at + Links.LAST_MS / 2);
        check(!laptop.phone.store.look().list.standing().ever.contains(pub("C")), "it takes no list any more, so the two stay different");
        equal(pubs("A"), laptop.notes.read().knows.get(leaving), "it notes that the office knows it");
        equal(NONE, laptop.notes.read().knows.get(before), "of another removal nobody said anything");
        check(!laptop.links.online(pub("A")) && !office.links.online(pub("B")), "the line is closed");
        equal(NONE, pins(laptop), "it has nobody left to tell");
        equal(pubs("C"), pins(office), "and the office has done with it");
    }

    private static void reaches(Device one, Device other) {
        one.reaches = Whom.fingerprintOf(other.phone.me());
        one.way = (Consumer<Pipe> then) -> {
            Time.End[] pipe = one.time.pipe();
            other.links.answer(pipe[1], "192.168.1.9", proven -> {});
            one.time.post(() -> then.accept(pipe[0]));
        };
    }

    private static void notForMe() {
        Time time = new Time(1_800_000_000_000L);
        Device office = new Device(time, "A", entries(Arrays.asList(0.0, 1.0)));
        lets(office.phone, "C");
        String removal = Line.entryId(office.phone.speaker.remove(pub("C"), NONE, NONE).entry);
        office.notes.change(kept -> kept.knows.put(removal, new ArrayList<>()));
        Hand line = new Hand(office, "B");
        lets(office.phone, "D");
        equal(Collections.singletonList("list"), line.heard, "it heard the list before the tablet came in");
        line.channel.send(Json.map("t", "have", "v", 1, "h", "other", "left", true));
        time.until(time.at + 1_000);
        equal(Arrays.asList("list", "list"), line.heard, "it hears the list as it is now");
        equal(NONE, office.notes.read().knows.get(removal), "nobody knows of the removal");
        check(!line.closed, "the line stands");
    }
}
