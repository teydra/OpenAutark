// The desk of a phone that is in, beside the cases it shares with the PC (PersonJoinCasesTest): many requests at once, what one entry may try,
// what is written down first, digits that wait for the connection, places that are taken, and what is over with the app.
// Owns: these cases on one desk. Never: the ways a knock comes by (PersonServiceTest, PersonNearTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.DeskRig.MINUTE;
import static com.teydralab.autark.android.person.DeskRig.SECOND;
import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.DeskRig.Said;
import com.teydralab.autark.android.person.DeskRig.Thrown;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class PersonDeskTest {
    private static final List<String> NONE = Collections.emptyList();

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("ten requests at once: two are held, and digits are tried against nobody", PersonDeskTest::tenAtOnce);
        tests.put("a flood is refused before it is opened, and who was there first stays", PersonDeskTest::flood);
        tests.put("the first word after thirty-two that wait is refused at once", PersonDeskTest::firstWords);
        tests.put("newer requests push no older one out", PersonDeskTest::pushesNobody);
        tests.put("one entry is one guess, against all who ask", PersonDeskTest::oneGuess);
        tests.put("ten entries at once are one guess", PersonDeskTest::tenEntries);
        tests.put("two that both prove: nobody comes in", PersonDeskTest::twoProve);
        tests.put("a second right proof while the first still asks around: nobody comes in", PersonDeskTest::secondProof);
        tests.put("a right proof held back is a wrong entry, and opens nothing later", PersonDeskTest::heldBack);
        tests.put("a right proof without a last word: nobody comes in, and the place is free", PersonDeskTest::noLastWord);
        tests.put("an entry is written down before it is tried", PersonDeskTest::writtenFirst);
        tests.put("the app ends right after an entry was written down: it counts", PersonDeskTest::countsAfterTheEnd);
        tests.put("the new entry of the list cannot be written: nobody comes in", PersonDeskTest::listUnwritten);
        tests.put("a request that was tried does not come back", PersonDeskTest::triedOnce);
        tests.put("the same request by another way has keys of its own", PersonDeskTest::otherWay);
        tests.put("the same request near, while another lies there: it stays where it is", PersonDeskTest::otherWayTaken);
        tests.put("a removed device does not come back with its old key", PersonDeskTest::removed);
        tests.put("strangers hold the server's places: the person's own comes in on the own network", PersonDeskTest::ownNear);
        tests.put("refused at the server: the digits go to nobody who holds a place there", PersonDeskTest::crowded);
        tests.put("a refusal counts for five minutes after the last one", PersonDeskTest::refusalEnds);
        tests.put("a refusal on the own network alone: the digits go to all who are held", PersonDeskTest::refusedNear);
        tests.put("refused at both: the digits go to nobody", PersonDeskTest::refusedBoth);
        tests.put("who read the code has a place of its own, and the digits go there alone", PersonDeskTest::scanPlace);
        tests.put("a scan that ended: typed digits are for nobody else, for five minutes", PersonDeskTest::scanEnds);
        tests.put("a code counts once, and a new one each time", PersonDeskTest::codeOnce);
        tests.put("a closed code counts for five minutes more", PersonDeskTest::codeClosed);
        tests.put("just come to the server: digits wait, then they are tried", PersonDeskTest::waits);
        tests.put("the connection ends while digits wait: they are not tried, also those behind them", PersonDeskTest::waitLost);
        tests.put("not at the server: the digits go to the own network alone", PersonDeskTest::away);
        tests.put("a scan ends what waits, and its own digits are tried at once", PersonDeskTest::waitAndScan);
        tests.put("waiting digits are taken back by their name alone", PersonDeskTest::takenBack);
        tests.put("a refusal while digits wait: they wait on, and are tried against nobody", PersonDeskTest::waitAndRefusal);
        tests.put("the app ends while digits wait, or are tried: nobody comes in", PersonDeskTest::endsWithTheApp);
        tests.put("a device that is in asks too often for the list, or strangers do", PersonDeskTest::looks);
        tests.put("ten ways a minute that bring nobody in", PersonDeskTest::ways);
        tests.put("sixty answers a minute about who was removed", PersonDeskTest::goneAnswers);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(Json.map("name", name));
        PersonLineTest.all("desk", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person desk");
    }

    private static void heardNothing(PlayedNew.Asks one, String who) { equal(NONE, one.words, "what " + who + " heard"); }

    // ------------------------------------------------------------------ many at once

    private static void tenAtOnce() {
        DeskRig rig = new DeskRig();
        List<PlayedNew.Asks> all = new ArrayList<>();
        for (int i = 0; i < 10; i++) all.add(rig.knocks(rig.asks(rig.device("4" + i), false), null));
        rig.now();
        int full = 0;
        for (PlayedNew.Asks one : all) if (JoinWords.FULL.equals(one.end)) full++;
        equal(8, full, "refused");
        equal("2 full", rig.shows(), "the page");
        for (int i = 0; i < 10; i++) equal("full", rig.types("4" + i).is, "the entry");
        for (PlayedNew.Asks one : all) heardNothing(one, "a request");
        equal(0, rig.missed(), "entries that count");
        equal(1, rig.listed(), "the list");
        rig.ends();
    }

    private static void flood() {
        for (String address : new String[] { null, "192.0.2.9" }) {
            DeskRig rig = new DeskRig();
            PlayedNew.Asks first = rig.server("47");
            List<Thrown> all = new ArrayList<>();
            for (int i = 0; i < 500; i++) all.add(rig.thrown(address));
            rig.now();
            int full = 0;
            for (Thrown one : all) {
                check(one.end != null && one.words == 0, "each is over without a word");
                if (JoinWords.FULL.equals(one.end)) full++;
            }
            equal(500 - Desk.WAITING, full, "refused before they are opened");
            equal(null, first.end, "who was there first");
            equal(address == null ? "1 full" : "1", rig.shows(), "the page");
            Said said = rig.types("47");
            if (address == null) {
                equal("full", said.is, "the entry");
                heardNothing(first, "who was there first");
            } else rig.comesIn(first, said);
            rig.ends();
        }
    }

    private static void firstWords() {
        DeskRig rig = new DeskRig();
        List<Thrown> all = new ArrayList<>();
        for (int i = 0; i <= Desk.WAITING; i++) all.add(rig.thrown("192.0.2." + i));
        rig.time.settle();
        for (int i = 0; i < Desk.WAITING; i++) equal(null, all.get(i).end, "one that waits");
        equal(JoinWords.FULL, all.get(Desk.WAITING).end, "one more");
        rig.now();
        for (int i = 0; i < Desk.WAITING; i++) equal(JoinWords.UNAVAILABLE, all.get(i).end, "one that cannot be opened");
        equal(null, rig.server("47").end, "then there is room again");
        rig.ends();
    }

    private static void pushesNobody() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks first = rig.server("47"), second = rig.server("48");
        for (int i = 0; i < 5; i++) {
            rig.later(SECOND);
            equal(JoinWords.FULL, rig.server("1" + i).end, "a newer one");
        }
        equal(null, first.end, "the first");
        equal(null, second.end, "the second");
        equal("2 full", rig.shows(), "the page");
        equal(Arrays.asList("rings", "rings"), rig.seen, "what the person noticed");
        rig.ends();
    }

    // ------------------------------------------------------------------ one entry

    private static void oneGuess() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks one = rig.server("47"), other = rig.server("12"), near = rig.near("33", "192.0.2.7");
        Said said = rig.types("90");
        equal(null, said.is, "it is waited for the others");
        rig.later(JoinWords.OTHERS_MS);
        equal("no-match", said.is, "the entry");
        for (PlayedNew.Asks each : Arrays.asList(one, other, near)) {
            equal(Arrays.asList("answer"), each.words, "what each heard");
            check(each.wrong, "the digits were others");
            equal(JoinWords.NO_MATCH, each.end, "each is over");
        }
        equal("", rig.shows(), "the page");
        equal(1, rig.missed(), "entries that count");
        for (String digits : new String[] { "47", "12", "33" }) equal("none", rig.types(digits).is, "a second entry");
        equal(1, rig.missed(), "entries that count");
        equal(1, rig.listed(), "the list");
        rig.ends();
    }

    private static void tenEntries() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks one = rig.server("47");
        List<Said> all = new ArrayList<>();
        for (int i = 0; i < 10; i++) all.add(rig.enters("4" + i));
        rig.later(MINUTE);
        equal("no-match", all.get(0).is, "the first entry");
        for (int i = 1; i < 10; i++) equal("none", all.get(i).is, "an entry behind it");
        equal(Arrays.asList("answer"), one.words, "what it heard");
        equal(1, rig.missed(), "entries that count");
        equal(1, rig.listed(), "the list");
        rig.ends();
    }

    private static void twoProve() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks one = rig.server("47"), other = rig.near("47", "192.0.2.7");
        Said said = rig.types("47");
        equal("two", said.is, "the entry");
        for (PlayedNew.Asks each : Arrays.asList(one, other)) {
            equal(JoinWords.NO_MATCH, each.end, "each is over");
            each.joins();
        }
        rig.now();
        equal(1, rig.listed(), "the list");
        equal(1, rig.missed(), "entries that count");
        rig.ends();
    }

    private static void secondProof() {
        for (long after : new long[] { 4 * SECOND, 7 * SECOND }) {
            DeskRig rig = new DeskRig();
            PlayedNew.Asks one = rig.server("47"), other = rig.asks(rig.device("47"), false);
            other.waits = true;
            rig.hears(other, null);
            Said said = rig.types("47");
            rig.later(after);
            equal(null, said.is, "the first still asks around");
            other.proves();
            one.joins();
            rig.now();
            equal("two", said.is, "the entry");
            equal(1, rig.listed(), "the list");
            equal(null, one.list(), "what the first got");
            rig.ends();
        }
    }

    private static void heldBack() {
        DeskRig rig = new DeskRig();
        for (int i = 0; i < 2; i++) {
            rig.server("1" + i);
            rig.desk.decline();
            rig.now();
        }
        equal(false, rig.desk.quiet(), "two came to nothing");
        PlayedNew.Asks one = rig.asks(rig.device("47"), false);
        one.waits = true;
        rig.hears(one, null);
        Said said = rig.types("47");
        rig.later(JoinWords.OTHERS_MS);
        equal("no-match", said.is, "the entry");
        equal(JoinWords.NO_MATCH, one.end, "it is over");
        rig.later(SECOND);
        one.proves();
        one.joins();
        rig.now();
        equal(1, rig.listed(), "the list");
        equal(true, rig.desk.quiet(), "it counts like a wrong one");
        rig.ends();
    }

    private static void noLastWord() {
        for (boolean ends : new boolean[] { false, true }) {
            DeskRig rig = new DeskRig();
            PlayedNew.Asks one = rig.server("47");
            Said said = rig.types("47");
            if (ends) {
                one.ends(JoinWords.CANCELLED);
                rig.now();
            } else {
                rig.later(JoinWords.JOIN_MS - 1);
                equal(null, said.is, "its last word may still come");
                rig.later(1);
                equal(JoinWords.NO_MATCH, one.end, "it is over");
            }
            equal("no-match", said.is, "the entry");
            equal("", rig.shows(), "the page");
            equal(1, rig.missed(), "entries that count");
            equal(1, rig.listed(), "the list");
            PlayedNew.Asks next = rig.server("48");
            equal(null, rig.server("49").end, "both places are free");
            said = rig.types("48");
            rig.later(JoinWords.OTHERS_MS);
            rig.comesIn(next, said);
            rig.ends();
        }
    }

    // ------------------------------------------------------------------ what is written down

    private static void writtenFirst() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks one = rig.server("47");
        rig.phone.disk.full = true;
        equal("refused: unavailable", rig.types("47").is, "the entry");
        heardNothing(one, "it");
        equal(null, one.end, "it stands");
        rig.phone.disk.full = false;
        rig.comesIn(one, rig.types("47"));
        equal(2, rig.listed(), "the list");
        rig.ends();
    }

    private static void countsAfterTheEnd() {
        DeskRig rig = new DeskRig();
        for (int i = 0; i < 2; i++) {
            rig.server("1" + i);
            rig.desk.decline();
            rig.now();
        }
        PlayedNew.Asks one = rig.server("47");
        // Two steps write it: the file under another name, and its real name.
        rig.phone.killAt(1, Phone.When.AFTER);
        boolean killed = false;
        try { rig.types("12"); } catch (Phone.Killed end) { killed = true; }
        check(killed, "the app ends once the entry is written down");
        rig.time.settle();
        heardNothing(one, "it");
        equal(3, rig.missed(), "entries that count");
        rig.starts();
        equal(true, rig.desk.quiet(), "after the restart");
        rig.server("48");
        equal(Arrays.asList("rings", "rings", "rings"), rig.seen, "nothing rings for it");
        equal("1 quiet", rig.shows(), "it is held");
        rig.desk.stop();
    }

    private static void listUnwritten() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks one = rig.server("47"), other = rig.server("12");
        Said said = rig.types("47");
        rig.later(JoinWords.OTHERS_MS);
        rig.phone.disk.full = true;
        one.joins();
        rig.now();
        check(said.is != null && said.is.startsWith("refused: "), "the entry: " + said.is);
        equal(null, one.list(), "what it got");
        equal(JoinWords.UNAVAILABLE, one.end, "it is over");
        equal(JoinWords.UNAVAILABLE, other.end, "the other one too");
        rig.phone.disk.full = false;
        equal(1, rig.listed(), "the list");
        check(!rig.seen.contains("came"), "nobody came");
        PlayedNew.Asks next = rig.server("48");
        rig.comesIn(next, rig.types("48"));
        equal(2, rig.listed(), "the next one is in");
        rig.ends();
    }

    // ------------------------------------------------------------------ one request

    private static void triedOnce() {
        DeskRig rig = new DeskRig();
        PlayedNew device = rig.device("47");
        PlayedNew.Asks one = rig.hears(rig.asks(device, false), null);
        rig.types("48");
        PlayedNew.Asks meanwhile = rig.hears(rig.again(device, one), "192.0.2.7");
        equal(JoinWords.TAKEN, meanwhile.end, "while it is tried");
        rig.later(JoinWords.OTHERS_MS);
        equal(JoinWords.NO_MATCH, one.end, "it is over");
        for (String address : new String[] { null, "192.0.2.7" }) {
            PlayedNew.Asks again = rig.hears(rig.again(device, one), address);
            equal(JoinWords.UNAVAILABLE, again.end, "the same request again");
            equal("", rig.shows(), "the page");
            equal("none", rig.types("47").is, "its right digits");
            heardNothing(again, "it");
        }
        equal(1, rig.listed(), "the list");
        rig.ends();
    }

    private static void otherWay() {
        DeskRig rig = new DeskRig();
        PlayedNew device = rig.device("47");
        PlayedNew.Asks server = rig.hears(rig.asks(device, false), null);
        PlayedNew.Asks near = rig.hears(rig.again(device, server), "192.0.2.7");
        equal(JoinWords.TAKEN, server.end, "the first way");
        equal(null, near.end, "the second way");
        equal("1", rig.shows(), "it is one request");
        equal(Arrays.asList("rings"), rig.seen, "it rings once");
        check(!server.e.equals(near.e), "each talk has keys of its own");
        rig.desk.full(null); // the first way is refused from now on
        rig.now();
        Said said = rig.types("47");
        heardNothing(server, "the first way");
        rig.comesIn(near, said);
        equal(2, rig.listed(), "the list");
        rig.ends();
    }

    private static void otherWayTaken() {
        DeskRig rig = new DeskRig();
        PlayedNew device = rig.device("47");
        PlayedNew.Asks server = rig.hears(rig.asks(device, false), null), stranger = rig.near("12", "192.0.2.66");
        PlayedNew.Asks near = rig.hears(rig.again(device, server), "192.0.2.7");
        equal(JoinWords.TAKEN, near.end, "the second way");
        equal(null, server.end, "the first way");
        equal(null, stranger.end, "the other one");
        rig.desk.full(null);
        rig.now();
        equal("full", rig.types("47").is, "refused at the server and near");
        heardNothing(server, "it");
        heardNothing(stranger, "the other one");
        equal(0, rig.missed(), "entries that count");
        rig.ends();
    }

    private static void removed() {
        DeskRig rig = new DeskRig();
        PlayedNew old = rig.device("47");
        PlayedNew.Asks first = rig.hears(rig.asks(old, false), null);
        Said said = rig.types("47");
        // A second test installation with the same key has not sent the first final word.
        Map<String, byte[]> beforeJoin = new LinkedHashMap<>(old.phone.disk.files);
        first.joins();
        rig.now();
        equal("in", said.is, "the entry");
        first.ends(JoinWords.DONE);
        equal(null, rig.speaker.remove(old.key, NONE, NONE).why, "it is taken out");
        rig.restarts();
        List<Object> before = rig.list();
        old.phone.disk.files.clear();
        old.phone.disk.files.putAll(beforeJoin);
        old.phone.start();
        old.phone.speak();
        PlayedNew.Asks back = rig.hears(rig.asks(old, false), null);
        equal("1", rig.shows(), "it asks again");
        said = rig.types("47");
        check(back.proven != null, "its digits were right");
        back.joins();
        rig.now();
        equal("no-match", said.is, "the entry");
        equal(JoinWords.NO_MATCH, back.end, "it is over");
        equal(null, back.list(), "what it got");
        equal(before, rig.list(), "the list");
        equal(false, rig.speaker.trusts(old.key), "it is out");
        rig.ends();
    }

    // ------------------------------------------------------------------ the places

    private static void ownNear() {
        DeskRig rig = new DeskRig();
        List<PlayedNew.Asks> strangers = Arrays.asList(rig.server("11"), rig.server("47"));
        PlayedNew device = rig.device("47");
        PlayedNew.Asks refused = rig.hears(rig.asks(device, false), null);
        equal(JoinWords.FULL, refused.end, "at the server");
        PlayedNew.Asks own = rig.hears(rig.again(device, refused), "192.0.2.7");
        equal("3 full", rig.shows(), "the page");
        rig.comesIn(own, rig.types("47"));
        for (PlayedNew.Asks one : strangers) heardNothing(one, "a stranger");
        equal(2, rig.listed(), "the list");
        rig.ends();
    }

    private static void crowded() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks one = rig.server("11"), other = rig.server("12"), own = rig.server("47");
        equal(JoinWords.FULL, own.end, "the third");
        for (String digits : new String[] { "47", "11", "12" }) equal("full", rig.types(digits).is, "the entry");
        heardNothing(one, "the first");
        heardNothing(other, "the second");
        equal(0, rig.missed(), "entries that count");
        rig.ends();
    }

    private static void refusalEnds() {
        DeskRig rig = new DeskRig();
        rig.desk.full(null);
        rig.later(2 * MINUTE);
        rig.desk.full(null);
        rig.later(2 * MINUTE);
        PlayedNew.Asks one = rig.server("47");
        rig.later(JoinWords.OPEN_MS - 2 * MINUTE - 1);
        equal("1 full", rig.shows(), "five minutes are not over");
        equal("full", rig.types("47").is, "the entry");
        heardNothing(one, "it");
        rig.later(1);
        equal("1", rig.shows(), "five minutes after the last one");
        rig.comesIn(one, rig.types("47"));
        rig.ends();
    }

    private static void refusedNear() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks own = rig.server("47"), near = rig.near("47", "192.0.2.66"), third = rig.near("47", "192.0.2.67");
        equal(JoinWords.FULL, third.end, "the third");
        equal("2", rig.shows(), "the page");
        equal("two", rig.types("47").is, "the entry");
        equal(Arrays.asList("answer"), own.words, "the one at the server was asked");
        equal(Arrays.asList("answer"), near.words, "and the one near");
        equal(1, rig.listed(), "the list");
        rig.ends();
    }

    private static void refusedBoth() {
        DeskRig rig = new DeskRig();
        rig.near("12", "192.0.2.67");
        rig.desk.full("192.0.2.67");
        rig.now();
        rig.desk.full(null);
        rig.now();
        PlayedNew.Asks server = rig.server("47");
        Said said = rig.types("90");
        rig.later(JoinWords.OTHERS_MS);
        equal("no-match", said.is, "the address that is held asked twice: near is not refused");
        heardNothing(server, "the one at the server");
        PlayedNew.Asks near = rig.near("48", "192.0.2.67");
        rig.desk.full("192.0.2.68");
        rig.now();
        equal("full", rig.types("48").is, "refused at both");
        heardNothing(server, "the one at the server");
        heardNothing(near, "the one near");
        equal(1, rig.missed(), "entries that count");
        rig.ends();
    }

    // ------------------------------------------------------------------ the code

    private static void scanPlace() {
        DeskRig rig = new DeskRig();
        List<PlayedNew.Asks> others = Arrays.asList(rig.server("47"), rig.server("12"), rig.near("47", "192.0.2.66"));
        String code = rig.desk.openCode();
        PlayedNew.Asks own = rig.scans("47", code);
        equal(null, own.end, "it is held beside them");
        equal(Arrays.asList("here"), own.words, "it is told to show its digits");
        equal("1 scanned", rig.shows(), "the page");
        equal(JoinWords.FULL, rig.scans("48", code).end, "a second one with that code");
        rig.comesIn(own, rig.types("47"));
        for (PlayedNew.Asks one : others) {
            heardNothing(one, "another");
            equal(null, one.end, "another stands");
        }
        equal(2, rig.listed(), "the list");
        rig.ends();
    }

    private static void scanEnds() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks own = rig.scans("47", rig.desk.openCode());
        rig.later(SECOND);
        own.ends(null);
        rig.now();
        equal("", rig.shows(), "the page");
        rig.later(2 * MINUTE);
        PlayedNew.Asks other = rig.server("47");
        rig.desk.openCode();
        equal("scan", rig.types("47").is, "also when the code is opened again");
        heardNothing(other, "another");
        rig.later(JoinWords.OPEN_MS - 2 * MINUTE - SECOND - 1);
        equal("scan", rig.types("47").is, "five minutes are not over");
        equal(0, rig.missed(), "entries that count");
        rig.later(1);
        rig.comesIn(other, rig.types("47"));
        rig.ends();
    }

    private static void codeOnce() {
        DeskRig rig = new DeskRig();
        String first = rig.desk.openCode(), second = rig.desk.openCode();
        check(!first.equals(second), "a new value each time");
        equal(JoinWords.UNAVAILABLE, rig.scans("47", first).end, "the one before");
        PlayedNew.Asks own = rig.scans("47", second);
        rig.comesIn(own, rig.types("47"));
        equal(JoinWords.UNAVAILABLE, rig.scans("48", second).end, "somebody came in with it");
        equal("", rig.shows(), "the page");
        rig.ends();
    }

    private static void codeClosed() {
        DeskRig rig = new DeskRig();
        String code = rig.desk.openCode();
        rig.desk.codeClosed();
        rig.later(Desk.CODE_MS - 1);
        PlayedNew.Asks own = rig.scans("47", code);
        equal(null, own.end, "five minutes are not over");
        own.ends(null);
        rig.later(1);
        equal(JoinWords.UNAVAILABLE, rig.scans("48", code).end, "five minutes after it was closed");
        rig.ends();
    }

    // ------------------------------------------------------------------ digits that wait

    private static void waits() {
        DeskRig rig = new DeskRig(false);
        PlayedNew.Asks one = rig.server("47");
        Said said = rig.types("47");
        check(rig.desk.waits() != null && !rig.desk.checking(), "they wait");
        rig.later(JoinWords.FRESH_MS - 1);
        equal(null, said.is, "still");
        heardNothing(one, "it");
        equal(0, rig.missed(), "entries that count");
        rig.later(1);
        check(rig.desk.waits() == null && rig.desk.checking(), "now they are tried");
        rig.comesIn(one, said);
        rig.ends();
    }

    private static void waitLost() {
        DeskRig rig = new DeskRig(false);
        PlayedNew.Asks one = rig.server("47");
        Said first = rig.enters("47"), second = rig.enters("47");
        rig.later(SECOND);
        rig.reach.reached(false);
        rig.now();
        equal("none", first.is, "the entry");
        equal("none", second.is, "the one behind it");
        heardNothing(one, "it");
        equal(0, rig.missed(), "entries that count");
        rig.reach.reached(true);
        Said third = rig.types("47");
        rig.later(JoinWords.FRESH_MS - 1);
        equal(null, third.is, "the time begins anew");
        rig.later(1);
        rig.comesIn(one, third);
        rig.ends();
    }

    private static void away() {
        DeskRig rig = new DeskRig();
        PlayedNew.Asks server = rig.server("47");
        rig.reach.reached(false);
        rig.now();
        equal("full", rig.types("47").is, "nobody asks on the own network");
        PlayedNew.Asks near = rig.near("47", "192.0.2.7");
        rig.comesIn(near, rig.types("47"));
        heardNothing(server, "the one at the server");
        equal(0, rig.missed(), "entries that count");
        rig.ends();
    }

    private static void waitAndScan() {
        DeskRig rig = new DeskRig(false);
        PlayedNew.Asks one = rig.server("47");
        String group = rig.desk.group(), code = rig.desk.openCode();
        Said first = rig.enters("47"), second = rig.enters("47");
        rig.now();
        PlayedNew.Asks own = rig.scans("93", code);
        equal("none", first.is, "what waited");
        equal("none", second.is, "and what stood behind it");
        check(!group.equals(rig.desk.group()), "the page is at another entry");
        heardNothing(one, "the other one");
        equal(0, rig.missed(), "entries that count");
        rig.comesIn(own, rig.types("93"));
        heardNothing(one, "the other one");
        rig.ends();
    }

    private static void takenBack() {
        DeskRig rig = new DeskRig(false);
        PlayedNew.Asks one = rig.server("47");
        Said said = rig.types("48");
        String name = rig.desk.waits();
        rig.desk.cancelEntry("another");
        rig.desk.cancelEntry(null);
        rig.now();
        equal(name, rig.desk.waits(), "by another name nothing is taken back");
        rig.desk.cancelEntry(name);
        rig.now();
        equal("none", said.is, "the entry");
        equal("1", rig.shows(), "who asks stands");
        Said next = rig.types("47");
        rig.desk.cancelEntry(name);
        rig.now();
        check(rig.desk.waits() != null && !name.equals(rig.desk.waits()), "each has a name of its own");
        rig.later(JoinWords.FRESH_MS);
        equal(null, rig.desk.waits(), "it is tried");
        rig.desk.cancelEntry(name);
        rig.comesIn(one, next);
        rig.ends();
    }

    private static void waitAndRefusal() {
        DeskRig rig = new DeskRig(false);
        PlayedNew.Asks one = rig.server("47");
        Said said = rig.types("47");
        rig.desk.full(null);
        rig.now();
        check(rig.desk.waits() != null, "they wait on");
        rig.later(JoinWords.FRESH_MS);
        equal("full", said.is, "the entry");
        heardNothing(one, "it");
        equal(null, one.end, "it stands");
        equal(0, rig.missed(), "entries that count");
        rig.ends();
    }

    // ------------------------------------------------------------------ the app ends

    private static void endsWithTheApp() {
        DeskRig rig = new DeskRig(false);
        PlayedNew.Asks one = rig.server("47");
        Said waits = rig.types("47");
        rig.ends();
        equal("refused: conflict", waits.is, "digits that waited");
        heardNothing(one, "it");
        equal(JoinWords.UNAVAILABLE, one.end, "it is over");
        equal(0, rig.missed(), "entries that count");

        rig = new DeskRig();
        one = rig.server("47");
        rig.desk.openCode();
        rig.desk.codeClosed();
        rig.desk.full("192.0.2.66");
        rig.now();
        PlayedNew.Asks near = rig.near("48", "192.0.2.7");
        Said tried = rig.types("48");
        near.joins();
        rig.ends();
        equal("refused: conflict", tried.is, "digits that were tried");
        equal(1, rig.listed(), "the list");
        equal(null, near.list(), "what it got");
        equal(JoinWords.UNAVAILABLE, rig.server("49").end, "who comes after that");
    }

    // ------------------------------------------------------------------ how often

    private static PlayedNew in(DeskRig rig) {
        PlayedNew one = rig.device("47");
        PlayedNew.Asks asks = rig.hears(rig.asks(one, false), null);
        Said said = rig.types("47");
        asks.joins();
        rig.now();
        equal("in", said.is, "the entry");
        asks.ends(JoinWords.DONE);
        rig.now();
        return one;
    }

    private static void looks() {
        DeskRig rig = new DeskRig();
        PlayedNew one = in(rig), stranger = rig.device("48");
        rig.later(MINUTE);
        String other = People.sign("nobody", "nothing");
        for (int i = 1; i < Again.LOOKS_A_MINUTE; i++) {
            PlayedNew.Asks asks = rig.wantsList(stranger, other);
            equal(JoinWords.UNAVAILABLE, asks.end, "a stranger");
        }
        PlayedNew.Asks last = rig.wantsList(one, null);
        equal(Arrays.asList("list"), last.words, "the last look of this minute");
        last.ends(JoinWords.DONE);
        equal(JoinWords.UNAVAILABLE, rig.wantsList(one, null).end, "one more");
        rig.later(MINUTE);
        PlayedNew.Asks next = rig.wantsList(one, null);
        equal(Arrays.asList("list"), next.words, "a minute later");
        next.ends(JoinWords.DONE);
        rig.ends();
    }

    private static void ways() {
        DeskRig rig = new DeskRig();
        for (int minute = 0; minute < 2; minute++) {
            for (int i = 0; i <= Again.WAYS_A_MINUTE; i++) {
                PlayedNew.Asks asks = rig.wantsList(rig.device("47"), null);
                equal(Arrays.asList("unknown"), asks.words, "nobody knows it");
                asks.sealed.say(Json.map("t", "way", "way", rig.list()));
                rig.now();
                boolean more = i == Again.WAYS_A_MINUTE;
                equal(more ? 1 : 2, asks.words.size(), "the answer to its way");
                equal(more ? JoinWords.UNAVAILABLE : null, asks.end, "its talk");
                asks.ends(JoinWords.DONE);
            }
            rig.later(MINUTE);
        }
        equal(1, rig.listed(), "the list");
        rig.ends();
    }

    private static void goneAnswers() {
        DeskRig rig = new DeskRig();
        PlayedNew old = in(rig);
        equal(null, rig.speaker.remove(old.key, NONE, NONE).why, "it is taken out");
        rig.later(MINUTE);
        for (int i = 0; i <= Desk.LISTS_A_MINUTE; i++) {
            PlayedNew.Asks asks = rig.server("47");
            asks.gone(old.key);
            rig.now();
            equal(Arrays.asList("gone"), asks.words, "the answer");
            equal(i == Desk.LISTS_A_MINUTE, asks.list("gone").isEmpty(), "answer " + i);
            asks.ends(null);
            rig.now();
        }
        rig.later(MINUTE);
        PlayedNew.Asks asks = rig.server("47");
        asks.gone(old.key);
        rig.now();
        check(!asks.list("gone").isEmpty(), "a minute later");
        rig.ends();
    }
}
