// A phone that left its My ID: it tells everybody it can reach, and comes to rest when the last one knows, when nobody is there, or after
// thirty days. While it has somebody to tell, its rests between two tries grow to an hour.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonServiceTest.HOUR;
import static com.teydralab.autark.android.person.PersonServiceTest.MINUTE;
import static com.teydralab.autark.android.person.PersonServiceTest.YEAR;

import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Crypto;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class PersonLeftTest {
    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("the last one knows: nothing of it stays open", PersonLeftTest::rests);
        tests.put("nobody else is in the list: it never speaks", PersonLeftTest::nobody);
        tests.put("one that was off for a day still hears it, and then the phone comes to rest", PersonLeftTest::away);
        tests.put("two others, one of them off: it goes on for that one", PersonLeftTest::oneOfTwo);
        tests.put("after thirty days it comes to rest, and a later start does not begin again", () -> thirty(HOUR, 0));
        tests.put("a start seconds before the end stops on time", () -> thirty(2_500, 0));
        tests.put("a wake seconds before the end counts the hour asleep", () -> thirty(2_500, HOUR));
        tests.put("the record cannot be read when its time is over: it looks again", PersonLeftTest::unread);
        tests.put("a refusal says nothing about who knows", PersonLeftTest::refused);
        tests.put("a phone that left and joins again speaks on", PersonLeftTest::joins);
        tests.put("its rests grow to an hour, those of one that is in to a minute", PersonLeftTest::hourly);
        tests.put("a wake and a new place end a rest of an hour", PersonLeftTest::ends);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("left", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person left");
    }

    /** It left at that time by its own clock, and the app ended before anybody heard it. */
    private static void leaves(Phone phone, long at) {
        long now = phone.clock;
        phone.clock = at;
        phone.speak().leave();
        phone.start();
        phone.clock = now;
    }

    private static void quiet(Home home, String why) {
        equal(null, home.room, why + ": the own network");
        int dials = home.dials, rooms = home.rooms;
        home.service.wake();
        home.world.later(2 * HOUR);
        equal(dials, home.dials, why + ": connections to the meeting server");
        equal(rooms, home.rooms, why + ": the own network after a wake");
        equal("left", home.is(), why + ": what the page shows");
        check(PersonServiceTest.free(home), why + ": its key is free");
    }

    private static void rests() {
        rests(true);
        rests(false);
    }

    private static void rests(boolean first) {
        Phone[] phones = PersonServiceTest.together(2, first);
        leaves(phones[0], phones[0].clock);
        Home[] both = PersonServiceTest.run(phones);
        both[0].world.later(MINUTE);
        equal(PersonServiceTest.set(both[1].me()), both[1].in(), "the laptop heard it");
        equal("in", both[1].is(), "and stays in");
        quiet(both[0], "everybody knows");
        both[1].service.stop();
        both[0].world.later(2 * HOUR);
        equal(0, both[0].world.time.waiting(), "nothing waits");
    }

    private static void nobody() {
        Phone phone = Phone.begun();
        phone.start();
        leaves(phone, phone.clock);
        Home home = PersonServiceTest.run(phone)[0];
        equal(0, home.dials + home.rooms + home.world.time.waiting(), "connections, networks, timers");
        quiet(home, "nobody is there");
    }

    private static void away() {
        away(true);
        away(false);
    }

    private static void away(boolean first) {
        Phone[] phones = PersonServiceTest.together(2, first);
        leaves(phones[0], phones[0].clock);
        World world = new World();
        Home office = world.home("Office", phones[0]).start();
        world.later(Phone.DAY);
        check(office.room != null, "it still listens for the laptop");
        Home laptop = world.home("Laptop", phones[1]).start();
        world.later(MINUTE);
        equal(PersonServiceTest.set(laptop.me()), laptop.in(), "the laptop heard it");
        quiet(office, "now it knows");
    }

    private static void oneOfTwo() {
        oneOfTwo(true);
        oneOfTwo(false);
    }

    private static void oneOfTwo(boolean first) {
        Phone[] phones = PersonServiceTest.together(3, first);
        leaves(phones[0], phones[0].clock);
        World world = new World();
        Home office = world.home("Office", phones[0]).start(), laptop = world.home("Laptop", phones[1]).start();
        world.later(HOUR);
        check(!laptop.in().contains(office.me()), "the laptop heard it");
        check(office.room != null, "the tablet did not");
        laptop.service.stop();
        Home tablet = world.home("Tablet", phones[2]).start();
        world.later(MINUTE);
        check(!tablet.in().contains(office.me()), "now it did");
        quiet(office, "both know");
    }

    private static void thirty(long left, long asleep) {
        Phone[] phones = PersonServiceTest.together(2);
        leaves(phones[0], phones[0].clock - Acts.TELLS_MS + left + asleep);
        World world = new World();
        Home office = world.home("Office", phones[0]).start();
        if (asleep > 0) {
            office.wrong = asleep; // wall time advanced without running the timers
            office.service.wake();
        }
        world.later(left - 1);
        check(office.room != null, "one millisecond before the end");
        world.later(1);
        quiet(office, "thirty days are over");
        office.service.stop();
        world.homes.remove(office.address);
        Home again = world.home("Office again", PersonServiceTest.restarted(office));
        again.wrong = office.wrong;
        again.start();
        world.later(2 * HOUR);
        equal(0, again.dials + again.rooms, "a later start opens nothing");
        again.wrong = -YEAR;
        again.service.wake();
        world.later(1_000);
        check(again.room != null, "its clock was ahead: it has time left");
    }

    private static void unread() {
        Phone[] phones = PersonServiceTest.together(2);
        leaves(phones[0], phones[0].clock - Acts.TELLS_MS + HOUR);
        World world = new World();
        Home office = world.home("Office", phones[0]).start();
        world.later(HOUR - 1_000);
        phones[0].disk.silent = true;
        world.later(MINUTE);
        check(office.room != null, "nobody can say yet that its time is over");
        phones[0].disk.silent = false;
        world.later(MINUTE);
        quiet(office, "now it can be read");
    }

    private static void refused() {
        Phone[] phones = PersonServiceTest.together(2);
        phones[0].speak().leave();
        phones[1].speak();
        phones[0].tells(phones[1]); // and the app ended before it noted that the laptop has it
        phones[0].start();
        phones[1].start();
        Home[] both = PersonServiceTest.run(phones);
        both[0].world.later(2 * HOUR);
        equal(PersonServiceTest.set(both[1].me()), both[1].in(), "the laptop knows it");
        equal(new ArrayList<>(Collections.singletonList(new ArrayList<>())), new ArrayList<>(both[0].parts.notes.read().knows.values()), "nobody said so to this phone");
        check(both[0].room != null, "so it goes on");
    }

    private static void joins() {
        Phone[] phones = PersonServiceTest.together(2);
        Phone other = Phone.begun();
        leaves(phones[0], phones[0].clock - 2 * Acts.TELLS_MS);
        phones[0].speak();
        phones[0].speaker.newKey();
        phones[0].speaker.joinBy(other.root(), other.me(), Crypto.b64url(Crypto.random(16)));
        phones[0].start();
        equal(Look.Is.LEFT, phones[0].is(), "it left and is not in yet");
        equal(Acts.Start.SPEAK_ANEW, Acts.start(phones[0].store.look(), new Notes(phones[0].disk), phones[0].clock), "it waits for the list");
        check(!Whom.of(phones[0].store.look(), new Notes(phones[0].disk).read(), phones[0].clock).leaves, "and rests as any other");
        World world = new World();
        Home office = world.home("Office", phones[0]).start();
        world.later(3 * HOUR);
        check(office.room != null, "its thirty days do not end that");
    }

    // ------------------------------------------------------------------ its rests

    private static PersonPlacesTest.Home home(boolean leaves) {
        PersonPlacesTest.Home home = new PersonPlacesTest.Home();
        if (leaves) home.phone.speaker.leave();
        return home;
    }

    private static long longest(List<Long> tries) {
        long longest = 0;
        for (int i = 1; i < tries.size(); i++) longest = Math.max(longest, tries.get(i) - tries.get(i - 1));
        return longest;
    }

    private static void hourly() {
        List<Long> in = home(false).runs(12 * HOUR).tries.get("A"), left = home(true).runs(12 * HOUR).tries.get("A");
        equal(MINUTE, longest(in), "one that is in");
        equal(HOUR, longest(left), "one that left");
        equal(in.subList(0, 6), left.subList(0, 6), "both begin with short ones");
        check(left.size() < 25, "tries in half a day: " + left.size());
    }

    private static void ends() {
        PersonPlacesTest.Home home = home(true).runs(12 * HOUR);
        int before = home.tries.get("A").size();
        home.links.wake();
        home.passes(3_000);
        equal(2, home.tries.get("A").size() - before, "a wake: at once, and again after two seconds");
        home.passes(12 * HOUR);
        before = home.tries.get("A").size();
        home.hears("A", 7);
        home.passes(3_000);
        equal(2, home.tries.get("A").size() - before, "a new place: the same");
    }
}
