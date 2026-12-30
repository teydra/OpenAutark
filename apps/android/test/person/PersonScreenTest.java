// Owns: My ID on the phone's screen as the app's page asks for it – which press is the person's own, what a call may bring, one answer each,
// a page that is loaded again, the camera, the notice that was tapped – with whole phones behind it.
// Never: the rules of joining (PersonLetsInTest, PersonJoinTest), what an answer to `get` holds (PersonPageTest), Android.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class PersonScreenTest {
    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;
    private static final String COMPANY = "https://openautark.com/pair#company";

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("a press in the pad belongs only to its own numbers and entry", PersonScreenTest::pad);
        tests.put("a different request before the pad's numbers reach My ID", PersonScreenTest::queued);
        tests.put("a finger counts once, and not for long", PersonScreenTest::finger);
        tests.put("what no finger made does not count, and takes the finger before it away", PersonScreenTest::noFinger);
        tests.put("the keyboard counts after a finger in this window", PersonScreenTest::keyboard);
        tests.put("what an agent did takes every press before it away", PersonScreenTest::agent);
        tests.put("typed: the new phone shows two digits, they are typed on the old one, and it is in", PersonScreenTest::typed);
        tests.put("scanned: the camera reads the code, two digits, and it is in", PersonScreenTest::scanned);
        tests.put("four digits, and the first two where a page is older, on either side", PersonScreenTest::fourPlaces);
        tests.put("this version's code: the camera alone brings the phone in", PersonScreenTest::newCode);
        tests.put("the copied link: the phone that gave it says yes", PersonScreenTest::byLink);
        tests.put("what a pasted text brings", PersonScreenTest::pasted);
        tests.put("without the person's press nothing is asked, let in, sent away or removed", PersonScreenTest::noPress);
        tests.put("an agent that uses the phone gets nothing done, not even right after the person's press", PersonScreenTest::agentWorks);
        tests.put("with a screen reader the page says why", PersonScreenTest::reader);
        tests.put("what is no call, or brings something else, does nothing and uses no press", PersonScreenTest::shapes);
        tests.put("the page that is loaded again shows the same digits, and the one before hears nothing", PersonScreenTest::reloaded);
        tests.put("one answer to each call, in time", PersonScreenTest::oneAnswer);
        tests.put("on another screen than the phone's own stand no digits and no code", PersonScreenTest::aside);
        tests.put("the camera: one at a time, a sentence once for each code, closed by the person or with the page", PersonScreenTest::camera);
        tests.put("an agent that worked while the camera was open: its code counts for nothing", PersonScreenTest::cameraAgent);
        tests.put("the code on the page has its number and its picture, and ends with the page", PersonScreenTest::code);
        tests.put("the notice that was tapped opens the request once, on the page that comes next", PersonScreenTest::notice);
        tests.put("many changes at once are one word for the page", PersonScreenTest::news);
        tests.put("sent away, removed, and who would go as well", PersonScreenTest::others);
        tests.put("companies of the other devices: seen without a press, loaded only with the person's own", PersonScreenTest::companies);
        tests.put("friends on the page: added by the number, a line, a call, removed", PersonScreenTest::friends);
        tests.put("a friend's code: its picture, and the camera that reads it", PersonScreenTest::friendCode);
        tests.put("a friend's code ends with its page", PersonScreenTest::friendCodeGone);
        tests.put("no agent makes or ends a friendship, and another screen hears nothing of friends", PersonScreenTest::friendAgent);
        tests.put("what a friend's call may bring", PersonScreenTest::friendShapes);
        tests.put("a friend's notice opens the chat once", PersonScreenTest::friendNotice);
        tests.put("while My ID does not run the page hears so", PersonScreenTest::off);
        tests.put("a phone without a company: the person says who they are, and has a My ID of their own", PersonScreenTest::newUser);
        tests.put("a company's page neither sets up a person nor hears of one", PersonScreenTest::notHere);
        tests.put("a person is set up by their own finger, with a name and a small picture", PersonScreenTest::newUserShape);
        tests.put("nobody yet, or a request that runs: no My ID begins by itself", PersonScreenTest::nobody);
        tests.put("a My ID that could not begin takes nobody away and is tried once for each page", PersonScreenTest::begunOnce);
        Map<String, PersonLineTest.Case> cases = new LinkedHashMap<>();
        for (Map.Entry<String, Runnable> one : tests.entrySet()) cases.put(one.getKey(), any -> one.getValue().run());
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("screen", own, one -> cases.get(PersonLineTest.text(one, "name")).run(one));
        PersonLineTest.ended("person screen");
    }

    // ------------------------------------------------------------------ the press

    private static final OwnPress.Is OWN = OwnPress.Is.OWN, AGENT = OwnPress.Is.AGENT, NONE = OwnPress.Is.NONE;
    private static final long NOW = 50 * MINUTE;

    private static OwnPress finger(long at) {
        OwnPress press = new OwnPress();
        press.touched(true, at);
        return press;
    }

    private static void pad() {
        OwnInput pad = new OwnInput();
        Map<String, Object> enter = Json.map("digits", "07", "group", "one");
        check(!pad.takes("enter", enter), "no numbers on the pad");
        pad.pressed("enter", "07", "one", false);
        check(pad.takes("enter", enter), "the person's numbers");
        check(!pad.takes("enter", enter), "only once");
        pad.pressed("enter", "07", "two", false);
        check(!pad.takes("enter", enter), "another entry");
        pad.pressed("enter", "70", "one", false);
        check(!pad.takes("enter", enter), "other numbers");
        pad.pressed("scan", null, null, false);
        check(!pad.takes("scan", Json.map("instead", true)), "another choice");
        pad.pressed("scan", null, null, false);
        check(!pad.takes("again", Json.map()), "another button");
        pad.pressed("connect", "one", null, false);
        check(!pad.takes("connect", Json.map("number", "two")), "another My ID");
        pad.pressed("connect", "one", null, false);
        check(!pad.takes("remove", Json.map()), "no press left for the page");
        Screen[] both = asks();
        Screen office = both[0], phone = both[1];
        String group = office.group();
        office.ownKeys = false;
        office.tap();
        equal(PersonPage.NOT_YOU, office.refused("enter", "digits", "07", "group", group), "an unrelated touch");
        office.tap();
        equal(PersonPage.NOT_YOU, office.refused("scan"), "no press of Scan");

        // A submission still on its way from an earlier entry cannot answer this one.
        String shown = phone.shownDigits();
        office.pad.pressed("enter", shown, "earlier", false);
        office.tap();
        equal(Json.map("no", "none"), office.gets("enter", "digits", shown, "group", "earlier"), "an earlier entry");
        equal(group, office.group(), "the new request stays open");
        office.pad.pressed("enter", shown, group, false);
        office.tap();
        String id = office.asks("enter", "digits", shown, "group", group);
        office.world.later(2 * SECOND);
        equal(Json.map("ok", true, "device", "Laptop"), office.result(id), "numbers on this entry");
        together(office, phone);
    }

    /** The page and the native keys agree. By the time the service sees their call, the old request has
     *  gone and another device asks. Its group must get neither a proof nor a wrong try. */
    private static void queued() {
        Home[] homes = PersonServiceTest.run(PersonServiceTest.together(1)[0], new Phone(), new Phone());
        for (Home home : homes) home.alone = true;
        Screen office = new Screen(homes[0]), first = new Screen(homes[1]), second = new Screen(homes[2]);
        office.world.later(MINUTE);
        String number = office.number();
        first.tap();
        first.gets("connect", "number", number);
        office.world.later(5 * SECOND);
        String group = office.group(), digits = first.shownDigits();
        office.ownKeys = false;
        office.pad.pressed("enter", digits, group, false);
        office.tap();
        office.delay = 12 * SECOND;
        String id = office.asks("enter", "digits", digits, "group", group);
        office.delay = 0;
        equal(null, office.answer(id), "still on its way");
        first.gets("cancel");
        office.world.later(2 * SECOND);
        equal(null, office.asking(), "the first request ended");
        second.tap();
        second.gets("connect", "number", number);
        office.world.later(5 * SECOND);
        String next = office.group();
        check(!group.equals(next), "the second request has its own entry");
        office.world.later(8 * SECOND);
        equal(Json.map("no", "none"), office.result(id), "the old numbers were not tried");
        equal(next, office.group(), "the second request is still open");
        equal(PersonServiceTest.set(office.home.me()), office.home.in(), "the second device is still outside");
    }

    private static void finger() {
        equal(NONE, new OwnPress().take(NOW, 0, false), "nobody pressed");
        OwnPress press = finger(NOW);
        equal(OWN, press.take(NOW + 300, 0, false), "a finger");
        equal(NONE, press.take(NOW + 301, 0, false), "the same finger once more");
        equal(OWN, finger(NOW).take(NOW + OwnPress.PRESS_MS, 0, false), "just in time");
        equal(NONE, finger(NOW).take(NOW + OwnPress.PRESS_MS + 1, 0, false), "too long ago");
        press = finger(NOW);
        press.away();
        press.typed(NOW + 50);
        equal(NONE, press.take(NOW + 100, 0, false), "from before the app was left");
        equal(AGENT, finger(NOW).take(NOW + 100, 0, true), "on another screen");
    }

    private static void noFinger() {
        OwnPress press = new OwnPress();
        press.touched(false, NOW);
        equal(NONE, press.take(NOW + 10, 0, false), "a touch another program made");
        press = finger(NOW);
        press.touched(false, NOW + 20);
        equal(NONE, press.take(NOW + 30, 0, false), "after a finger");
        press.typed(NOW + 40);
        equal(NONE, press.take(NOW + 50, 0, false), "and the keyboard after it");
    }

    private static void keyboard() {
        OwnPress press = new OwnPress();
        press.typed(NOW);
        equal(NONE, press.take(NOW, 0, false), "a keyboard, and no finger before it");
        press = finger(NOW);
        press.typed(NOW + OwnPress.TYPE_MS);
        equal(OWN, press.take(NOW + OwnPress.TYPE_MS + 10, 0, false), "typed after a finger");
        press.typed(NOW + OwnPress.TYPE_MS + 1);
        equal(NONE, press.take(NOW + OwnPress.TYPE_MS + 10, 0, false), "typed long after the finger");
        press = finger(NOW);
        equal(OWN, press.take(NOW + 10, 0, false), "the finger itself");
        press.typed(NOW + 5 * SECOND);
        equal(OWN, press.take(NOW + 5 * SECOND, 0, false), "then the digits");
    }

    private static void agent() {
        equal(AGENT, finger(NOW).take(NOW + 100, NOW + 50, false), "an agent after the finger");
        equal(AGENT, finger(NOW).take(NOW + 100, NOW - OwnPress.AGENT_MS + 101, false), "a finger right after an agent");
        equal(OWN, finger(NOW).take(NOW + 100, NOW - OwnPress.AGENT_MS + 100, false), "a finger a moment after an agent");
        equal(NONE, finger(NOW).take(NOW + 3 * SECOND, NOW + 10, false), "a finger before the agent, once it is done");
        OwnPress press = finger(NOW);
        press.typed(NOW + 30 * SECOND);
        equal(NONE, press.take(NOW + 30 * SECOND, NOW + 10 * SECOND, false), "the keyboard, with an agent between the finger and it");
        press.typed(NOW + 31 * SECOND);
        equal(NONE, press.take(NOW + 31 * SECOND, NOW + 10 * SECOND, false), "and again");
    }

    // ------------------------------------------------------------------ a phone with its page

    private static final class Screen implements PersonPage.Here {
        // Tests below play a phone with its own keys. pad() tests the handoff itself.
        final OwnInput pad = new OwnInput();
        boolean ownKeys = true;
        @Override public boolean matches(String name, Map<String, Object> params) { return ownKeys || pad.takes(name, params); }
        final Home home;
        final World world;
        final PersonPage page;
        /** What the page that is open has heard. */
        List<Map<String, Object>> heard;
        long acted, delay;
        boolean aside, reader, digits, runs = true, answers = true;
        String noCamera;
        PersonPage.Scan scan;
        int off, calls;
        /** The page of this version: it can show four digits. */
        boolean four;

        Screen(Home home) {
            this.home = home;
            this.world = home.world;
            this.page = new PersonPage(this, work -> {
                if (runs && answers) {
                    if (delay == 0) world.time.post(() -> work.accept(home.service));
                    else world.time.set(() -> work.accept(home.service), delay);
                }
                return runs;
            }, world.time::post, world.time);
            home.tells = page::updated;
            home.hears = page::friends;
            load();
        }

        @Override public long now() { return world.time.at; }
        @Override public long acted() { return acted; }
        @Override public boolean aside() { return aside; }
        @Override public boolean reader() { return reader; }
        @Override public String camera(PersonPage.Scan scan) {
            if (noCamera == null) this.scan = scan;
            return noCamera;
        }
        @Override public void cameraOff() { off++; }
        @Override public boolean ofCompany(String code) { return code.equals(COMPANY); }
        String pictured;
        @Override public String picture(String text) { pictured = text; return "data:image/png;base64," + text.length(); }
        @Override public void digits(boolean shown) { digits = shown; }
        /** Null: a company's page. */
        Map<String, Object> person;
        String unsaved;
        @Override public Map<String, Object> home() { return person == null ? null : new LinkedHashMap<>(person); }
        @Override public String newUser(String name, String picture) {
            if (unsaved == null) person = Json.map("name", name);
            return unsaved;
        }

        /** The page is loaded, the first time or again. */
        List<Map<String, Object>> load() {
            List<Map<String, Object>> mine = heard = new ArrayList<>();
            page.opened(text -> mine.add(Json.object(text)));
            return mine;
        }
        void settle() { world.time.until(world.time.at); }
        void tap() { page.press.touched(true, now()); }

        /** The page asks; its id. */
        String asks(String call, Object... params) {
            String id = "page:" + ++calls;
            Map<String, Object> word = Json.map("t", "myId", "id", id, "call", call);
            if (params.length > 0) word.put("params", Json.map(params));
            else if (four && call.equals("get")) word.put("params", Json.map("four", true));
            page.heard(Json.write(word));
            settle();
            return id;
        }
        /** Null: none came. */
        Map<String, Object> answer(String id) {
            Map<String, Object> found = null;
            for (Map<String, Object> one : heard) if (id.equals(one.get("id"))) {
                equal(null, found, "a second answer");
                check(one.containsKey("result") != one.containsKey("error"), "a result or an error");
                found = one;
            }
            return found;
        }
        Object result(String id) {
            Map<String, Object> answer = answer(id);
            check(answer != null && answer.containsKey("result"), "a result, not " + (answer == null ? "nothing" : answer.get("error")));
            return answer.get("result");
        }
        Map<String, Object> gets(String call, Object... params) { return cast(result(asks(call, params))); }
        String refused(String call, Object... params) {
            Map<String, Object> answer = answer(asks(call, params));
            check(answer != null && answer.get("error") instanceof String, call + " was not refused");
            return (String) answer.get("error");
        }
        int words(String type) {
            int count = 0;
            for (Map<String, Object> one : heard) if (type.equals(one.get("t"))) count++;
            return count;
        }
        String number() { return (String) gets("get").get("number"); }
        Map<String, Object> joining() { return cast(gets("get").get("joining")); }
        String shownDigits() {
            Map<String, Object> joining = joining();
            check(joining != null && joining.get("digits") != null, "two digits");
            return (String) joining.get("digits");
        }
        Map<String, Object> asking() { return cast(gets("get").get("asking")); }
        String group() { return (String) cast(asking().get("entry")).get("group"); }
        /** Digits typed as a person does: a finger on the first box, then the keyboard. */
        Object types(String digits) {
            String group = group();
            tap();
            world.later(6 * SECOND);
            page.press.typed(now());
            String id = asks("enter", "digits", digits, "group", group);
            world.later(2 * SECOND);
            return result(id);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    /** The office has its number, the phone is new. */
    private static Screen[] two() {
        Home[] homes = PersonServiceTest.run(PersonServiceTest.together(1)[0], new Phone());
        homes[0].world.later(MINUTE);
        return new Screen[] { new Screen(homes[0]), new Screen(homes[1]) };
    }

    /** The same, and the phone asks. */
    private static Screen[] asks() {
        Screen[] both = two();
        both[1].tap();
        both[1].gets("connect", "number", both[0].number());
        both[1].world.later(5 * SECOND);
        return both;
    }

    /** Both know the way without the server as well. */
    private static Screen[] bothWays(boolean four) {
        World world = new World();
        world.air = new PlayedAir(world.time);
        Home[] homes = { world.home("Office", PersonServiceTest.together(1)[0]), world.home("Phone", new Phone()) };
        for (Home one : homes) one.start();
        world.later(MINUTE);
        Screen[] both = { new Screen(homes[0]), new Screen(homes[1]) };
        for (Screen one : both) { one.four = four; one.gets("get"); }
        return both;
    }

    /** Two pages of this version: four digits. An older page on either side: two, and the phone still comes in. */
    private static void fourPlaces() {
        for (boolean asks : new boolean[] { true, false }) for (boolean takes : new boolean[] { true, false }) {
            Screen[] both = bothWays(asks);
            Screen office = both[0], phone = both[1];
            office.four = takes;
            phone.tap();
            phone.gets("connect", "number", office.number());
            phone.world.later(5 * SECOND);
            String digits = phone.shownDigits(), when = "asks " + asks + ", takes " + takes;
            equal(asks ? 4 : 2, digits.length(), "digits on the new phone, " + when);
            equal(asks ? 4.0 : null, office.asking().get("digits"), "places, " + when);
            equal(Json.map("ok", true, "device", "Phone"), office.types(takes ? digits : digits.substring(0, 2)), "the answer, " + when);
            phone.world.later(MINUTE);
            together(office, phone);
        }
    }

    /** The code of this version, by the camera: nothing to type, nothing to answer, whatever the page knows. */
    private static void newCode() {
        for (boolean four : new boolean[] { true, false }) {
            Screen[] both = bothWays(four);
            Screen office = both[0], phone = both[1];
            Map<String, Object> code = office.gets("qr", "size", "large");
            equal(office.number(), code.get("number"), "the number beside it");
            phone.tap();
            String id = phone.asks("scan");
            check(phone.scan.read((String) code.get("url"), said -> check(false, said)), "the camera closes");
            phone.settle();
            check(cast(phone.result(id)).get("joining") != null, "the page hears that it asks");
            phone.world.later(MINUTE);
            together(office, phone);
        }
    }

    /** The copied link: the phone that gave it says yes, with a finger of its own. */
    private static void byLink() {
        Screen[] both = bothWays(true);
        Screen office = both[0], phone = both[1];
        equal(PersonPage.NOT_YOU, office.refused("link"), "a link nobody pressed for");
        office.tap();
        String url = (String) office.gets("link").get("url");
        equal(url, OwnInput.pasted("Open this: " + url + "\nBye"), "what the new phone finds in the text it pastes");
        phone.tap();
        phone.gets("connect", "url", url);
        phone.world.later(5 * SECOND);
        equal(null, phone.joining().get("digits"), "nothing to type");
        equal(true, phone.joining().get("scanned"), "it waits");
        String id = (String) cast(office.asking().get("tap")).get("id");
        equal(PersonPage.NOT_YOU, office.refused("own", "id", id, "yes", true), "a yes nobody pressed");
        office.tap();
        String yes = office.asks("own", "id", id, "yes", true);
        phone.world.later(2 * SECOND);
        equal(Json.map("ok", true, "device", "Phone"), office.result(yes), "the answer");
        phone.world.later(MINUTE);
        together(office, phone);
    }

    private static void pasted() {
        char[] value = new char[91];
        Arrays.fill(value, 'a');
        String link = "https://openautark.com/my-id/#id2." + new String(value) + ".id";
        equal(link, OwnInput.pasted(link), "the link alone");
        equal(link, OwnInput.pasted("  " + link + ".\n"), "with a full stop behind it");
        equal("123456789", OwnInput.pasted(" 123 456-789 "), "the digits");
        for (String no : new String[] { null, "", "12345678", "1234567890", "call 123456789", link.replace("id2", "id1"), link + "x", link.replace("https", "http"),
                link.replace("openautark.com", "openautark.com.example.org"), link.replace("aaaa.id", ".id"), link + new String(new char[4000]).replace('\0', ' ') })
            equal(null, OwnInput.pasted(no), "nothing of a My ID: " + no);
        OwnInput pad = new OwnInput();
        pad.pressed("connect", link, null, false);
        check(!pad.takes("connect", Json.map("url", link + "x")), "another link");
        pad.pressed("connect", link, null, false);
        check(!pad.takes("connect", Json.map("number", "123456789")), "a number instead of the link");
        pad.pressed("connect", link, null, false);
        check(pad.takes("connect", Json.map("url", link)), "the pasted link");
    }

    private static void together(Screen office, Screen phone) {
        equal("in", phone.home.is(), "the new phone");
        equal(office.home.root(), phone.home.root(), "one My ID");
        equal(PersonServiceTest.set(office.home.me(), phone.home.me()), office.home.in(), "whom the office knows");
    }

    // ------------------------------------------------------------------ a phone without a company

    private static final String PICTURE = "data:image/png;base64,AAAA";

    /** A new phone on the page without a company. */
    private static Screen alone() {
        Screen phone = two()[1];
        phone.person = Json.map();
        return phone;
    }

    private static void newUser() {
        Screen phone = alone();
        Map<String, Object> before = phone.gets("get");
        equal("ask", before.get("is"), "a new phone");
        equal(Json.map(), before.get("home"), "nobody uses it yet");
        phone.tap();
        String id = phone.asks("newUser", "name", "Mia", "picture", PICTURE);
        phone.world.later(5 * SECOND);
        Map<String, Object> after = cast(phone.result(id));
        equal(Json.map("name", "Mia"), after.get("home"), "who uses it");
        equal("in", after.get("is"), "with a My ID of their own");
        check(phone.gets("get").get("number") != null, "and its number, for another device");
        equal("in", phone.home.is(), "the phone itself");
    }

    private static void notHere() {
        Screen phone = two()[1];
        phone.tap();
        equal(PersonPage.NOT_HERE, phone.refused("newUser", "name", "Mia"), "a company's page");
        equal(null, phone.person, "nobody was set up");
        check(!phone.gets("get").containsKey("home"), "a company's page hears nothing of a person");
        equal("ask", phone.home.is(), "and no My ID began");
    }

    private static void newUserShape() {
        Screen phone = alone();
        equal(PersonPage.NOT_YOU, phone.refused("newUser", "name", "Mia"), "no finger");
        phone.acted = phone.now();
        phone.tap();
        equal(PersonPage.AGENT, phone.refused("newUser", "name", "Mia"), "an agent");
        phone.acted = 0;
        phone.tap();
        for (Object[] wrong : new Object[][] { {}, { "name", "" }, { "name", String.join("", Collections.nCopies(81, "a")) }, { "name", 7 },
            { "name", "Mia", "picture", "https://openautark.com/a.png" }, { "name", "Mia", "picture", null }, { "name", "Mia", "id", "x" },
            { "name", "Mia", "picture", "data:image/png;base64," + String.join("", Collections.nCopies(FirstUser.PICTURE_MOST, "A")) } })
            equal(PersonPage.WRONG, phone.refused("newUser", wrong), "what it may bring");
        equal(Json.map(), phone.person, "nobody was set up");
        phone.unsaved = "Enter a name.";
        equal("Enter a name.", phone.refused("newUser", "name", "Mia"), "what the phone says");
        phone.runs = false;
        phone.unsaved = null;
        phone.tap();
        equal(PersonPage.OFF, phone.refused("newUser", "name", "Mia"), "My ID does not run");
        equal(Json.map(), phone.person, "then nobody is set up either");
    }

    private static void nobody() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        phone.person = Json.map();
        phone.gets("get");
        phone.world.later(5 * SECOND);
        equal("ask", phone.gets("get").get("is"), "nobody said who they are");
        phone.tap();
        phone.gets("connect", "number", office.number());
        phone.world.later(5 * SECOND);
        phone.person = Json.map("name", "Mia"); // set up meanwhile
        phone.load();
        check(phone.joining() != null, "the request still runs");
        office.types(phone.shownDigits());
        phone.world.later(5 * SECOND);
        together(office, phone);
        equal(Json.map("name", "Mia"), phone.gets("get").get("home"), "the person stays");
    }

    private static void begunOnce() {
        Screen phone = alone();
        phone.person = Json.map("name", "Mia"); // the app ended between the person and their My ID
        phone.home.phone.disk.full = true;
        equal("ask", phone.gets("get").get("is"), "no room for a My ID");
        equal(Json.map("name", "Mia"), phone.gets("get").get("home"), "the person stays");
        phone.home.phone.disk.full = false;
        phone.world.later(MINUTE);
        equal("ask", phone.gets("get").get("is"), "not again on this page");
        phone.load();
        equal("in", phone.gets("get").get("is"), "but on the next one");
    }

    private static void typed() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        equal("ask", phone.gets("get").get("is"), "a new phone");
        phone.tap();
        String number = office.number();
        int before = office.words("myId.updated"); // the request can be there before the answer to `connect` is
        Map<String, Object> now = phone.gets("connect", "number", number, "instead", false);
        check(now.get("joining") != null, "the page hears that it asks");
        phone.world.later(5 * SECOND);
        check(office.words("myId.updated") > before, "the page of the office hears of it");
        equal(1.0, office.asking().get("count"), "how many ask");
        String digits = phone.shownDigits();
        check(phone.digits && !office.digits, "the screen with the digits stays on, the other one need not");
        String other = String.format(Locale.ROOT, "%02d", (Integer.parseInt(digits) + 1) % 100);
        equal(Json.map("no", "no-match"), office.types(other), "other digits");
        equal("no-match", phone.joining().get("stop"), "what the phone shows");
        check(!phone.digits, "no digits stand there");
        phone.tap();
        phone.gets("again");
        phone.world.later(5 * SECOND);
        equal(Json.map("ok", true, "device", "Laptop"), office.types(phone.shownDigits()), "the digits");
        phone.gets("get");
        check(!phone.digits, "the digits are gone");
        together(office, phone);
    }

    private static void scanned() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        String code = (String) office.gets("qr", "size", "large").get("url");
        phone.tap();
        String id = phone.asks("scan");
        equal(null, phone.answer(id), "an answer while the camera is open");
        phone.world.later(MINUTE);
        check(phone.scan.read(code, said -> check(false, said)), "the camera closes");
        phone.settle();
        check(cast(phone.result(id)).get("joining") != null, "the page hears that it asks");
        phone.world.later(5 * SECOND);
        equal(true, office.asking().get("scanned"), "the office hears that it was scanned");
        equal(Json.map("ok", true, "device", "Laptop"), office.types(phone.shownDigits()), "the digits");
        together(office, phone);
    }

    // ------------------------------------------------------------------ who may

    /** What needs a press, on each side while the phone asks. */
    private static void nothing(Screen office, Screen phone, String why) {
        String digits = phone.shownDigits(), number = office.number(), group = office.group();
        equal(why, office.refused("enter", "digits", digits, "group", group), "enter");
        equal(PersonPage.WRONG, office.refused("enter", "digits", digits), "no group");
        equal(why, office.refused("decline"), "decline");
        equal(why, office.refused("first", "instead", true), "first");
        equal(why, office.refused("remove", "key", office.home.me(), "asked", new ArrayList<>(), "mine", new ArrayList<>()), "remove");
        equal(why, phone.refused("connect", "number", number, "instead", true), "connect");
        equal(why, phone.refused("again"), "again");
        equal(why, phone.refused("scan"), "scan");
        equal(null, phone.scan, "a camera");
        phone.world.later(3 * SECOND);
        equal(digits, phone.shownDigits(), "the same request");
        equal(group, office.group(), "it still asks");
        equal(PersonServiceTest.set(office.home.me()), office.home.in(), "whom the office knows");
        equal("ask", phone.home.is(), "the phone");
    }

    private static void noPress() {
        Screen[] both = asks();
        nothing(both[0], both[1], PersonPage.NOT_YOU);
        for (Screen one : both) one.page.press.touched(false, one.now());
        nothing(both[0], both[1], PersonPage.NOT_YOU);
        for (Screen one : both) one.page.press.typed(one.now());
        nothing(both[0], both[1], PersonPage.NOT_YOU);
        both[0].tap();
        both[0].asks("decline");
        both[0].world.later(SECOND);
        equal("declined", both[1].joining().get("stop"), "after a press");
        equal(PersonPage.NOT_YOU, both[0].refused("first", "instead", true), "a second step with the same press");
    }

    private static void agentWorks() {
        Screen[] both = asks();
        Screen office = both[0], phone = both[1];
        String digits = phone.shownDigits();
        for (int i = 0; i < 3; i++) {
            office.tap();
            office.acted = office.now();
            equal(PersonPage.AGENT, office.refused(i == 0 ? "enter" : i == 1 ? "decline" : "first", i == 0 ? new Object[] { "digits", digits, "group", office.group() } : new Object[0]), "right after the finger");
        }
        phone.tap();
        phone.acted = phone.now();
        equal(PersonPage.AGENT, phone.refused("cancel"), "it takes no request back");
        equal(digits, phone.shownDigits(), "the same request");
        office.world.later(3 * SECOND);
        equal(PersonPage.NOT_YOU, office.refused("enter", "digits", digits, "group", office.group()), "the finger from before");
        equal(1.0, office.asking().get("count"), "it still asks");
        equal(Json.map("ok", true, "device", "Laptop"), office.types(digits), "the person, once the agent is done");
    }

    /** The way of the calls. What a load does: PersonLoadTest. */
    private static void companies() {
        Screen[] both = asks();
        Screen office = both[0], phone = both[1];
        office.types(phone.shownDigits());
        String key = People.pub("company star"), gone = "This company could not be added now. Try again in a moment.";
        equal(Json.map("rows", new ArrayList<>(), "older", new ArrayList<>(), "loads", new ArrayList<>()), phone.gets("companies"), "nothing is offered yet");
        phone.world.later(MINUTE);
        equal(PersonPage.NOT_YOU, phone.refused("load", "key", key), "no press");
        equal(gone, phone.refused("loading", "key", key), "to look needs none");
        phone.tap();
        phone.acted = phone.now();
        equal(PersonPage.AGENT, phone.refused("load", "key", key), "an agent");
        phone.world.later(MINUTE);
        phone.tap();
        equal(gone, phone.refused("load", "key", key), "the person, and nobody has it");
        equal(PersonPage.NOT_YOU, phone.refused("load", "key", key), "one press, one company");
        phone.tap();
        for (Object[] wrong : new Object[][] { {}, { "key", "" }, { "key", 5 }, { "key", key, "on", "Laptop" } }) equal(PersonPage.WRONG, phone.refused("load", wrong), "not in form");
        equal(PersonPage.WRONG, phone.refused("companies", "key", key), "it takes nothing");
        equal(gone, phone.refused("load", "key", key), "what was not in form used no press");
    }

    private static void reader() {
        Screen office = two()[0];
        office.reader = true;
        equal(PersonPage.READER, office.refused("first", "instead", true), "a screen reader");
        office.tap();
        office.gets("decline");
    }

    // ------------------------------------------------------------------ the talk with the page

    private static void shapes() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        String number = office.number(), code = (String) office.gets("qr", "size", "small").get("url"), me = office.home.me();
        char[] many = new char[101];
        Arrays.fill(many, 'k');
        String longKey = new String(many);
        List<Object> none = new ArrayList<>();
        phone.tap();
        Object[][] wrong = {
            { "rename" }, { "" }, { "myId.get" }, { "open" }, { "get", "digits", true }, { "first", "instead", "yes" }, { "first", "instead", null },
            { "connect" }, { "connect", "url", "" }, { "get", "four", "yes" }, { "own" }, { "own", "id", "e1" }, { "own", "id", "e1", "yes", "yes" }, { "link", "size", "small" }, { "connect", "number", number, "url", code }, { "connect", "number", 123456789 },
            { "connect", "number", number + number + number + number + number }, { "connect", "number", number, "press", true },
            { "again", "number", number }, { "cancel", "waiting", longKey }, { "cancel", "waiting", "" }, { "qr" }, { "qr", "size", "huge" },
            { "falls" }, { "falls", "key", "" }, { "falls", "key", longKey }, { "remove", "key", me }, { "remove", "key", me, "asked", none },
            { "remove", "key", me, "asked", "all", "mine", none }, { "remove", "key", me, "asked", Arrays.asList(1, 2), "mine", none },
            { "remove", "key", me, "asked", none, "mine", Collections.nCopies(513, "k") }, { "enter" }, { "enter", "digits", 42 },
            { "enter", "digits", "42424242424" }, { "enter", "digits", "42", "here", true }, { "enter", "digits", "42", "group", longKey },
            { "scan", "url", code },
        };
        for (Object[] one : wrong) equal(PersonPage.WRONG, phone.refused((String) one[0], Arrays.copyOfRange(one, 1, one.length)), "a wrong call: " + one[0]);
        equal(null, phone.joining(), "it asks nobody");
        phone.gets("connect", "number", " " + number.substring(0, 3) + " " + number.substring(3, 6) + "-" + number.substring(6));
        check(phone.joining() != null, "the press was still there");
        int before = phone.heard.size();
        for (String text : new String[] { "", "hello", "[]", "{}", "{\"t\":\"myId\",\"call\":\"get\"}", "{\"t\":\"myId\",\"id\":7,\"call\":\"get\"}", "{\"t\":\"myId\",\"id\":\"\",\"call\":\"get\"}" })
            phone.page.heard(text);
        phone.page.heard("{\"t\":\"myId\",\"id\":\"" + longKey + "\",\"call\":\"get\"}");
        phone.settle();
        equal(before, phone.heard.size(), "answers to what has no name");
        equal("error", phone.answer(phoneAsksList(phone)).containsKey("error") ? "error" : "result", "params that are a list");
        phone.tap();
        check(phone.refused("connect", "number", "12").startsWith("This is no My ID."), "what My ID itself says");
        phone.tap();
        equal(PersonPage.OTHER_LINK, phone.refused("connect", "url", code), "a code that names a number is for the camera");
    }

    private static String phoneAsksList(Screen phone) {
        phone.page.heard("{\"t\":\"myId\",\"id\":\"list\",\"call\":\"get\",\"params\":[]}");
        phone.settle();
        return "list";
    }

    private static void reloaded() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        String number = office.number();
        phone.tap();
        List<Map<String, Object>> first = phone.heard;
        phone.page.heard(Json.write(Json.map("t", "myId", "id", "old", "call", "connect", "params", Json.map("number", number))));
        phone.load();
        phone.world.later(5 * SECOND);
        equal(0, first.size(), "what the page from before hears");
        equal(null, phone.answer("old"), "its answer on the next page");
        String digits = phone.shownDigits();
        phone.page.closed();
        check(!phone.digits, "a page that is gone keeps no screen on");
        phone.page.heard(Json.write(Json.map("t", "myId", "id", "nobody", "call", "get")));
        phone.world.later(5 * SECOND);
        phone.load();
        equal(digits, phone.shownDigits(), "the same digits");
        equal(Json.map("ok", true, "device", "Laptop"), office.types(digits), "and they count");
    }

    private static void oneAnswer() {
        Screen office = two()[0];
        int timers = office.world.time.waiting();
        office.gets("get");
        equal(timers, office.world.time.waiting(), "a timer that is left");
        office.answers = false;
        String id = office.asks("get"), enter = asksEnter(office);
        office.page.heard(Json.write(Json.map("t", "myId", "id", id, "call", "get")));
        office.world.later(PersonPage.ANSWER_MS - 1);
        equal(null, office.answer(id), "it has its time");
        office.world.later(1);
        equal(PersonPage.LATE, office.answer(id).get("error"), "then the page hears so");
        equal(PersonPage.CHECKS, office.answer(enter).get("error"), "digits can take longer");
        check(PersonPage.ANSWER_MS < 30 * SECOND && PersonPage.SCAN_MS < 10 * MINUTE, "before the page gives up");
        office.answers = true;
        // My ID answers after the time is up
        List<Runnable> held = new ArrayList<>();
        PersonPage slow = new PersonPage(office, work -> held.add(() -> work.accept(office.home.service)), office.world.time::post, office.world.time);
        List<String> said = new ArrayList<>();
        slow.opened(said::add);
        slow.heard(Json.write(Json.map("t", "myId", "id", "slow", "call", "get")));
        office.world.later(PersonPage.ANSWER_MS);
        equal(1, said.size(), "one answer");
        for (Runnable one : held) one.run();
        office.settle();
        equal(1, said.size(), "and no second one");
    }

    private static String asksEnter(Screen office) {
        office.tap();
        return office.asks("enter", "digits", "42", "group", "test");
    }

    private static void aside() {
        Screen[] both = asks();
        Screen office = both[0], phone = both[1];
        String digits = phone.shownDigits();
        String previous = office.group();
        office.aside = phone.aside = true;
        Map<String, Object> joining = phone.joining();
        check(joining != null && joining.get("until") != null, "it still asks");
        equal(null, joining.get("digits"), "digits");
        check(!phone.digits, "a screen kept on");
        equal(null, office.asking().get("entry"), "the entry");
        equal(null, office.result(office.asks("qr", "size", "large")), "a code");
        for (Screen one : both) one.tap();
        equal(PersonPage.AGENT, office.refused("enter", "digits", digits, "group", previous), "digits typed there");
        equal(PersonPage.AGENT, phone.refused("scan"), "the camera from there");
        office.aside = false;
        equal(Json.map("ok", true, "device", "Laptop"), office.types(digits), "on the phone's own screen");
    }

    private static void camera() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        String code = (String) office.gets("qr", "size", "large").get("url");
        phone.noCamera = "The camera is in use.";
        phone.tap();
        equal("The camera is in use.", phone.refused("scan"), "no camera");
        phone.noCamera = null;
        phone.tap();
        String id = phone.asks("scan", "instead", false);
        PersonPage.Scan scan = phone.scan;
        phone.tap();
        equal(PersonPage.CAMERA_OPEN, phone.refused("scan"), "a second one");
        List<String> said = new ArrayList<>();
        for (String text : new String[] { COMPANY, COMPANY, "https://example.com", "https://example.com", code + "x", COMPANY }) check(!scan.read(text, said::add), "it stays open");
        equal(Arrays.asList(PersonPage.COMPANY_CODE, PersonPage.OTHER_CODE, PersonPage.OTHER_CODE, PersonPage.COMPANY_CODE), said, "a sentence for each code");
        scan.closed();
        phone.settle();
        equal(null, phone.result(id), "closed by the person");
        check(scan.read(code, said::add), "a camera that is closed reads nothing more");
        scan.closed();
        phone.settle();
        equal(null, phone.joining(), "it asks nobody");
        equal(0, phone.off, "nobody else closed it");
        phone.tap();
        id = phone.asks("scan");
        phone.world.later(PersonPage.SCAN_MS);
        equal(PersonPage.LATE, phone.answer(id).get("error"), "a camera left open");
        equal(1, phone.off, "it closes");
        phone.tap();
        phone.asks("scan");
        scan = phone.scan;
        List<Map<String, Object>> before = phone.heard;
        int words = before.size();
        phone.load();
        equal(2, phone.off, "it closes with its page");
        check(scan.read(code, said::add), "and reads nothing more");
        phone.world.later(5 * SECOND);
        equal(words, before.size(), "what the page from before hears");
        equal(null, phone.joining(), "it asks nobody");
        phone.tap();
        id = phone.asks("scan");
        check(phone.scan.read(code, said::add), "the next one works");
        phone.settle();
        check(cast(phone.result(id)).get("joining") != null, "it asks");
    }

    private static void cameraAgent() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        String code = (String) office.gets("qr", "size", "large").get("url");
        phone.tap();
        String id = phone.asks("scan");
        phone.world.later(10 * SECOND);
        phone.acted = phone.now();
        phone.world.later(10 * SECOND);
        check(phone.scan.read(code, said -> {}), "the camera closes");
        phone.settle();
        equal(PersonPage.AGENT, phone.answer(id).get("error"), "an agent worked meanwhile");
        phone.world.later(5 * SECOND);
        equal(null, phone.joining(), "it asks nobody");
        equal(null, office.asking(), "nobody asks");
    }

    private static void code() {
        Screen[] both = two();
        Screen office = both[0], phone = both[1];
        equal(null, phone.result(phone.asks("qr", "size", "small")), "a phone without a My ID");
        Map<String, Object> one = office.gets("qr", "size", "small"), two = office.gets("qr", "size", "large");
        equal(PersonServiceTest.set("number", "url", "qrDataUrl"), new java.util.TreeSet<>(one.keySet()), "what it says");
        equal(office.number(), one.get("number"), "its number");
        check(((String) one.get("qrDataUrl")).startsWith("data:image/"), "its picture");
        check(!one.get("url").equals(two.get("url")), "the same value twice");
        String code = (String) two.get("url");
        // nobody pressed close: the page went, and from then on the code has its last minutes
        office.page.closed();
        office.world.later(Desk.CODE_MS + SECOND);
        phone.tap();
        phone.asks("scan");
        phone.scan.read(code, said -> {});
        phone.world.later(8 * SECOND);
        office.load();
        Map<String, Object> asking = office.asking();
        check(asking == null || asking.get("scanned") == null, "a code whose page is long gone still counts");
        equal(Json.map("ok", true), office.gets("qrClosed"), "closed");
    }

    private static void notice() {
        Screen office = two()[0];
        office.page.answered();
        office.page.show();
        equal(1, office.words("myId.show"), "the page that is open");
        office.load();
        office.page.answered();
        equal(0, office.words("myId.show"), "the next page hears it again");
        office.page.closed();
        office.page.show();
        office.page.show();
        office.world.later(MINUTE);
        office.page.answered(); // none is open
        office.load();
        equal(0, office.words("myId.show"), "a page that may not have its port yet");
        office.load();
        equal(0, office.words("myId.show"), "nor on the second port");
        office.page.answered();
        equal(1, office.words("myId.show"), "the page that comes next, once it has answered");
        office.page.answered();
        equal(1, office.words("myId.show"), "and only once");
        office.load();
        office.page.answered();
        equal(0, office.words("myId.show"), "and none after it");
    }

    private static void news() {
        Screen office = two()[0];
        for (int i = 0; i < 20; i++) office.page.updated();
        office.settle();
        equal(1, office.words("myId.updated"), "words");
        office.page.updated();
        office.settle();
        equal(2, office.words("myId.updated"), "and again later");
        office.page.closed();
        office.page.updated();
        office.settle();
    }

    private static void others() {
        Screen[] both = asks();
        Screen office = both[0], phone = both[1];
        office.tap();
        equal(Json.map("ok", true), office.gets("decline"), "sent away");
        office.world.later(2 * SECOND);
        equal("declined", phone.joining().get("stop"), "what the phone shows");
        phone.tap();
        phone.gets("again");
        phone.world.later(5 * SECOND);
        office.types(phone.shownDigits());
        together(office, phone);
        String key = phone.home.me();
        equal(Json.map("falls", new ArrayList<>()), office.gets("falls", "key", key), "who would go as well");
        office.tap();
        equal(Json.map("ok", true), office.gets("remove", "key", key, "asked", new ArrayList<>(), "mine", new ArrayList<>()), "removed");
        equal(PersonServiceTest.set(office.home.me()), office.home.in(), "whom the office knows");
        office.tap();
        equal("This device is not in your list any more.", office.refused("remove", "key", key, "asked", new ArrayList<>(), "mine", new ArrayList<>()), "a second time");
    }

    // ------------------------------------------------------------------ friends

    /** Mia has a phone and nothing else, Ben has his; each in a My ID of their own. */
    private static Screen[] strangers() {
        World world = new World();
        world.air = new PlayedAir(world.time);
        Home[] homes = { world.home("Mia's phone", PersonServiceTest.together(1)[0]), world.home("Ben's phone", PersonServiceTest.together(1)[0]) };
        homes[0].person = "Mia";
        homes[1].person = "Ben";
        for (Home one : homes) one.start();
        world.later(MINUTE);
        Screen[] both = { new Screen(homes[0]), new Screen(homes[1]) };
        both[0].person = Json.map("name", "Mia");
        return both;
    }
    private static Object of(Screen at, String part) { return at.gets("friends").get(part); }
    private static int people(Screen at) { return ((List<?>) of(at, "friends")).size(); }

    private static void friends() {
        Screen[] both = strangers();
        Screen mia = both[0], ben = both[1];
        String number = (String) of(ben, "number");
        check(!mia.gets("friends").containsKey("home"), "friends are not the page of a person");
        check(mia.gets("friendAdd", "number", number).containsKey("friends"), "no press is needed");
        mia.world.later(5 * SECOND);
        String digits = (String) cast(of(mia, "adding")).get("digits");
        check(mia.digits && !ben.digits, "the screen with the digits stays on, the other one need not");
        mia.gets("get");
        check(mia.digits, "also when the page asks for My ID");
        check(of(ben, "asking") != null && ben.words("myId.friends") > 0, "Ben's page hears it");
        String id = ben.asks("friendEnter", "digits", digits);
        ben.world.later(5 * SECOND);
        equal("Mia", cast(ben.result(id)).get("name"), "who it is");
        check(!mia.digits, "the digits are gone, though the page did not ask");
        equal(1, people(mia), "Mia has Ben");
        equal(1, people(ben), "Ben has Mia");
        mia.gets("friendSend", "id", ben.home.root(), "line", "l1", "text", "Hi Ben");
        mia.world.later(5 * SECOND);
        equal(1, ben.words("myId.friendLine"), "a line");
        equal(1, ((List<?>) ben.gets("friendChat", "id", mia.home.root()).get("lines")).size(), "the chat");
        equal(Json.map(), ben.gets("friendRead", "id", mia.home.root()), "read");
        equal(Json.map(), mia.gets("friendCall", "id", ben.home.root(), "call", "c1", "do", "ring"), "a call");
        mia.world.later(SECOND);
        check(ben.words("myId.friendCall") > 0, "it rings");
        mia.gets("friendRemove", "id", ben.home.root());
        equal(0, people(mia), "removed");
        equal("This friend is not in your list any more.", mia.refused("friendChat", "id", ben.home.root()), "a sentence for the page");
    }

    private static void friendCode() {
        Screen[] both = strangers();
        Screen mia = both[0], ben = both[1];
        Map<String, Object> shown = ben.gets("friendCode");
        equal(PersonServiceTest.set("url", "qrDataUrl", "until"), new java.util.TreeSet<>(shown.keySet()), "what it says");
        String code = ben.pictured, device = (String) ben.gets("qr", "size", "large").get("url");
        check(!code.equals(shown.get("url")), "the picture adds at once, the link does not");
        List<String> said = new ArrayList<>();
        String id = mia.asks("friendScan");
        for (String text : new String[] { device, device, "https://example.com" }) check(!mia.scan.read(text, said::add), "it stays open");
        equal(Arrays.asList(PersonPage.DEVICE_CODE, PersonPage.NO_FRIEND_CODE), said, "a sentence for each code");
        check(mia.scan.read(code, said::add), "the camera closes");
        mia.world.later(5 * SECOND);
        check(cast(mia.result(id)).containsKey("friends"), "the page hears that it adds");
        equal(1, people(mia), "Mia has Ben");
        equal(1, people(ben), "Ben has Mia");
        id = mia.asks("friendScan");
        mia.scan.closed();
        mia.settle();
        equal(null, mia.result(id), "closed by the person");
        mia.tap();
        mia.asks("scan");
        said.clear();
        check(!mia.scan.read(code, said::add), "a friend's code adds no device");
        equal(Collections.singletonList(PersonPage.FRIEND_CODE), said, "and says where it belongs");
    }

    /** The page that showed a code is gone. The code has its last minutes and then counts for nothing. */
    private static void friendCodeGone() {
        Screen[] both = strangers();
        both[1].gets("friendCode");
        String code = both[1].pictured;
        both[1].page.closed();
        both[1].world.later(Desk.CODE_MS + SECOND);
        both[0].asks("friendAdd", "url", code);
        both[0].world.later(5 * SECOND);
        equal(0, people(both[0]), "a code nobody shows any more");
    }

    private static void friendAgent() {
        Screen[] both = strangers();
        Screen mia = both[0], ben = both[1];
        Object[][] makes = { { "friendAdd", "number", of(ben, "number") }, { "friendEnter", "digits", "4217" }, { "friendTap", "id", "x", "yes", true },
            { "friendRemove", "id", "x" }, { "friendCode" }, { "friendScan" } };
        mia.acted = mia.now();
        for (Object[] one : makes) equal(PersonPage.AGENT, mia.refused((String) one[0], Arrays.copyOfRange(one, 1, one.length)), "an agent: " + one[0]);
        check(mia.gets("friends") != null, "what stands may be seen");
        mia.acted = 0;
        mia.aside = true;
        for (Object[] one : makes) equal(PersonPage.AGENT, mia.refused((String) one[0], Arrays.copyOfRange(one, 1, one.length)), "aside: " + one[0]);
        equal(PersonPage.AGENT, mia.refused("friends"), "nor what stands");
        ben.gets("friendAdd", "number", mia.home.view().get("number"));
        ben.world.later(5 * SECOND);
        equal(0, mia.words("myId.friends"), "what another screen hears");
        mia.aside = false;
        check(of(mia, "asking") != null, "the phone's own screen does");
        mia.gets("friendNo");
        mia.asks("friendScan");
        PersonPage.Scan scan = mia.scan;
        mia.world.later(SECOND);
        mia.acted = mia.now();
        ben.gets("friendCode");
        check(scan.read(ben.pictured, no -> {}), "the camera closes");
        mia.acted = 0;
        mia.world.later(5 * SECOND);
        equal(0, people(mia), "a code an agent held up");
    }

    private static void friendShapes() {
        Screen mia = strangers()[0];
        String text = String.join("", Collections.nCopies(Friends.TEXT_MAX + 1, "a")), sdp = String.join("", Collections.nCopies(Friends.SDP_MAX + 1, "a"));
        Object[][] wrong = { { "friends", "id", "x" }, { "friendAdd" }, { "friendAdd", "number", "123456789", "url", "x" }, { "friendAdd", "number", 5 }, { "friendEnter" },
            { "friendTap", "id", "x" }, { "friendTap", "id", "x", "yes", "yes" }, { "friendSend", "id", "x", "line", "l" }, { "friendSend", "id", "x", "line", "l", "text", text },
            { "friendSend", "id", "x", "line", "l", "text", "a", "by", "me" }, { "friendChat" }, { "friendChat", "id", "x", "before", 7 }, { "friendCall", "id", "x", "call", "c" },
            { "friendCall", "id", "x", "call", "c", "do", "offer", "sdp", sdp }, { "friendScan", "instead", true }, { "friendLine", "id", "x" } };
        for (Object[] one : wrong) equal(PersonPage.WRONG, mia.refused((String) one[0], Arrays.copyOfRange(one, 1, one.length)), "a wrong call: " + one[0]);
        equal(null, mia.scan, "no camera");
    }

    private static void friendNotice() {
        Screen mia = strangers()[0];
        mia.page.friendShow("ben");
        equal(0, mia.words("myId.friendShow"), "a page that may not have its port yet");
        mia.page.answered();
        mia.page.answered();
        equal(1, mia.words("myId.friendShow"), "once");
        equal(Json.map("t", "myId.friendShow", "id", "ben"), mia.heard.get(mia.heard.size() - 1), "with the friend");
        mia.page.friendShow(null);
        equal(Json.map("t", "myId.friendShow"), mia.heard.get(mia.heard.size() - 1), "somebody who asks");
        equal(0, mia.words("myId.show"), "no device asks");
    }

    private static void off() {
        Screen office = two()[0];
        check(office.page.runs(), "it runs");
        office.runs = false;
        check(!office.page.runs(), "it does not");
        equal(PersonPage.OFF, office.refused("get"), "what the page hears");
        office.tap();
        equal(PersonPage.OFF, office.refused("decline"), "with a press");
    }
}
