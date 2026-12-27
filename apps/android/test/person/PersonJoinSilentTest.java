// Owns: a phone whose key in its My ID does not open while it joins another one: it says so, comes in with a key of its own, and a key that opens
// again before the new list came is the one of the My ID it is in, which hears of a leaving only once that list is there.
// Never: joining with a key that opens (PersonJoinTest), or the key store's own rules (PersonStoreTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.PersonJoinTest.Play;
import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

public class PersonJoinSilentTest {
    private static final long SECOND = 1_000, MINUTE = PersonServiceTest.MINUTE;

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("while it asks, and after a no, it says what is wrong with its key; then it comes in with a new one", PersonJoinSilentTest::saysSo);
        tests.put("the app ends after it was let in: with the next start it is in, listed once", PersonJoinSilentTest::ends);
        tests.put("its key opens while a request stands: once that is cancelled it speaks again", PersonJoinSilentTest::looksAgain);
        tests.put("its key opens before the list came: it leaves the old My ID with it, once the list is there", PersonJoinSilentTest::leavesLater);
        tests.put("its key opens, and the one that let it in is removed there: for a list without that one it leaves nothing, and asks on", PersonJoinSilentTest::asksOn);
        tests.put("its key opens, and the other one never let it in: it stays in the My ID it is in", PersonJoinSilentTest::stays);
        tests.put("its key opens at the press: without the person's yes it stays where it is, and speaks", PersonJoinSilentTest::atThePress);
        tests.put("a request that stopped does not keep a key that opens again from speaking", PersonJoinSilentTest::afterAStop);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(Json.map("name", name));
        PersonLineTest.all("silent", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person join, silent key");
    }

    /** A phone in a My ID with a laptop; from this start on its key there does not open, or was made on another phone. */
    private static Play silent(boolean copied) { return silent(Play.moves(), copied); }

    private static Play silent(Play play, boolean copied) {
        play.phone.service.stop();
        if (copied) play.phone.phone.seal.forget(); else play.phone.phone.seal.shuts();
        play.restarted();
        play.world.later(10 * SECOND);
        equal(copied ? "copied" : "sealed", play.phone.is(), "it says what is wrong");
        return play;
    }

    /** It speaks in the My ID it was in, with the key it had, and nobody there heard of a leaving. */
    private static void speaks(Play play, String root, String me) {
        speaksThere(play, root, me);
        equal(1, play.in(0).size(), "devices in the list of the other one");
    }

    private static void speaksThere(Play play, String root, String me) {
        check(play.laptop.online(play.phone), "the laptop has its line"); // before anybody looks at the phone, which would try the key as well
        equal("in", play.phone.is(), "the phone");
        equal(root, play.phone.root(), "its My ID");
        equal(me, play.phone.me(), "its key");
        check(play.laptop.in().contains(me), "the laptop heard of no leaving");
        PersonServiceTest.met(play.phone, play.laptop);
    }

    private static void saysSo() {
        for (boolean copied : new boolean[] { false, true }) {
            Play play = silent(copied);
            String is = play.phone.is(), me = play.phone.me();
            play.types(true);
            play.digits();
            equal(is, play.phone.is(), "while it asks");
            play.old[0].last().declines();
            play.world.later(SECOND);
            equal("declined", play.stop(), "the person said no");
            // Creating the new key restores the keystore alias. The old key still does not open, but no alias is missing now.
            equal("sealed", play.phone.is(), "after a no");
            equal(me, play.phone.me(), "no replacement after a no");
            Heard.of(play.world, answer -> play.phone.service.join(play.old[0].number(), null, false, answer)).bad();
            play.types(true);
            play.lets(0);
            play.world.later(MINUTE);
            play.isIn();
            check(!me.equals(play.phone.me()), "a new key");
            equal(2, play.in(0).size(), "it is listed once");
        }
    }

    private static void ends() {
        for (boolean copied : new boolean[] { false, true }) {
            Play play = silent(copied);
            String root = play.phone.root();
            letInWithoutAList(play);
            equal(root, play.phone.root(), "without the list it is where it was");
            back(play);
            play.stopped();
            play.world.later(2 * MINUTE);
            play.isIn();
            equal(2, play.in(0).size(), "it is listed once");
        }
    }

    /** The other device writes it into its list and goes off before the list went out. */
    private static void letInWithoutAList(Play play) {
        play.types(true);
        play.old[0].losesList = true;
        play.old[0].atServer = false;
        play.lets(0);
        equal(2, play.in(0).size(), "it was let in");
    }

    private static void back(Play play) {
        play.old[0].losesList = false;
        play.old[0].atServer = true;
    }

    private static void looksAgain() {
        Play play = silent(false);
        String root = play.phone.root(), me = play.phone.me();
        play.types(true);
        play.phone.phone.seal.opens();
        play.world.later(MINUTE);
        play.digits();
        play.phone.service.joinCancel();
        play.world.later(MINUTE);
        speaks(play, root, me);
    }

    private static void leavesLater() {
        Play play = silent(false);
        String root = play.phone.root(), me = play.phone.me();
        letInWithoutAList(play);
        play.phone.phone.seal.opens();
        play.stopped();
        play.world.later(MINUTE);
        equal(root, play.phone.root(), "nobody gave it a list yet");
        check(play.laptop.in().contains(me), "the laptop heard of no leaving");
        back(play);
        play.phone.service.wake();
        play.world.later(10 * MINUTE);
        play.isIn();
        equal(2, play.in(0).size(), "it is listed once");
        check(!play.laptop.in().contains(me), "the laptop heard that it left");
        equal("in", play.laptop.is(), "the laptop");
    }

    private static void asksOn() {
        Phone[] mine = PersonServiceTest.together(2);
        Play play = new Play(2, mine[0], mine[1]);
        PersonServiceTest.met(play.phone, play.laptop);
        silent(play, false);
        String root = play.phone.root(), me = play.phone.me();
        TreeSet<String> key = play.in(0);
        play.types(true);
        play.old[0].losesList = true;
        play.old[0].atServer = false;
        play.lets(0);
        TreeSet<String> now = play.in(0);
        now.removeAll(key);
        equal(1, now.size(), "it was let in");
        List<String> stays = new ArrayList<>(now);
        play.old[0].phone.tells(play.old[1].phone);
        check(play.old[1].phone.speaker.remove(play.old[0].me(), stays, stays).entry != null, "the other device removes the one that let it in, and keeps the phone");
        play.phone.phone.seal.opens();
        play.stopped();
        play.world.later(2 * MINUTE);
        check(Collections.frequency(play.old[1].again, "list") > 1, "it asks on after the first list: " + play.old[1].again);
        equal(null, play.stop(), "the first list did not stop it");
        play.world.later(8 * MINUTE);
        equal("nobody", play.stop(), "it used up its retries");
        speaksThere(play, root, me);
    }

    private static void stays() {
        Play play = silent(false);
        String root = play.phone.root(), me = play.phone.me();
        play.old[0].holdsJoin = true;
        play.types(true);
        play.lets(0);
        play.phone.phone.seal.opens();
        play.stopped();
        play.world.later(2 * MINUTE);
        equal("late", play.stop(), "it says that it did not come in");
        speaks(play, root, me);
    }

    private static void atThePress() {
        Play play = silent(false);
        String root = play.phone.root(), me = play.phone.me();
        play.phone.phone.seal.opens();
        Heard.of(play.world, answer -> play.phone.service.join(play.old[0].number(), null, false, answer)).bad();
        equal("in", play.phone.is(), "it speaks at once");
        equal(null, play.phone.view().get("joining"), "a request");
        play.world.later(MINUTE);
        equal(0, play.old[0].talks.size(), "requests");
        speaks(play, root, me);
    }

    private static void afterAStop() {
        Play play = silent(false);
        String root = play.phone.root(), me = play.phone.me();
        play.types(true);
        play.old[0].last().declines();
        play.world.later(SECOND);
        equal("declined", play.stop(), "the person said no");
        play.phone.phone.seal.opens();
        play.world.later(MINUTE);
        speaks(play, root, me);
    }
}
