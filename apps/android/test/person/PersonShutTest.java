// A phone whose key does not open: it is waited for, "there is no such key" counts only when the key store still says it a little later, and a
// press begins anew over a key only where the person said so and the key did not open once more.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonServiceTest.HOUR;
import static com.teydralab.autark.android.person.PersonServiceTest.MINUTE;
import static com.teydralab.autark.android.person.PersonServiceTest.YEAR;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Crypto;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class PersonShutTest {
    private static final String SHUT = "The key of this device can't be opened right now. Try again in a minute.";

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("a key store that has no such key is asked again five seconds later", PersonShutTest::secondLook);
        tests.put("any other answer between, or a clock that is set back, begins the five seconds anew", PersonShutTest::anotherAnswer);
        tests.put("a key a join is under way with is looked for twice too", PersonShutTest::joining);
        tests.put("the key is missing at the start and there at the second look: the same key, still in", PersonShutTest::backSoon);
        tests.put("the key is there again an hour later: the phone wakes and speaks with it", PersonShutTest::backLater);
        tests.put("a press on a copied phone looks for the key once more before it begins anew", PersonShutTest::backAtThePress);
        tests.put("a press alone keeps a key that seemed to be gone: the phone is in its old My ID again", PersonShutTest::seemedGone);
        tests.put("a key that waits for a list and seems to be gone: the press alone begins", PersonShutTest::goneWhileWaiting);
        tests.put("a press while the key is shut changes nothing and says so", PersonShutTest::press);
        tests.put("a press for a new My ID opens the key once more: the others hear that this phone left", PersonShutTest::opensAtThePress);
        tests.put("a key that never opens again: only the press for a new My ID goes on without it", PersonShutTest::never);
        tests.put("a phone that left and whose key is shut: the same two presses", PersonShutTest::left);
        tests.put("a record that is lost waits for no key", PersonShutTest::lost);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("shut", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person shut");
    }

    // ------------------------------------------------------------------ the second look

    private static PersonStore.Silent asks(Phone phone) {
        PersonStore.Speaking speaking = phone.store.speak(false);
        if (speaking.speaker != null) speaking.speaker.release();
        return speaking.why;
    }

    private static void secondLook() {
        Phone phone = Phone.begun();
        String me = phone.me();
        byte[] record = phone.record();
        phone.start();
        phone.seal.missing = true;
        equal(PersonStore.Silent.SEALED, asks(phone), "said once");
        equal(PersonStore.Silent.SEALED, asks(phone), "said twice in the same moment");
        phone.clock += 4_999;
        equal(PersonStore.Silent.SEALED, asks(phone), "a moment too soon");
        phone.clock += 1;
        equal(PersonStore.Silent.COPIED, asks(phone), "five seconds later");
        phone.clock += HOUR;
        equal(PersonStore.Silent.COPIED, asks(phone), "and an hour later");
        check(Arrays.equals(record, phone.record()), "nothing was written");
        phone.seal.missing = false;
        equal(null, asks(phone), "it is there again");
        equal(me, phone.me(), "the same key");
        phone.seal.missing = true;
        equal(PersonStore.Silent.SEALED, asks(phone), "it was open since: the first look again");
    }

    private static void anotherAnswer() {
        Phone phone = Phone.begun();
        phone.start();
        phone.seal.missing = true;
        equal(PersonStore.Silent.SEALED, asks(phone), "missing");
        phone.clock += 3_000;
        phone.seal.busy = true;
        equal(PersonStore.Silent.SEALED, asks(phone), "it does not answer");
        phone.seal.busy = false;
        phone.clock += 3_000;
        equal(PersonStore.Silent.SEALED, asks(phone), "missing again, and that is the first look");
        phone.clock -= YEAR;
        equal(PersonStore.Silent.SEALED, asks(phone), "the clock was set back");
        phone.clock += 4_999;
        equal(PersonStore.Silent.SEALED, asks(phone), "it counts from there");
        phone.clock += 1;
        equal(PersonStore.Silent.COPIED, asks(phone), "five seconds of that clock");
    }

    /** Another device may have let that key in already. */
    private static void joining() {
        Phone phone = new Phone();
        phone.speak();
        String key = phone.speaker.newKey();
        byte[] record = phone.record();
        phone.start();
        phone.seal.missing = true;
        equal(PersonStore.Silent.SEALED, phone.store.speak(true, true).why, "it is waited for");
        phone.clock += PersonStore.SECOND_LOOK_MS - 1;
        equal(PersonStore.Silent.SEALED, phone.store.speak(true, true).why, "for five seconds");
        phone.seal.missing = false;
        check(phone.store.speak(true, true).speaker != null, "it is there again");
        equal(key, phone.store.look().joins, "the same key");
        check(Arrays.equals(record, phone.record()), "and nothing was written");
    }

    private static void backSoon() {
        Phone[] phones = PersonServiceTest.together(2);
        String me = phones[1].me();
        byte[] record = phones[1].record();
        phones[1].seal.missing = true;
        World world = new World();
        Home office = world.home("Office", phones[0]).start(), laptop = world.home("Laptop", phones[1]).start();
        world.later(1_000);
        equal("sealed", laptop.is(), "it does not say that it is a copy");
        check(Arrays.equals(record, phones[1].record()), "nothing is written");
        phones[1].seal.missing = false;
        world.later(MINUTE);
        equal("in", laptop.is(), "it is there again");
        equal(me, laptop.me(), "the same key");
        PersonServiceTest.met(office, laptop);
    }

    private static void backLater() {
        Phone phone = Phone.begun();
        String me = phone.me();
        phone.start();
        phone.seal.missing = true;
        Home home = PersonServiceTest.run(phone)[0];
        equal("copied", home.is(), "by the second look");
        home.world.later(HOUR);
        equal(0, home.dials + home.world.time.waiting(), "it does not try again by itself");
        home.service.wake();
        home.world.later(MINUTE);
        equal("copied", home.is(), "still missing");
        phone.seal.missing = false;
        home.service.wake();
        home.world.later(0);
        equal("in", home.is(), "the phone wakes: it looks again");
        equal(me, home.me(), "the same key");
        check(home.dials > 0 && home.room != null, "it speaks");
    }

    private static void backAtThePress() {
        Phone phone = Phone.begun();
        String me = phone.me();
        phone.start();
        phone.seal.missing = true;
        Home home = PersonServiceTest.run(phone)[0];
        equal("copied", home.is(), "what the page shows");
        phone.seal.missing = false;
        equal("conflict", home.first(false).bad(), "it has a My ID after all");
        equal("in", home.is(), "it is in");
        equal(me, home.me(), "the same key");
    }

    // ------------------------------------------------------------------ the press

    private static void seemedGone() {
        Phone[] phones = PersonServiceTest.together(2);
        String me = phones[1].me(), root = phones[1].root();
        phones[1].seal.missing = true;
        Home[] both = PersonServiceTest.run(phones);
        Home laptop = both[1];
        laptop.world.later(MINUTE);
        equal("copied", laptop.is(), "what the page shows");
        Map<String, byte[]> files = new LinkedHashMap<>(phones[1].disk.files);
        Heard heard = laptop.first(false);
        equal("conflict", heard.bad(), "the press alone");
        equal("This phone already has a My ID.", heard.no.getMessage(), "the words");
        laptop.world.later(MINUTE);
        equal("copied", laptop.is(), "a minute later");
        equal(files.keySet(), phones[1].disk.files.keySet(), "the files");
        for (String name : files.keySet()) check(Arrays.equals(files.get(name), phones[1].disk.files.get(name)), "nothing is written: " + name);
        phones[1].seal.missing = false;
        laptop.service.wake();
        laptop.world.later(MINUTE);
        equal("in", laptop.is(), "the key is there again");
        equal(Arrays.asList(me, root), Arrays.asList(laptop.me(), laptop.root()), "the same one, in the same My ID");
        PersonServiceTest.met(both);
    }

    /** It is in no My ID yet, so there is nothing to keep. */
    private static void goneWhileWaiting() {
        Phone other = Phone.begun(), phone = new Phone();
        phone.speak();
        phone.speaker.newKey();
        phone.speaker.joinBy(other.root(), other.me(), Crypto.b64url(Crypto.random(16)));
        phone.start();
        phone.seal.missing = true;
        Home home = PersonServiceTest.run(phone)[0];
        home.world.later(MINUTE);
        phone.seal.missing = false;
        phone.seal.forget();
        equal("conflict", home.first(false).bad(), "the phone is still waiting for its list");
        home.world.later(10 * MINUTE);
        equal("in", home.first(false).good().get("is"), "the press alone");
        check(!other.root().equals(home.root()), "a My ID of its own");
    }

    private static void press() {
        Phone[] phones = PersonServiceTest.together(2);
        String me = phones[1].me(), root = phones[1].root();
        byte[] record = phones[1].record();
        phones[1].seal.busy = true;
        Home[] both = PersonServiceTest.run(phones);
        Home laptop = both[1];
        equal("sealed", laptop.is(), "what the page shows");
        for (int press = 0; press < 3; press++) {
            Heard heard = laptop.first(false);
            equal("unavailable", heard.bad(), "refused");
            equal(SHUT, heard.no.getMessage(), "the words");
            check(Arrays.equals(record, phones[1].record()), "nothing is written");
            laptop.world.later(1_000);
        }
        equal(0, laptop.dials, "it said nothing to anybody");
        phones[1].seal.busy = false;
        laptop.world.later(MINUTE);
        equal("in", laptop.is(), "the key opens a minute later");
        equal(Arrays.asList(me, root), Arrays.asList(laptop.me(), laptop.root()), "the same one, in the same My ID");
        PersonServiceTest.met(both);
        phones[1].seal.busy = true;
        equal("conflict", laptop.first(false).bad(), "while it speaks nobody asks the key store");
    }

    private static void opensAtThePress() {
        Phone[] phones = PersonServiceTest.together(2);
        phones[1].seal.busy = true;
        Home[] both = PersonServiceTest.run(phones);
        Home office = both[0], laptop = both[1];
        String me = laptop.me(), root = laptop.root();
        equal("sealed", laptop.is(), "what the page shows");
        check(office.in().contains(me), "the office has it in its list");
        phones[1].seal.busy = false; // the next try of its own is seconds away
        Heard heard = laptop.first(true);
        office.world.later(30_000);
        equal("in", heard.good().get("is"), "in a new one");
        check(!root.equals(laptop.root()) && !me.equals(laptop.me()), "another My ID with another key");
        office.world.later(2 * MINUTE);
        equal(PersonServiceTest.set(office.me()), office.in(), "the office heard that it left");
    }

    private static void never() {
        Phone[] phones = PersonServiceTest.together(2);
        phones[1].seal.id = "another"; // what the old one sealed stays shut; new keys are fine
        byte[] record = phones[1].record();
        String me = phones[1].me(), root = phones[1].root();
        Home[] both = PersonServiceTest.run(phones);
        Home laptop = both[1];
        laptop.world.later(HOUR);
        equal("sealed", laptop.is(), "an hour later");
        equal(SHUT, press(laptop, false).no.getMessage(), "the press alone");
        check(Arrays.equals(record, phones[1].record()), "nothing is written");
        equal("in", press(laptop, true).good().get("is"), "the press for a new one");
        check(!root.equals(laptop.root()) && !me.equals(laptop.me()), "another My ID with another key");
        laptop.world.later(MINUTE);
        equal("in", laptop.is(), "and it stays");
        check(laptop.view().get("number") != null, "with its number");
        check(both[0].in().contains(me), "the office heard nothing: the old key stays silent");
    }

    private static Heard press(Home home, boolean instead) { return PersonServiceTest.later(home, home.first(instead)); }

    private static void left() {
        Phone[] phones = PersonServiceTest.together(2);
        phones[1].speak();
        phones[1].speaker.leave();
        phones[1].start();
        phones[1].seal.id = "another";
        String root = phones[1].root();
        Home laptop = PersonServiceTest.run(phones)[1];
        equal("sealed", laptop.is(), "it still has somebody to tell and cannot");
        equal(SHUT, press(laptop, false).no.getMessage(), "the press alone");
        equal(root, laptop.root(), "changes nothing");
        equal("in", press(laptop, true).good().get("is"), "the press for a new one");
        check(!root.equals(laptop.root()), "another My ID");
    }

    private static void lost() {
        Phone phone = Phone.begun();
        phone.start();
        phone.seal.busy = true;
        Home home = PersonServiceTest.run(phone)[0];
        equal("sealed", home.is(), "its key does not open");
        phone.disk.files.put(PersonRecord.FILE, new byte[] { 1, 2, 3 });
        phone.seal.busy = false;
        equal("lost", home.is(), "nobody can read the record");
        equal("in", home.first(false).good().get("is"), "the press begins anew");
    }
}
