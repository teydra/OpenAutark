// Two people become friends (29.12.2026): whole phones with My ID running, on one clock (PlayedAir carries the request, FriendAir what they say
// after it), driven by the calls of the People screen. Mia has a phone and nothing else; Ben has one or two.
// Owns: the cases of FriendMeet, FriendDesk and Codes, from the number to the first line both ways. Never: the digits' arithmetic
// (relay/find's own tests), what friends keep and hear later (FriendsTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.PersonServiceTest.Heard;
import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class FriendMeetTest {
    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;
    private static final List<String> NOBODY = Collections.emptyList();

    private static final class Play {
        final World world = new World();
        final Home mia, ben;
        /** All phones of Ben. */
        final Home[] bens;

        Play(int bensPhones) {
            world.air = new PlayedAir(world.time);
            mia = home("Mia's phone", "Mia", PersonServiceTest.together(1)[0]);
            Phone[] phones = PersonServiceTest.together(bensPhones);
            bens = new Home[bensPhones];
            for (int i = 0; i < bensPhones; i++) bens[i] = home("Ben's phone " + i, "Ben", phones[i]);
            ben = bens[0];
            mia.start();
            for (Home one : bens) one.start();
            world.later(MINUTE);
        }

        private Home home(String name, String person, Phone phone) {
            Home home = world.home(name, phone);
            home.person = person;
            return home;
        }

        Heard asks(Home at, String call, Object... params) {
            Heard heard = Heard.of(world, answer -> at.service.friend(call, Json.map(params), answer));
            world.later(SECOND);
            return heard;
        }
        Map<String, Object> state(Home at) { return asks(at, "friends").good(); }
        Map<?, ?> part(Home at, String name) { return (Map<?, ?>) state(at).get(name); }
        List<String> people(Home at) {
            List<String> names = new ArrayList<>();
            for (Object one : (List<?>) state(at).get("friends")) names.add((String) ((Map<?, ?>) one).get("name"));
            return names;
        }
        String number(Home of) { return (String) of.view().get("number"); }
        void adds(Home who, Home whom) { asks(who, "friendAdd", "number", number(whom)).good(); }
        Map<String, Object> enters(Home at, String digits) { return asks(at, "friendEnter", "digits", digits).good(); }
        void writes(Home from, Home to, String text) { asks(from, "friendSend", "id", to.root(), "line", "l" + world.time.at, "text", text).good(); }
        /** `>` mine, `>+` mine and arrived, `<` theirs. */
        List<String> chat(Home at, Home with) {
            List<String> lines = new ArrayList<>();
            for (Object one : (List<?>) asks(at, "friendChat", "id", with.root()).good().get("lines")) {
                Map<?, ?> line = (Map<?, ?>) one;
                lines.add((line.get("mine") == null ? "< " : line.get("got") == null ? "> " : ">+ ") + line.get("text"));
            }
            return lines;
        }
        void bothWrite() {
            writes(mia, ben, "Hi Ben");
            writes(ben, mia, "Hi Mia");
            equal(Arrays.asList(">+ Hi Ben", "< Hi Mia"), chat(mia, ben), "Mia's chat");
            equal(Arrays.asList("< Hi Ben", ">+ Hi Mia"), chat(ben, mia), "Ben's chat");
        }
        void apart(String why) {
            equal(NOBODY, people(mia), why + ": nobody with Mia");
            equal(NOBODY, people(ben), why + ": nobody with Ben");
        }
        boolean heard(Home at, String event) {
            for (Map<String, Object> one : at.events) if (event.equals(one.get("t"))) return true;
            return false;
        }
        String notice(Home at) { return at.notices.isEmpty() ? null : at.notices.get(at.notices.size() - 1); }
    }

    /** Mia types Ben's nine digits, her phone shows four, his rings, he types them. `turned`: Ben is the one who asks. */
    private static void number(boolean turned) {
        Play play = new Play(1);
        Home asks = turned ? play.ben : play.mia, asked = turned ? play.mia : play.ben;
        play.adds(asks, asked);
        equal("4217", play.part(asks, "adding").get("digits"), "the four digits");
        check(play.part(asked, "asking") != null, "the other is asked");
        check(!Json.write(Json.map("asking", play.part(asked, "asking"))).contains(asks.person), "without a name nobody has proved");
        equal("ask null", play.notice(asked), "and the phone tells it");
        Map<String, Object> done = play.enters(asked, "4217");
        equal(asks.person, done.get("name"), "who it is");
        equal(Boolean.TRUE, done.get("ok"), "added");
        equal(Collections.singletonList(asks.person), play.people(asked), "in the list of the one who was asked");
        equal(Collections.singletonList(asked.person), play.people(asks), "and of the one who asked");
        equal(asked.person, play.part(asks, "added").get("name"), "whose screen says it");
        equal(null, play.part(asks, "adding"), "and shows no digits any more");
        equal(null, play.part(asked, "asking"), "nobody asks any more");
        equal("-", play.notice(asked), "the notice went");
        check(play.heard(asks, "myId.friends") && play.heard(asked, "myId.friends"), "open pages heard it without asking");
        play.asks(asks, "friendStop").good();
        equal(null, play.part(asks, "added"), "read and done");
        play.bothWrite();
        check(play.mia.notices.contains("line Ben Hi Mia") && play.ben.notices.contains("line Mia Hi Ben"), "each phone tells the other's line");
    }

    private static void wrong() {
        Play play = new Play(1);
        play.adds(play.mia, play.ben);
        equal("{no=wrong, left=2}", play.enters(play.ben, "0000").toString(), "once");
        equal("2", String.valueOf(play.part(play.ben, "asking").get("left")), "two left");
        equal("{no=wrong, left=1}", play.enters(play.ben, "1111").toString(), "twice");
        Map<String, Object> last = play.enters(play.ben, "2222");
        check(last.get("ok") == null && last.get("no") != null, "three times: " + last);
        equal("wrong", play.part(play.mia, "adding").get("stop"), "Mia reads why");
        equal(null, play.part(play.ben, "asking"), "nobody asks Ben any more");
        play.apart("wrong digits");
        play.asks(play.mia, "friendStop").good();
        equal(null, play.part(play.mia, "adding"), "closed");
    }

    private static void declined() {
        Play play = new Play(1);
        play.adds(play.mia, play.ben);
        play.asks(play.ben, "friendNo").good();
        equal(null, play.part(play.ben, "asking"), "his phone asks no more");
        equal(null, play.part(play.mia, "adding").get("stop"), "a no to digits nobody has proved is told to nobody");
        play.world.later(10 * MINUTE);
        equal("silent", play.part(play.mia, "adding").get("stop"), "for Mia it is as if he was not there");
        play.apart("declined");
        play.adds(play.mia, play.ben);
        play.asks(play.mia, "friendStop").good();
        equal(null, play.part(play.mia, "adding"), "Mia changed her mind");
        play.asks(play.ben, "friendEnter", "digits", "4217");
        play.apart("taken back");
    }

    /** Numbers and codes that add nobody. */
    private static void nobody() {
        Play play = new Play(1);
        play.adds(play.mia, play.mia);
        equal("own", play.part(play.mia, "adding").get("stop"), "her own number");
        equal("bad_request", play.asks(play.mia, "friendAdd", "number", "12345").bad(), "too short");
        equal("bad_request", play.asks(play.mia, "friendAdd", "url", "https://example.org/x").bad(), "no code");
        equal("bad_request", play.asks(play.mia, "friendAdd", "url", play.ben.service.openCode()).bad(), "a code that adds a device");
        play.world.air.away = true;
        play.adds(play.mia, play.ben);
        play.world.later(10 * MINUTE);
        equal("silent", play.part(play.mia, "adding").get("stop"), "nobody answers");
        play.apart("nobody");
        equal("not_found", play.asks(play.mia, "friendChat", "id", play.ben.root()).bad(), "no chat with a stranger");
        Home alone = play.world.home("New", new Phone()).start();
        play.world.later(SECOND);
        equal("{is=no, friends=[]}", play.state(alone).toString(), "a phone without a My ID has nobody");
        equal("unavailable", play.asks(alone, "friendAdd", "number", play.number(play.ben)).bad(), "and adds nobody");
    }

    /** The code Ben shows is as good as the digits; the link, which travels, needs his yes. */
    private static void code(boolean link, boolean yes) {
        Play play = new Play(1);
        Map<String, Object> code = play.asks(play.ben, "friendCode").good();
        play.asks(play.mia, "friendAdd", "url", code.get(link ? "url" : "code")).good();
        if (link) {
            Map<?, ?> tap = (Map<?, ?>) play.part(play.ben, "asking").get("tap");
            play.apart("before his yes");
            play.asks(play.ben, "friendTap", "id", tap.get("id"), "yes", yes).good();
        }
        play.world.later(5 * SECOND);
        if (link && !yes) {
            equal("declined", play.part(play.mia, "adding").get("stop"), "Mia reads it");
            play.apart("his no");
            return;
        }
        equal(Collections.singletonList("Ben"), play.people(play.mia), "Mia has Ben");
        equal(Collections.singletonList("Mia"), play.people(play.ben), "Ben has Mia");
        play.bothWrite();
    }

    /** Ben has two phones: he types on one, the other knows Mia as well, and both hear her. */
    private static void twoPhones() {
        Play play = new Play(2);
        Home first = play.bens[0], second = play.bens[1];
        play.adds(play.mia, play.ben);
        check(play.part(first, "asking") != null && play.part(second, "asking") != null, "both ring");
        play.enters(second, "4217");
        play.world.later(MINUTE);
        equal(null, play.part(first, "asking"), "the other rings no more");
        for (Home one : play.bens) equal(Collections.singletonList("Mia"), play.people(one), "Mia is on " + one.name);
        equal(Collections.singletonList("Ben"), play.people(play.mia), "Ben is one person");
        play.writes(play.mia, play.ben, "Hi Ben");
        for (Home one : play.bens) equal(Collections.singletonList("< Hi Ben"), play.chat(one, play.mia), "it came to " + one.name);
        play.writes(first, play.mia, "from the first");
        play.writes(second, play.mia, "from the second");
        equal(Arrays.asList(">+ Hi Ben", "< from the first", "< from the second"), play.chat(play.mia, play.ben), "one chat with Ben");
        equal(play.chat(first, play.mia), play.chat(second, play.mia), "the same on both of his");
        // One of his phones is taken out of his My ID: it has no friends any more, and Mia writes to the other.
        first.remove(second).good();
        play.world.later(MINUTE);
        check(!"in".equals(play.state(second).get("is")), "taken out");
        equal(Collections.singletonList("Mia"), play.people(first), "the one that stays keeps her");
        play.writes(play.mia, play.ben, "still there?");
        equal("< still there?", play.chat(first, play.mia).get(3), "and hears her");
    }

    /** Mia has Ben already when she lets a new phone of hers in: it gets him, writes to him and hears him. Taken out again, it has nobody. */
    private static void newPhone() {
        Play play = new Play(1);
        play.adds(play.mia, play.ben);
        play.enters(play.ben, "4217");
        play.writes(play.mia, play.ben, "from the first");
        Home second = play.home("Mia's new phone", "Mia", new Phone()).start();
        play.world.later(SECOND);
        equal(NOBODY, play.people(second), "a new phone knows nobody");
        String number = play.number(play.mia);
        Heard.of(play.world, answer -> second.service.join(number, null, false, answer)).good();
        play.world.later(5 * SECOND);
        String digits = (String) ((Map<?, ?>) second.page().get("joining")).get("digits");
        play.mia.enter(digits);
        play.world.later(MINUTE);
        equal("in", second.is(), "let in");
        equal(Collections.singletonList("Ben"), play.people(second), "and Ben is there, without anybody asking for him");
        play.writes(second, play.ben, "from the new one");
        equal(Arrays.asList("< from the first", "< from the new one"), play.chat(play.ben, play.mia), "for Ben it is the same Mia");
        play.writes(play.ben, play.mia, "to both");
        equal("< to both", play.chat(second, play.ben).get(play.chat(second, play.ben).size() - 1), "the new one hears him");
        check(play.chat(play.mia, play.ben).contains("< to both"), "and so does the first");
        second.events.clear();
        play.mia.remove(second).good();
        play.world.later(MINUTE);
        equal("no", play.state(second).get("is"), "taken out");
        check(second.events.stream().anyMatch(one -> one.get("state") instanceof Map<?, ?> state && NOBODY.equals(state.get("friends"))), "its page and its background service hear that nobody is left");
    }

    /** What Ben gives back is lost, and Mia's app is closed: she has him all the same, and he hears what she wrote before. */
    private static void lostAndClosed() {
        Play play = new Play(1);
        FriendAir air = play.world.air.friends;
        play.world.air.losesBack = true;
        play.adds(play.mia, play.ben);
        play.enters(play.ben, "4217");
        air.off(play.ben.me());
        play.writes(play.mia, play.ben, "Hi Ben");
        play.mia.service.stop();
        play.world.later(MINUTE);
        Home mia = play.world.again(play.mia);
        mia.person = "Mia";
        mia.start();
        play.world.later(MINUTE);
        equal(Collections.singletonList("Ben"), play.people(mia), "Ben is still there");
        equal(Collections.singletonList("> Hi Ben"), play.chat(mia, play.ben), "her line waits");
        air.on(play.ben.me());
        play.world.later(MINUTE);
        equal(Collections.singletonList("< Hi Ben"), play.chat(play.ben, mia), "and comes");
        equal(Collections.singletonList(">+ Hi Ben"), play.chat(mia, play.ben), "she sees it");
    }

    private static void rings() {
        Play play = new Play(1);
        play.adds(play.mia, play.ben);
        play.enters(play.ben, "4217");
        play.asks(play.mia, "friendCall", "id", play.ben.root(), "call", "c1", "do", "ring").good();
        equal("call Mia", play.notice(play.ben), "the phone rings");
        play.ben.events.clear();
        play.state(play.ben);
        check(play.heard(play.ben, "myId.friendCall"), "a page that opens now hears it too");
        play.asks(play.ben, "friendCall", "id", play.mia.root(), "call", "c1", "do", "take", "to", play.mia.me()).good();
        check(play.heard(play.mia, "myId.friendCall"), "Mia hears that he takes it");
        equal("-", play.notice(play.ben), "and his phone rings no more");
        play.asks(play.mia, "friendRemove", "id", play.ben.root()).good();
        equal(NOBODY, play.people(play.mia), "removed");
        equal("not_found", play.asks(play.mia, "friendCall", "id", play.ben.root(), "call", "c2", "do", "ring").bad(), "no call to who is gone");
    }

    public static void main(String[] args) {
        Map<String, Runnable> own = new LinkedHashMap<>();
        own.put("Mia types Ben's number", () -> number(false));
        own.put("Ben types Mia's", () -> number(true));
        own.put("wrong digits three times", FriendMeetTest::wrong);
        own.put("a no, and a change of mind", FriendMeetTest::declined);
        own.put("who cannot be added", FriendMeetTest::nobody);
        own.put("the code on Ben's screen", () -> code(false, true));
        own.put("the link, with his yes", () -> code(true, true));
        own.put("the link, with his no", () -> code(true, false));
        own.put("Ben has two phones", FriendMeetTest::twoPhones);
        own.put("Mia lets a new phone in when she has Ben already", FriendMeetTest::newPhone);
        own.put("the note is lost and the app was closed", FriendMeetTest::lostAndClosed);
        own.put("a call rings", FriendMeetTest::rings);
        List<Map<String, Object>> cases = new ArrayList<>();
        for (String name : own.keySet()) cases.add(Json.map("name", name));
        PersonLineTest.all("become friends", cases, one -> own.get(String.valueOf(one.get("name"))).run());
        PersonLineTest.ended("become friends");
        System.exit(0);
    }
}
