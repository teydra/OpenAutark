// The way that leads to a device (My ID): one that came in while this one was off shows the steps from the first device down to itself. Which ways
// hold, what is kept of them and what the other one gets for it; and whether the My ID a phone is in may be left for the one that let it in.
// Each check of Taking.meet and Speaker.leavesFor has a case here that only it decides.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.add;
import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.listOf;
import static com.teydralab.autark.android.person.People.names;
import static com.teydralab.autark.android.person.People.open;
import static com.teydralab.autark.android.person.People.pub;
import static com.teydralab.autark.android.person.People.remove;
import static com.teydralab.autark.android.person.People.said;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class PersonWayTest {
    private static final List<String> NONE = Collections.emptyList();

    public static void main(String[] args) {
        letInByAnother();
        overOneThatIsOut();
        aWayThatDoesNotHold();
        noLongerThanAWayCanBe();
        nothingBesideIt();
        whoAsksWhom();
        aFinishedList();
        whenTheOldOneIsLeft();
        System.out.println("person way: 8 tests, " + People.assertions + " checks ok");
    }

    private static Phone fresh() { Phone phone = new Phone(); phone.speak(); return phone; }

    private static List<Object> list(Phone phone) { return Phone.values(phone.store.look().list.entries); }

    // ------------------------------------------------------------------ with real devices

    /** The laptop let the phone in while the office was off: the office gets to know it from the phone itself. */
    private static void letInByAnother() {
        Phone office = Phone.begun();
        Phone laptop = fresh();
        Phone phone = fresh();
        office.lets(laptop);
        laptop.lets(phone);
        equal(null, office.speaker.give(phone.me()), "the office never heard of the phone");
        List<Object> way = Phone.values(phone.speaker.way());
        equal(3, way.size(), "the beginning and two steps");
        Taking.Given given = office.speaker.meet(phone.me(), way);
        check(given != null && given.list != null && given.notice == null, "the phone gets the list");
        equal(3, given.list.size(), "with every device in it");
        office.start();
        office.speak();
        check(office.speaker.trusts(phone.me()), "the office keeps it");
        check(office.speaker.give(phone.me()) != null, "from now on it needs no way");
        equal(null, office.speaker.meet(phone.me(), way), "and gets nothing for one");
        phone.speaker.leave();
        equal(null, phone.speaker.way(), "a device that left shows no way");
    }

    /** The office took the laptop out before it heard of the phone: the phone came in through it, so it is out as well and hears that. */
    private static void overOneThatIsOut() {
        Phone office = Phone.begun();
        Phone laptop = fresh();
        Phone phone = fresh();
        office.lets(laptop);
        laptop.lets(phone);
        check(office.speaker.remove(laptop.me(), NONE, NONE).entry != null, "the laptop is taken out");
        byte[] before = office.record();
        Taking.Given given = office.speaker.meet(phone.me(), Phone.values(phone.speaker.way()));
        check(given != null && given.list == null && given.notice != null, "the phone hears that it is out, and gets no list");
        check(Arrays.equals(before, office.record()), "nothing of that way is kept");
        check(phone.speaker.hear(office.me(), Phone.notice(given.notice)).holds, "what it hears holds");
        equal(Look.Is.OUT, phone.is(), "the phone");
    }

    // ------------------------------------------------------------------ which ways hold

    /** The list of `me`, which holds `held`, after `from` showed `way`; null: it does not hold. */
    private static DeviceList meets(String held, String me, String from, Object way) {
        return Taking.meet(listOf(said(held)), pub(me), pub(from), way, Signatures::fits);
    }

    /** A holds the steps to B. */
    private static DeviceList atA(String from, Object way) { return meets("R:A A+B", "A", from, way); }

    private static List<Object> withLast(Object last) {
        List<Object> way = said("R:A A+B");
        way.add(last);
        return way;
    }

    private static List<Object> and(List<Object> way, Object... beside) {
        List<Object> all = new ArrayList<>(way);
        all.addAll(Arrays.asList(beside));
        return all;
    }

    private static Map<String, Object> with(Map<String, Object> entry, String field, String value) {
        Map<String, Object> changed = new LinkedHashMap<>(entry);
        changed.put(field, value);
        return changed;
    }

    private static final List<Object> TO_C = said("R:A A+B B+C");

    private static void in(String wanted, DeviceList list, String what) {
        check(list != null, what + ": it holds");
        equal(People.letters(wanted), names(list.standing().in), what);
    }

    private static void aWayThatDoesNotHold() {
        in("ABC", atA("C", TO_C), "the way to C");
        Map<String, Object> last = add("R", "B", "C");
        String join = People.joinOf("B C");
        byte[] made = new byte[64];
        Arrays.fill(made, (byte) 7);

        equal(null, atA("X", TO_C), "shown by a device it does not lead to");
        equal(null, atA("X", withLast(with(last, "key", pub("X")))), "with another key in the last step");
        equal(null, atA("C", withLast(with(last, "sig", Crypto.b64url(made)))), "with a made-up word of C");
        equal(null, atA("C", withLast(with(last, "yes", People.sign("X", Entry.addText(pub("R"), pub("B"), pub("C"), join))))), "when another device than B said yes");
        equal(null, atA("C", said("R:A A+B")), "when it ends before C");
        equal(null, atA("C", Arrays.asList(open("S", "A"), add("S", "A", "B"), add("S", "B", "C"))), "in another person's My ID");
        equal(null, atA("C", Arrays.asList(add("S", "A", "B"), add("S", "B", "C"))), "the steps of that one alone");
        equal(null, atA("C", null), "no way at all");
        equal(null, atA("C", new ArrayList<>()), "an empty one");
        equal(null, atA("C", Json.map("length", 1)), "something that is no list");
    }

    /** No longer than a way may be, however often a step stands in it. */
    private static void noLongerThanAWayCanBe() {
        Object last = add("R", "B", "C");
        in("ABC", atA("C", Collections.nCopies(PersonProof.MAX_LINKS, last)), "as many entries as a way may have");
        equal(null, atA("C", Collections.nCopies(PersonProof.MAX_LINKS + 1, last)), "one more");
    }

    /** What else stands beside the steps: another kind of entry ends it, another step is left out. */
    private static void nothingBesideIt() {
        equal(null, atA("C", and(TO_C, open("S", "A"))), "beside the beginning of another person");
        equal(null, atA("C", and(TO_C, remove("R", "B", People.letters("A"), NONE))), "beside a removal");
        equal(null, atA("C", and(TO_C, People.leave("R", "B"))), "beside a leaving");
        equal(null, atA("C", and(TO_C, Json.map("t", "add"))), "beside something unreadable");
        in("ABC", atA("C", and(TO_C, add("R", "B", "D"), with(add("R", "B", "E"), "key", pub("F")))), "steps to others stay out");
    }

    /** Only a device that is in takes a way, and only from one it never heard of. */
    private static void whoAsksWhom() {
        equal(null, meets("R:A A+B B-A", "A", "C", TO_C), "A is out itself");
        equal(null, meets("R:A A+D D+B A-B", "A", "B", said("R:A A+B")), "A knows that B is out: a second way does not bring it back");
        equal(null, meets("R:A A+B B!", "A", "B", said("R:A A+B")), "B left");
    }

    private static void aFinishedList() {
        List<Entry> removals = new ArrayList<>();
        for (int i = 0; i < DeviceList.MAX_REMOVALS; i++) removals.add(Entry.in(remove("R", "A", Collections.singletonList("gone " + i), NONE)));
        DeviceList finished = listOf(said("R:A A+B")).joined(removals);
        equal(DeviceList.Finish.REMOVALS, finished.finish(), "it reached its limit");
        equal(null, Taking.meet(finished, pub("A"), pub("C"), TO_C, Signatures::fits), "nobody new gets into it");
    }

    // ------------------------------------------------------------------ the My ID a phone is in

    /** A phone whose key did not open gave its word to another My ID; now its key opens again. The old one is left only for a list it stands in. */
    private static void whenTheOldOneIsLeft() {
        Phone phone = Phone.begun();
        Phone office = Phone.begun();
        Phone laptop = fresh();
        office.lets(laptop);
        phone.start();
        phone.seal.busy = true;
        phone.speaker = phone.store.speak(true).speaker;
        phone.seal.busy = false;
        String key = phone.speaker.newKey();
        String join = People.joinOf("way");
        String sig = phone.speaker.joinBy(laptop.root(), laptop.me(), join).sig;
        check(laptop.speaker.letIn(key, join, sig).entry != null, "the laptop lets it in");
        List<Object> given = list(laptop);
        check(!phone.speaker.leavesFor(given, NONE), "nothing to leave while its key does not open: joining replaces it");

        phone.start();
        phone.speak();
        byte[] before = phone.record();
        check(phone.speaker.leavesFor(given, NONE), "the old one is left for the list it stands in");
        check(!phone.speaker.leavesFor(list(office), NONE), "not for one without it");
        check(!phone.speaker.leavesFor(list(Phone.begun()), NONE), "not for another person's");
        check(!phone.speaker.leavesFor(null, NONE), "not for nothing");
        check(office.speaker.remove(laptop.me(), NONE, NONE).entry != null, "the office takes the laptop out");
        check(!phone.speaker.leavesFor(given, Collections.singletonList(list(office))), "not when another device says that the laptop is out");
        check(Arrays.equals(before, phone.record()), "asking changes nothing");
        equal(Look.Is.IN, phone.is(), "the phone is still in the old one");
        phone.speaker.leave();
        check(!phone.speaker.leavesFor(given, NONE), "after that there is nothing more to leave");
        equal(Speaker.Joined.IN, phone.speaker.joined(given, NONE), "and it comes in");
        equal(key, phone.me(), "with the key the laptop let in");
    }
}
