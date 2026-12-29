// Owns: a phone that joins and phones that let it in over both ways at once (My ID, 29.12.2026), as whole apps: the new way (PlayedAir) beside
// the server's: four digits, their first two on an older version, the code, the copied link, and above all two answers in the same moment,
// step by step in every order: one device is stored, once, and nothing rings twice.
// Never: the server's way alone (PersonJoinTest, PersonLetsInTest), the ceremony of the new one (relay/find).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.Says;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;

public final class PersonLanesTest {
    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;
    private static int checks;

    public static void main(String[] args) throws Exception {
        fourDigits(true);
        fourDigits(false);
        olderTakes();
        olderAsks();
        wrong();
        overThree();
        declined();
        sameDevice();
        sameMoment();
        code();
        link();
        linkNo();
        stopped();
        lost();
        nobody();
        System.out.println("person lanes: " + checks + " checks");
        System.exit(0);
    }

    private static void check(boolean holds, String what) { checks++; if (!holds) throw new AssertionError(what); }
    private static void equal(Object want, Object is, String what) { check(Objects.equals(want, is), what + ": " + is + ", not " + want); }
    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return value == null ? Json.map() : (Map<String, Object>) value; }

    /** The office, and more that are in already, and a new phone. */
    private static final class Play {
        final World world = new World();
        final Home office, phone;
        final Home[] in;

        /** `older`: whose version knows the server's way alone. */
        Play(int count, boolean server, String... older) {
            world.air = new PlayedAir(world.time);
            world.older.addAll(Arrays.asList(older));
            Phone[] phones = PersonServiceTest.together(count);
            in = new Home[count];
            String[] names = { "Office", "Tablet" };
            for (int i = 0; i < count; i++) in[i] = world.home(names[i], phones[i]);
            office = in[0];
            phone = world.home("Phone", new Phone());
            if (!server) { phone.server = Says.AWAY; for (Home one : in) one.server = Says.AWAY; }
            for (Home one : in) one.start();
            phone.start();
            world.later(MINUTE);
        }

        Play types() { return joins((String) office.view().get("number"), null); }
        Play joins(String number, String url) {
            equal(Json.map("ok", true), Heard.of(world, answer -> phone.service.join(number, url, false, answer)).good(), "pressed");
            world.later(5 * SECOND);
            return this;
        }

        Map<String, Object> joining() { return cast(phone.page().get("joining")); }
        Map<String, Object> asking(Home at) { return cast(at.page().get("asking")); }
        Map<String, Object> enter(Home at, String digits) {
            Heard heard = at.enter(digits);
            world.later(2 * SECOND);
            return heard.good();
        }

        /** It is in, everywhere, once. */
        void isIn(String when) {
            world.later(2 * MINUTE);
            equal("in", phone.is(), when + ": the phone");
            TreeSet<String> all = new TreeSet<>(Collections.singleton(phone.me()));
            for (Home one : in) all.add(one.me());
            List<Home> homes = new ArrayList<>(Arrays.asList(in));
            homes.add(phone);
            for (Home one : homes) {
                equal(office.root(), one.root(), when + ": the My ID of " + one.name);
                equal(all, one.in(), when + ": whom " + one.name + " knows");
                equal(all.size(), ((List<?>) one.view().get("devices")).size(), when + ": the rows at " + one.name);
                int adds = 0;
                for (Object row : (List<?>) one.view().getOrDefault("news", Collections.emptyList())) if ("added".equals(((Map<?, ?>) row).get("what")) && "Phone".equals(((Map<?, ?>) row).get("device"))) adds++;
                check(adds <= 1, when + ": added " + adds + " times at " + one.name);
                equal(null, one.view().get("asking"), when + ": somebody still asks at " + one.name);
            }
            equal(null, joining().get("stop"), when + ": a stop");
        }
        void isOut() {
            equal("ask", phone.is(), "the phone");
            for (Home one : in) equal(in.length, one.in().size(), "whom " + one.name + " knows");
        }
        /** How often a new request rang there. */
        int rang(Home at) { int rang = 0; for (String one : at.rings) if (!one.equals("-")) rang++; return rang; }
    }

    // ------------------------------------------------------------------ the four digits

    /** `server` false: it is away for good, and nothing misses it. */
    private static void fourDigits(boolean server) {
        Play play = new Play(1, server).types();
        equal("4217", play.joining().get("digits"), "what stands on the new phone");
        Map<String, Object> asking = play.asking(play.office);
        equal(1L, ((Number) asking.get("count")).longValue(), "how many ask");
        equal(4, asking.get("digits"), "how many places");
        equal(3, asking.get("left"), "how many tries");
        equal("phone", asking.get("kind"), "what asks");
        equal(null, cast(play.office.view().get("asking")).get("entry"), "a page that takes no digits");
        play.world.later(30 * SECOND);
        equal(1, play.rang(play.office), "rings");
        equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, "4217"), "the answer");
        play.isIn("four digits, server " + server);
        equal(1, play.rang(play.office), "rings, at the end");
    }

    /** The office has an older version: the first two let the phone in. */
    private static void olderTakes() {
        Play play = new Play(1, true, "Office").types();
        equal("4217", play.joining().get("digits"), "what stands on the new phone");
        equal(true, play.joining().get("older"), "it says that two are enough");
        equal(null, play.asking(play.office).get("digits"), "the older one asks for two");
        equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, "42"), "the answer");
        play.isIn("older takes");
    }

    /** The new phone has an older version: it shows two, and the office takes them. */
    private static void olderAsks() {
        Play play = new Play(1, true, "Phone").types();
        String two = (String) play.joining().get("digits");
        equal(2, two.length(), "what stands on the older one");
        equal(null, play.asking(play.office).get("digits"), "places");
        equal(1, play.rang(play.office), "rings");
        equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, two), "the answer");
        play.isIn("older asks");
    }

    private static void wrong() {
        Play play = new Play(1, true).types();
        equal(Json.map("no", "no-match", "left", 2), play.enter(play.office, "4218"), "the first");
        equal(2, play.asking(play.office).get("left"), "tries that are left");
        equal("4217", play.joining().get("digits"), "the digits still stand");
        equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, "4217"), "the second");
        play.isIn("one wrong");
    }

    private static void overThree() {
        Play play = new Play(1, true).types();
        play.enter(play.office, "0001");
        play.enter(play.office, "0002");
        equal("scan", play.enter(play.office, "0003").get("no"), "the third");
        equal("no-match", play.joining().get("stop"), "what the new phone says");
        equal(Json.map(), play.asking(play.office), "nobody asks any more");
        play.isOut();
        play.world.air.next = "9035";
        equal(Json.map("ok", true), Heard.of(play.world, play.phone.service::joinAgain).good(), "new numbers");
        play.world.later(5 * SECOND);
        equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, "9035"), "the next request");
        play.isIn("after three wrong");
    }

    private static void declined() {
        Play play = new Play(1, true).types();
        play.office.service.decline();
        play.world.later(2 * SECOND);
        equal(Json.map(), play.asking(play.office), "nobody asks any more");
        play.world.later(6 * MINUTE);
        equal("late", play.joining().get("stop"), "what the new phone says");
        equal(Json.map(), play.asking(play.office), "nobody asks any more, later");
        equal(1, play.rang(play.office), "rings");
        play.isOut();
    }

    /** One device hears it both ways, and in either order: one request, one ring. */
    private static void sameDevice() {
        for (long slow : new long[] {0, 1, 300, 3_000, 12_000}) {
            Play play = new Play(1, true);
            play.world.air.slow = slow;
            play.types();
            play.world.later(30 * SECOND);
            equal(1L, ((Number) play.asking(play.office).get("count")).longValue(), "how many ask, air " + slow);
            equal(4, play.asking(play.office).get("digits"), "places, air " + slow);
            equal(1, play.rang(play.office), "rings, air " + slow);
            play.world.air.slow = 0;
            equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, "4217"), "the answer, air " + slow);
            play.isIn("one device, air " + slow);
            equal(1, play.rang(play.office), "rings at the end, air " + slow);
        }
    }

    // ------------------------------------------------------------------ two answers in the same moment

    /** The office types four and the tablet, an older version, the first two. Between the two answers stand 0, 1, 2 ... steps of the first. */
    private static void sameMoment() {
        int newWay = 0, oldWay = 0;
        for (long slow : new long[] {0, 1, 40}) for (boolean officeFirst : new boolean[] {true, false}) for (int steps = 0; steps < 60; steps++) {
            String when = (officeFirst ? "four first, " : "two first, ") + steps + " steps between, air " + slow;
            Play play = new Play(2, true, "Tablet").types();
            Home tablet = play.in[1];
            play.world.air.slow = slow;
            equal(4, play.asking(play.office).get("digits"), when + ": places at the office");
            check(play.asking(tablet).get("kind") != null, when + ": the tablet hears it");
            Heard four = new Heard(), two = new Heard();
            Runnable office = () -> play.office.service.enter("4217", null, true, four), other = () -> tablet.service.enter("42", null, true, two);
            (officeFirst ? office : other).run();
            boolean goes = true;
            for (int i = 0; i < steps && goes; i++) goes = play.world.time.one() || play.world.time.step(play.world.time.at + slow);
            (officeFirst ? other : office).run();
            play.world.later(5 * SECOND);
            play.isIn(when);
            int said = ("ok".equals(word(four)) ? 1 : 0) + ("ok".equals(word(two)) ? 1 : 0);
            equal(1, said, when + ": who was told that it is in (" + word(four) + ", " + word(two) + ")");
            if ("ok".equals(word(four))) newWay++; else oldWay++;
            check(play.rang(play.office) <= 1 && play.rang(tablet) <= 1, when + ": rings");
        }
        check(newWay > 5 && oldWay > 5, "both ways won: " + newWay + " and " + oldWay);
        System.out.println("  the same moment: 360 orders, the new way was first in " + newWay + ", the old one in " + oldWay);
    }
    private static String word(Heard heard) { return !heard.came() ? "nothing" : heard.no != null ? heard.no.code : heard.is.containsKey("ok") ? "ok" : (String) heard.is.get("no"); }

    // ------------------------------------------------------------------ the code and the link

    private static void code() {
        for (boolean server : new boolean[] {true, false}) {
            Play play = new Play(1, server);
            String url = play.office.service.openCode();
            check(url.contains("#id2."), "the new code");
            equal(url, play.office.service.openCode(), "it stands while nobody used it");
            play.joins(null, url);
            equal(0, play.rang(play.office), "a scan needs no answer, so nothing rings");
            play.isIn("scanned, server " + server);
            check(!url.equals(play.office.service.openCode()), "the next one gets a code of its own");
            Home guest = play.world.home("Guest", new Phone()).start();
            Heard.of(play.world, answer -> guest.service.join(null, url, false, answer)).good();
            play.world.later(2 * MINUTE);
            check(!"in".equals(guest.is()), "a used code lets nobody in");
            equal("scan", cast(guest.page().get("joining")).get("stop"), "what the guest reads");
            equal(2, play.office.in().size(), "whom the office knows");
        }
    }

    private static void link() {
        Play play = new Play(1, false);
        String url = play.office.service.link();
        check(!url.equals(play.office.service.openCode()), "the link has a value of its own");
        play.joins(null, url);
        play.isOut();
        equal(1, play.rang(play.office), "it asks");
        Map<String, Object> tap = cast(play.asking(play.office).get("tap"));
        equal("Phone", tap.get("name"), "who asks");
        equal(null, cast(play.office.view().get("asking")).get("tap"), "a page that takes no yes");
        equal("forbidden", Heard.of(play.world, answer -> play.office.service.own((String) tap.get("id"), true, false, answer)).bad(), "a yes without a finger");
        Heard yes = Heard.of(play.world, answer -> play.office.service.own((String) tap.get("id"), true, true, answer));
        play.world.later(2 * SECOND);
        equal(Json.map("ok", true, "device", "Phone"), yes.good(), "the answer");
        play.isIn("link");
    }

    private static void linkNo() {
        Play play = new Play(1, false);
        String url = play.office.service.link();
        play.joins(null, url);
        Map<String, Object> tap = cast(play.asking(play.office).get("tap"));
        Heard.of(play.world, answer -> play.office.service.own((String) tap.get("id"), false, true, answer)).good();
        play.world.later(2 * SECOND);
        play.isOut();
        check(play.joining().get("stop") != null, "the new phone hears of it");
        equal(Json.map(), play.asking(play.office), "nobody asks any more");
        equal("none", Heard.of(play.world, answer -> play.office.service.own((String) tap.get("id"), true, true, answer)).good().get("no"), "a yes after the no");
        play.isOut();
        check(!url.equals(play.office.service.link()), "the next link is another one");
    }

    // ------------------------------------------------------------------ what goes wrong

    /** The person gives up on the new phone at any step: it is in, everywhere, or nowhere. */
    private static void stopped() {
        int in = 0;
        for (int steps = 0; steps < 40; steps++) {
            Play play = new Play(1, false).types();
            play.office.service.enter("4217", null, true, new Heard());
            boolean goes = true;
            for (int i = 0; i < steps && goes; i++) goes = play.world.time.one() || play.world.time.step(play.world.time.at);
            play.phone.service.joinCancel();
            play.world.later(MINUTE);
            boolean listed = play.office.in().size() == 2, is = "in".equals(play.phone.is());
            check(!is || listed, steps + " steps: in without the office");
            if (is) { in++; play.isIn(steps + " steps, then cancelled"); }
        }
        check(in > 0 && in < 40, "some were in time: " + in);
    }

    /** Right digits, and the list does not come: the phone does not say that it is in, and gets it with the next press. */
    private static void lost() {
        Play play = new Play(1, true);
        play.world.air.losesDone = true;
        play.types();
        equal(Json.map("ok", true, "device", "Phone"), play.enter(play.office, "4217"), "what the office says");
        play.world.later(2 * SECOND);
        check(!"in".equals(play.phone.is()), "the phone has no list yet");
        equal(null, play.joining().get("digits"), "the digits are used");
        play.world.air.losesDone = false;
        play.world.later(6 * MINUTE);
        if (!"in".equals(play.phone.is())) {
            check(play.joining().get("stop") != null, "it says that it is not in: " + play.joining());
            Heard.of(play.world, play.phone.service::joinAgain).good();
        }
        play.isIn("after a lost list");
    }

    /** Nobody of that number is there: no word of it at first, for the first request may be lost. */
    private static void nobody() {
        Play play = new Play(1, true);
        play.world.air.away = true;
        String number = (String) play.office.view().get("number");
        play.office.service.stop();
        play.joins(number, null);
        equal("4217", play.joining().get("digits"), "the digits stand");
        play.world.later(MINUTE);
        equal(null, play.joining().get("stop"), "a minute later it still asks");
        play.world.later(5 * MINUTE);
        equal("nobody", play.joining().get("stop"), "after five");
        play.world.air.away = false;
        equal(0, new String(play.phone.phone.disk.files.getOrDefault(Tries.FILE, "0".getBytes(StandardCharsets.UTF_8)), StandardCharsets.UTF_8).contains("wrong") ? 1 : 0, "it counts as no wrong try");
    }
}
