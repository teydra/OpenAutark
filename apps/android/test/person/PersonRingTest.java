// Owns: when the person is told that a new device asks, and when that notice goes again – whole phones, over the meeting server.
// Never: how often the desk rings (PersonDeskTest), the notification itself (Android).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class PersonRingTest {
    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("a new device asks: the person is told once, and the notice goes when it is in", PersonRingTest::letIn);
        tests.put("sent away, taken back, out of time: the notice goes", PersonRingTest::ends);
        tests.put("both devices of the person are told, and it goes on both", PersonRingTest::both);
        tests.put("two ask at once: the notice stays until nobody asks", PersonRingTest::two);
        tests.put("a PC and a phone: the phone withdraws first", () -> mixed(true));
        tests.put("a PC and a phone: the PC withdraws first", () -> mixed(false));
        tests.put("a phone scans while a PC waits: their notice covers both", PersonRingTest::scan);
        tests.put("only a silent phone remains: the PC notice goes", PersonRingTest::quietPhone);
        tests.put("three came to nothing: the next one stands on the page and does not ring", PersonRingTest::quiet);
        tests.put("the phone lets nobody in any more: the notice goes", PersonRingTest::silent);
        Map<String, PersonLineTest.Case> cases = new LinkedHashMap<>();
        for (Map.Entry<String, Runnable> one : tests.entrySet()) cases.put(one.getKey(), any -> one.getValue().run());
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("ring", own, one -> cases.get(PersonLineTest.text(one, "name")).run(one));
        PersonLineTest.ended("person ring");
    }

    /** `in` devices of one person, and `more` new ones. They meet at the server. */
    private static Home[] homes(int in, int more) {
        Phone[] phones = Arrays.copyOf(PersonServiceTest.together(in), in + more);
        for (int i = in; i < phones.length; i++) phones[i] = new Phone();
        Home[] homes = PersonServiceTest.run(phones);
        for (Home home : homes) home.alone = true;
        homes[0].world.later(MINUTE);
        return homes;
    }

    private static void asks(Home fresh, Home office) {
        String number = (String) office.view().get("number");
        check(number != null, "the office has its number");
        equal(Json.map("ok", true), Heard.of(office.world, answer -> fresh.service.join(number, null, false, answer)).good(), "pressed");
        office.world.later(5 * SECOND);
        check(office.view().get("asking") != null, "the office hears that somebody asks");
    }

    private static void told(Home home, String... rings) { equal(Arrays.asList(rings), home.rings, "what the person was told at the " + home.name); }

    private static void letIn() {
        Home[] homes = homes(1, 1);
        told(homes[0]);
        asks(homes[1], homes[0]);
        told(homes[0], "phone");
        String digits = (String) ((Map<?, ?>) homes[1].page().get("joining")).get("digits");
        Heard heard = homes[0].enter(digits);
        homes[0].world.later(2 * SECOND);
        equal(Json.map("ok", true, "device", "Laptop"), heard.good(), "the answer");
        told(homes[0], "phone", "-");
        told(homes[1]);
        homes[0].world.later(MINUTE);
        told(homes[0], "phone", "-");
    }

    private static void ends() {
        Home[] homes = homes(1, 1);
        Home office = homes[0], laptop = homes[1];
        asks(laptop, office);
        office.service.decline();
        told(office, "phone", "-");
        office.world.later(2 * MINUTE);
        asks(laptop, office);
        laptop.service.joinCancel();
        office.world.later(2 * SECOND);
        told(office, "phone", "-", "phone", "-");
        office.world.later(2 * MINUTE);
        office.rings.clear();
        asks(laptop, office);
        told(office, "phone");
        office.world.later(JoinWords.OPEN_MS + 5 * SECOND);
        equal(null, office.view().get("asking"), "somebody still asks");
        told(office, "phone", "-");
    }

    private static void both() {
        Home[] homes = homes(2, 1);
        asks(homes[2], homes[0]);
        told(homes[0], "phone");
        told(homes[1], "phone");
        homes[1].enter((String) ((Map<?, ?>) homes[2].page().get("joining")).get("digits"));
        homes[0].world.later(5 * SECOND);
        equal("in", homes[2].is(), "the new one");
        told(homes[0], "phone", "-");
        told(homes[1], "phone", "-");
    }

    private static void two() {
        Home[] homes = homes(1, 2);
        asks(homes[1], homes[0]);
        asks(homes[2], homes[0]);
        told(homes[0], "phone", "phone");
        homes[1].service.joinCancel();
        homes[0].world.later(2 * SECOND);
        told(homes[0], "phone", "phone");
        homes[2].service.joinCancel();
        homes[0].world.later(2 * SECOND);
        told(homes[0], "phone", "phone", "-");
    }

    private static PlayedNew.Asks pcAsks(Home office) {
        PlayedNew pc = new PlayedNew("Desktop", office.root(), DigitProof.newDigits(), null, office.world.time::post);
        pc.kind = Notes.Card.PC;
        PlayedNew.Asks asks = office.world.meeting.knocks(pc, office.me(), false);
        office.world.later(SECOND);
        return asks;
    }

    private static void mixed(boolean phoneLeavesFirst) {
        for (boolean pcAsksFirst : new boolean[] { true, false }) {
            Home[] homes = homes(1, 1);
            Home office = homes[0], phone = homes[1];
            if (!pcAsksFirst) asks(phone, office);
            PlayedNew.Asks pc = pcAsks(office);
            if (pcAsksFirst) asks(phone, office);

            String first = pcAsksFirst ? "pc" : "phone";
            told(office, first, "both");
            equal(pcAsksFirst ? "A new PC wants to join" : "A new phone wants to join",
                MyIdService.noticeTitle(office.rings.get(0)), "the first notice");
            equal("A new device wants to join", MyIdService.noticeTitle(office.rings.get(1)), "the shared notice");

            if (phoneLeavesFirst) phone.service.joinCancel(); else pc.ends(JoinWords.CANCELLED);
            office.world.later(2 * SECOND);
            Map<?, ?> left = (Map<?, ?>) office.view().get("asking");
            equal(1, ((Number) left.get("count")).intValue(), "one request remains");
            equal(phoneLeavesFirst ? "pc" : "phone", left.get("kind"), "who still asks");
            told(office, first, "both"); // No repost, alert or new timeout on withdrawal.

            if (phoneLeavesFirst) pc.ends(JoinWords.CANCELLED); else phone.service.joinCancel();
            office.world.later(2 * SECOND);
            equal(null, office.view().get("asking"), "nobody asks");
            told(office, first, "both", "-");
        }
    }

    private static void scan() {
        Home[] homes = homes(1, 1);
        Home office = homes[0], phone = homes[1];
        PlayedNew.Asks pc = pcAsks(office);
        String url = office.service.openCode();
        equal(Json.map("ok", true), Heard.of(office.world, answer -> phone.service.join(null, url, false, answer)).good(), "scanned");
        office.world.later(5 * SECOND);
        equal("phone", ((Map<?, ?>) office.view().get("asking")).get("kind"), "the scan takes the page");
        told(office, "pc", "both");
        phone.service.joinCancel();
        office.world.later(2 * SECOND);
        equal("pc", ((Map<?, ?>) office.view().get("asking")).get("kind"), "the typed request remains");
        told(office, "pc", "both");
        pc.ends(JoinWords.CANCELLED);
        office.world.later(SECOND);
        told(office, "pc", "both", "-");
    }

    private static void quietPhone() {
        Home[] homes = homes(1, 1);
        Home office = homes[0], phone = homes[1];
        PlayedNew.Asks pc = pcAsks(office);
        for (int i = 0; i < Tries.MISSED; i++) office.parts.tries.miss(false);
        asks(phone, office);
        told(office, "pc");
        pc.ends(JoinWords.CANCELLED);
        office.world.later(SECOND);
        equal("phone", ((Map<?, ?>) office.view().get("asking")).get("kind"), "the silent request remains");
        told(office, "pc", "-");
        phone.service.joinCancel();
        office.world.later(2 * SECOND);
        told(office, "pc", "-");
    }

    private static void quiet() {
        Home[] homes = homes(1, 1);
        Home office = homes[0], laptop = homes[1];
        for (int i = 0; i < Tries.MISSED; i++) {
            asks(laptop, office);
            office.service.decline();
            office.world.later(2 * MINUTE);
        }
        office.rings.clear();
        asks(laptop, office);
        told(office);
        office.service.decline();
        office.world.later(2 * MINUTE);
        told(office);
    }

    private static void silent() {
        Home[] homes = homes(1, 1);
        asks(homes[1], homes[0]);
        told(homes[0], "phone");
        homes[0].service.stop();
        told(homes[0], "phone", "-");
        homes = homes(1, 1);
        asks(homes[1], homes[0]);
        homes[0].first(true); // a new My ID in the place of this one
        homes[0].world.later(MINUTE);
        told(homes[0], "phone", "-");
    }
}
