// Friends once they are friends (29.12.2026): what each phone keeps of the other, writes and hears, with several devices of both people on one
// clock (FriendAir carries). Mia is `Mia` with the phones mia1, mia2; Ben is `Ben` with ben1, ben2.
// Owns: the cases of Friends, FriendBook, FriendRow and FriendOwed. Never: how they became friends (FriendMeetTest), the relays (FriendTextsTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.pub;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class FriendsTest {
    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;

    /** One clock and the messages between all devices of one case. */
    private static final class Play {
        final Time time = new Time(1_800_000_000_000L);
        final FriendAir air = new FriendAir(time);
        /** The device lists as their people have them, by root. */
        final Map<String, List<Object>> lists = new LinkedHashMap<>();

        Play() {
            lists.put("Mia", new ArrayList<>(Collections.singletonList(People.open("Mia", "mia1"))));
            lists.put("Ben", new ArrayList<>(Collections.singletonList(People.open("Ben", "ben1"))));
        }

        void later(long ms) { time.until(time.at + ms); }
        Phone1 phone(String root, String name) { return new Phone1(this, root, name, new Phone.TestDisk()).opens(); }

        /** Both have the other, each through this one device. */
        void meet(Phone1 mia, Phone1 ben) {
            equal(ben.root + "!", mia.friends.add(pub(ben.root), ben.key, ben.root + "!", lists.get(ben.root), note(ben.root, mia.root, ben.name), note(mia.root, ben.root, mia.name)), "the name");
            equal(mia.root + "!", ben.friends.add(pub(mia.root), mia.key, mia.root + "!", lists.get(mia.root), note(mia.root, ben.root, mia.name), note(ben.root, mia.root, ben.name)), "the name");
            later(SECOND);
        }
    }

    /** One phone with its friends; the disk outlives the app. */
    private static final class Phone1 implements Friends.Around {
        final Play play;
        final String root, name, key;
        final Phone.TestDisk disk;
        final Friends friends;
        /** What came in as new, `<friend>: <text>`. */
        final List<String> came = new ArrayList<>();
        final List<Map<String, Object>> calls = new ArrayList<>();
        int changes;

        Phone1(Play play, String root, String name, Phone.TestDisk disk) {
            this.play = play;
            this.root = root;
            this.name = name;
            this.disk = disk;
            key = pub(name);
            friends = new Friends(disk, () -> People.listOf(play.lists.get(root)), key, () -> play.time.at, this);
        }

        Phone1 opens() { friends.opens(play.air.post(key, friends)); return this; }
        /** The app was closed and starts anew. */
        Phone1 again() { friends.close(); return new Phone1(play, root, name, disk).opens(); }

        @Override public void changed() { changes++; }
        @Override public void lines(String friend, FriendBook.Said said) { if (said != null) came.add(People.name(friend) + ": " + said.text); }
        @Override public void called(Map<String, Object> call) { calls.add(call); }

        String writes(String to, String text) {
            String id = Crypto.b64url(Crypto.random(12));
            check(friends.send(pub(to), id, text) != null, name + " writes to " + to);
            return id;
        }
        /** The chat as this phone shows it: `>` mine, `>+` mine and arrived, `<` theirs. */
        List<String> chat(String with) {
            List<String> shown = new ArrayList<>();
            for (Object one : (List<?>) friends.chat(pub(with), null).get("lines")) {
                Map<?, ?> line = (Map<?, ?>) one;
                shown.add((line.get("mine") == null ? "< " : line.get("got") == null ? "> " : ">+ ") + line.get("text"));
            }
            return shown;
        }
        Map<?, ?> shown(String friend) {
            for (Object one : friends.all()) if (pub(friend).equals(((Map<?, ?>) one).get("id"))) return (Map<?, ?>) one;
            return null;
        }
        FriendPost.Read hears(String from, String id, Map<String, Object> body) { return friends.reads(pub(from), said(id, play.time.at, body)); }
        Map<?, ?> row(String of) {
            for (Object one : (List<?>) Json.object(new String(disk.files.get("friends.json"), StandardCharsets.UTF_8)).get("friends")) if (pub(of).equals(((Map<?, ?>) one).get("id"))) return (Map<?, ?>) one;
            return null;
        }
    }

    private static Map<String, Object> said(String id, long at, Map<String, Object> body) { return Json.object(Json.write(Json.map("kind", "friend", "id", id, "at", at, "body", body))); }
    private static Map<String, Object> note(String me, String them, String by) {
        return Json.map("me", pub(me), "them", pub(them), "by", pub(by), "signed", People.sign(by, ProofV2.friendText(pub(me), pub(them), pub(by))));
    }
    private static Map<String, Object> row(String id, long n, String name, long at, boolean gone, Map<String, Object> theirs, Map<String, Object> mine, List<?> list) {
        Map<String, Object> row = Json.map("id", pub(id), "n", n, "name", name, "at", at, "list", list);
        if (gone) row.put("gone", true);
        if (theirs != null) row.put("theirs", theirs);
        if (mine != null) row.put("mine", mine);
        return row;
    }
    private static Map<String, Object> word(String w, String field, Object value) { return Json.map("w", w, field, value); }
    private static List<String> list(String... values) { return Arrays.asList(values); }

    // ------------------------------------------------------------------ writing

    private static void write() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        equal(null, mia.shown("Ben").get("last"), "nothing said yet");
        mia.writes("Ben", "Hi Ben");
        equal(list("> Hi Ben"), mia.chat("Ben"), "on its way");
        play.later(SECOND);
        equal(list("Mia: Hi Ben"), ben.came, "Ben's phone tells it");
        equal(list(">+ Hi Ben"), mia.chat("Ben"), "it arrived");
        equal(1, ((Number) ben.shown("Mia").get("unread")).intValue(), "unread");
        ben.friends.read(pub("Mia"));
        equal(null, ben.shown("Mia").get("unread"), "read");
        ben.writes("Mia", "Hi Mia");
        play.later(SECOND);
        equal(list(">+ Hi Ben", "< Hi Mia"), mia.chat("Ben"), "both ways");
        equal(list("< Hi Ben", ">+ Hi Mia"), ben.chat("Mia"), "the same with Ben");
        equal(null, mia.friends.chat(pub("Eva"), null), "no chat with a stranger");
        equal(null, mia.friends.send(pub("Eva"), "x1", "Hi"), "and no line to one");
    }

    /** Ben's phone is off, Mia's app is closed and opened, and what Ben confirms gets lost: all of it arrives, in order and once. */
    private static void later() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        play.air.off(ben.key);
        for (String text : list("one", "two", "three")) mia.writes("Ben", text);
        play.later(MINUTE);
        mia = mia.again();
        equal(list("> one", "> two", "> three"), mia.chat("Ben"), "still under way");
        play.air.unheard.add(ben.key);
        play.air.on(ben.key);
        play.later(MINUTE);
        equal(list("Mia: one"), ben.came, "it came, but Mia does not know");
        mia = mia.again();
        play.air.unheard.clear();
        play.later(MINUTE);
        equal(list("Mia: one", "Mia: two", "Mia: three"), ben.came, "once each and in order");
        equal(list(">+ one", ">+ two", ">+ three"), mia.chat("Ben"), "all arrived");
        mia = mia.again();
        play.later(MINUTE);
        equal(3, ben.came.size(), "nothing is said again that arrived");
        equal(list(), play.air.waiting(mia.key, ben.key), "nothing waits");
    }

    /** The note Ben gives back got lost on the way: he counts all the same, and the note may come later. */
    private static void lostNote() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        mia.friends.add(pub("Ben"), ben.key, "Ben", play.lists.get("Ben"), null, note("Mia", "Ben", "mia1"));
        ben.friends.add(pub("Mia"), mia.key, "Mia", play.lists.get("Mia"), note("Mia", "Ben", "mia1"), note("Ben", "Mia", "ben1"));
        mia.writes("Ben", "Hi");
        ben.writes("Mia", "Hello");
        play.later(SECOND);
        equal(list(">+ Hi", "< Hello"), mia.chat("Ben"), "without the note");
        equal(null, mia.row("Ben").get("theirs"), "none yet");
        mia.friends.noted(note("Eva", "Mia", "ben1"));
        mia.friends.noted(note("Ben", "Eva", "ben1"));
        equal(null, mia.row("Ben").get("theirs"), "a note for somebody else is none");
        mia.friends.noted(note("Ben", "Mia", "ben1"));
        check(mia.row("Ben").get("theirs") != null, "it came later");
        Phone1 after = mia.again();
        check(after.shown("Ben") != null, "and stands in the file");
    }

    // ------------------------------------------------------------------ more devices

    /** Mia's second phone: it learns her friends, hears what she writes on the first, and writes as well. */
    private static void ownSecond() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        play.lists.get("Mia").add(People.add("Mia", "mia1", "mia2"));
        Phone1 other = play.phone("Mia", "mia2");
        mia.friends.listed();
        play.later(SECOND);
        check(other.shown("Ben") != null, "the second phone has Ben");
        mia.writes("Ben", "from the first");
        play.later(SECOND);
        equal(list(">+ from the first"), other.chat("Ben"), "what the first wrote stands there too");
        equal(list(), other.came, "and rings nowhere");
        other.writes("Ben", "from the second");
        play.later(SECOND);
        equal(list("Mia: from the first", "Mia: from the second"), ben.came, "Ben knows the second phone and hears each once");
        ben.writes("Mia", "to both");
        play.later(SECOND);
        equal(list(">+ from the first", ">+ from the second", "< to both"), mia.chat("Ben"), "the first");
        equal(mia.chat("Ben"), other.chat("Ben"), "the second the same");
        other.friends.remove(pub("Ben"));
        play.later(SECOND);
        equal(null, mia.shown("Ben"), "removed on one, removed on the other");
        play.lists.get("Mia").add(People.remove("Mia", "mia1", list("mia2"), list()));
        mia.friends.listed();
        equal(FriendPost.Read.REFUSED, mia.hears("mia2", "row:x", word("row", "row", mia.row("Ben"))), "a phone that was taken out says nothing here");
    }

    /** Ben gets a second phone. Mia hears of it after her own list has changed, while Ben's first phone is off: the second hears her list and
     *  what waits, although nothing at Mia's changes after that. `row`: she hears it from her other phone, else from Ben's first. */
    private static void benSecond(boolean row) {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        play.lists.get("Ben").add(People.add("Ben", "ben1", "ben2"));
        Phone1 second = play.phone("Ben", "ben2");
        ben.friends.listed();
        play.air.off(mia.key);
        play.later(SECOND);
        check(second.shown("Mia") != null, "Ben's second phone has Mia as she was");
        play.air.off(ben.key);
        play.air.on(mia.key);
        play.lists.get("Mia").add(People.add("Mia", "mia1", "mia2"));
        mia.friends.listed();
        mia.writes("Ben", "are you there?");
        play.later(MINUTE);
        equal(list(), second.came, "Mia does not know the second phone yet");
        if (row) {
            Map<String, Object> knows = new LinkedHashMap<>();
            for (Map.Entry<?, ?> one : mia.row("Ben").entrySet()) knows.put((String) one.getKey(), one.getValue());
            knows.put("list", play.lists.get("Ben"));
            equal(FriendPost.Read.KEPT, mia.hears("mia2", "row:1", word("row", "row", knows)), "from her other phone");
        } else equal(FriendPost.Read.KEPT, mia.hears("ben1", "list:1", word("list", "list", play.lists.get("Ben"))), "from Ben's first phone");
        play.later(MINUTE);
        equal(list("Mia: are you there?"), second.came, "what waited came to the second phone");
        check(play.air.words(mia.key, second.key).contains("list KEPT"), "and Mia's list");
        Phone1 other = play.phone("Mia", "mia2");
        other.hears("mia1", "row:2", word("row", "row", mia.row("Ben")));
        other.writes("Ben", "from my new phone");
        play.later(MINUTE);
        equal(list("Mia: are you there?", "Mia: from my new phone"), second.came, "so her new phone is no stranger there");
    }

    /** Two phones of Mia add Ben at the same moment, each under another name: they come to one row and are quiet then. */
    private static void sameTime() {
        Play play = new Play();
        play.lists.get("Mia").add(People.add("Mia", "mia1", "mia2"));
        play.lists.get("Ben").add(People.add("Ben", "ben1", "ben2"));
        Phone1 one = play.phone("Mia", "mia1"), two = play.phone("Mia", "mia2");
        one.friends.add(pub("Ben"), pub("ben1"), "Ben", play.lists.get("Ben"), note("Ben", "Mia", "ben1"), note("Mia", "Ben", "mia1"));
        two.friends.add(pub("Ben"), pub("ben2"), "Benny", play.lists.get("Ben"), note("Ben", "Mia", "ben2"), note("Mia", "Ben", "mia2"));
        play.later(10 * MINUTE);
        equal("Benny", one.shown("Ben").get("name"), "the greater name");
        equal(one.row("Ben"), two.row("Ben"), "the same row on both");
        equal(list("row KEPT"), play.air.words(one.key, two.key), "said once");
        equal(list("row KEPT"), play.air.words(two.key, one.key), "and once back");
    }

    /** rowsJoined of the PC: the same from both sides, whatever the two rows differ in. */
    private static void joined() {
        List<?> small = Collections.singletonList(People.open("Ben", "ben1"));
        List<?> big = Arrays.asList(People.open("Ben", "ben1"), People.add("Ben", "ben1", "ben2"));
        Map<String, Object> first = note("Ben", "Mia", "ben1"), second = note("Ben", "Mia", "ben2");
        Map<String, Object> greater = ((String) first.get("signed")).compareTo((String) second.get("signed")) > 0 ? first : second;
        FriendRow a = row(row("Ben", 2, "Ben", 10, false, first, null, small)), b = row(row("Ben", 2, "Al", 20, true, second, note("Mia", "Ben", "mia1"), big));
        for (FriendRow both : Arrays.asList(a.joined(b), b.joined(a))) {
            equal("Al", both.name, "the later name");
            equal(20L, both.at, "the later time");
            check(both.gone, "a removal holds");
            equal(greater.get("signed"), both.theirs.get("signed"), "the greater note");
            check(both.mine != null, "the note only one has");
            equal(2, both.list.entries.size(), "the lists joined");
            check(both.joined(a) == both && both.joined(b) == both, "nothing more to learn");
        }
        FriendRow later = row(row("Ben", 3, "Al", 5, false, null, null, small));
        for (FriendRow both : Arrays.asList(later.joined(b), b.joined(later))) {
            equal(3L, both.n, "the higher number holds");
            check(!both.gone && both.theirs == null, "with all of its own");
            equal(2, both.list.entries.size(), "but the lists are joined");
        }
        Map<String, Object> forged = note("Ben", "Mia", "ben1");
        forged.put("signed", People.sign("eva1", "x"));
        FriendRow without = row(row("Ben", 1, "Ben", 1, false, forged, null, small));
        check(without != null && without.theirs == null, "a note that does not hold is none");
        check(row(row("Ben", 1, "", 1, false, null, null, small)) == null, "no row without a name");
        check(row(row("Mia", 1, "Mia", 1, false, null, null, Collections.singletonList(People.open("Mia", "mia1")))) == null, "nobody is their own friend");
        check(row(row("Ben", 1, "Ben", 1, false, null, null, Collections.singletonList(People.open("Eva", "eva1")))) == null, "another person's list");
    }
    private static FriendRow row(Map<String, Object> value) { return FriendRow.of(Json.object(Json.write(value)), pub("Mia"), Signatures::fits); }

    // ------------------------------------------------------------------ removing

    private static void removed() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        ben.writes("Mia", "before");
        play.later(SECOND);
        play.air.words(ben.key, mia.key);
        mia.friends.remove(pub("Ben"));
        equal(null, mia.shown("Ben"), "gone from the list");
        ben.writes("Mia", "after");
        check(ben.friends.call(pub("Mia"), Json.map("call", "c1", "do", "ring"), null), "Ben rings");
        play.later(MINUTE);
        equal(list(), play.air.words(ben.key, mia.key), "neither line nor call is read");
        equal(FriendPost.Read.REFUSED, mia.hears("ben1", "x", word("line", "text", "after")), "nor taken if it were");
        equal(list("< before", "> after"), flipped(ben.chat("Mia")), "Ben sees that it did not arrive");
        equal(0, mia.calls.size(), "nothing rang");
        equal(null, mia.friends.send(pub("Ben"), "y1", "Hi"), "Mia cannot write either");
        mia = mia.again();
        equal(null, mia.shown("Ben"), "also after a start");
        play.meet(mia, ben);
        play.later(MINUTE);
        equal(3L, ((Number) mia.row("Ben").get("n")).longValue(), "added, removed, added");
        equal(list("< before", "< after"), mia.chat("Ben"), "the old chat is there, and what waited came");
        mia.writes("Ben", "welcome back");
        play.later(SECOND);
        equal(list("Mia: welcome back"), ben.came, "and both write again");
    }
    /** Ben's lines as Mia would have them. */
    private static List<String> flipped(List<String> chat) {
        List<String> other = new ArrayList<>();
        for (String line : chat) other.add(line.startsWith(">+ ") ? "< " + line.substring(3) : line);
        return other;
    }

    // ------------------------------------------------------------------ calls

    private static void calls() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        mia.friends.call(pub("Ben"), Json.map("call", "c1", "do", "ring"), null);
        play.later(SECOND);
        equal("ring", ben.calls.get(0).get("do"), "it rings");
        equal(mia.key, ben.calls.get(0).get("device"), "with the phone that calls");
        equal("Mia!", ben.calls.get(0).get("name"), "and the name Ben knows");
        check(ben.friends.ringing() != null, "for a page that opens now");
        ben.friends.call(pub("Mia"), Json.map("call", "c1", "do", "answer", "sdp", "v=0"), mia.key);
        mia.friends.call(pub("Ben"), Json.map("call", "c1", "do", "end", "why", "hung"), null);
        play.later(SECOND);
        equal("v=0", mia.calls.get(0).get("sdp"), "the answer");
        equal("hung", ben.calls.get(1).get("why"), "the end");
        equal(null, ben.friends.ringing(), "rings no more");
        play.air.off(ben.key);
        mia.friends.call(pub("Ben"), Json.map("call", "c2", "do", "ring"), null);
        play.later(40 * SECOND);
        play.air.on(ben.key);
        play.later(SECOND);
        equal(2, ben.calls.size(), "a ring of 40 seconds ago rings nobody");
        mia.friends.call(pub("Ben"), Json.map("call", "c3", "do", "ring"), null);
        play.later(31 * SECOND);
        equal(null, ben.friends.ringing(), "and a page that opens later does not hear it");
    }

    /** Mia removes Ben on her other phone while his call rings on this one. */
    private static void ringOfRemoved() {
        Play play = new Play();
        play.lists.get("Mia").add(People.add("Mia", "mia1", "mia2"));
        Phone1 mia = play.phone("Mia", "mia1"), other = play.phone("Mia", "mia2"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        check(other.shown("Ben") != null, "both phones have him");
        ben.friends.call(pub("Mia"), Json.map("call", "c1", "do", "ring"), null);
        play.later(SECOND);
        check(mia.friends.ringing() != null && other.friends.ringing() != null, "it rings on both");
        other.friends.remove(pub("Ben"));
        play.later(SECOND);
        for (Phone1 phone : Arrays.asList(mia, other)) {
            equal(null, phone.friends.ringing(), "it rings no more on " + phone.name);
            Map<String, Object> last = phone.calls.get(phone.calls.size() - 1);
            equal("c1 end hung", last.get("call") + " " + last.get("do") + " " + last.get("why"), "and the page of " + phone.name + " hears the end");
        }
    }

    // ------------------------------------------------------------------ what counts

    /** Who may say which word, and what the words must hold. */
    private static void refused() {
        Play play = new Play();
        play.lists.get("Mia").add(People.add("Mia", "mia1", "mia2"));
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        Map<String, Object> eva = row("Eva", 1, "Eva", 1, false, null, null, Collections.singletonList(People.open("Eva", "eva1")));
        Object[][] no = {
            { "eva1", "a1", word("line", "text", "Hi") }, { "eva1", "a1", word("call", "call", "c") }, { "eva1", "a1", word("row", "row", eva) },
            { "ben1", "a2", word("row", "row", eva) }, { "ben1", "a2", Json.map("w", "copy", "friend", pub("Ben"), "text", "I owe him money") },
            { "ben1", "a3", word("open", "text", "x") }, { "ben1", "a3", Json.map("text", "x") }, { "ben1", "a3", word("list", "list", Collections.singletonList(People.open("Eva", "eva1"))) },
            { "ben1", "a4", word("line", "text", "") }, { "ben1", "a4", word("line", "text", 5) }, { "ben1", "a4", word("line", "text", String.join("", Collections.nCopies(4_001, "x"))) },
            { "ben1", "a 5", word("line", "text", "x") }, { "ben1", "../a", word("line", "text", "x") }, { "ben1", "", word("line", "text", "x") },
            { "ben1", "a6", Json.map("w", "call", "call", "c1", "do", "run") }, { "ben1", "a6", Json.map("w", "call", "call", "c1", "do", "offer") },
            { "ben1", "a6", Json.map("w", "call", "call", "c1", "do", "end", "why", "bored") },
            { "mia2", "a7", word("line", "text", "x") }, { "mia2", "a7", Json.map("w", "call", "call", "c1", "do", "ring") }, { "mia2", "a7", Json.map("w", "copy", "friend", pub("Eva"), "text", "x") },
        };
        for (Object[] one : no) {
            @SuppressWarnings("unchecked") Map<String, Object> body = (Map<String, Object>) one[2];
            equal(FriendPost.Read.REFUSED, mia.hears((String) one[0], (String) one[1], body), one[0] + " says " + Json.write(body).substring(0, Math.min(80, Json.write(body).length())));
        }
        equal(FriendPost.Read.REFUSED, mia.friends.reads(pub("ben1"), Json.map("kind", "agent", "id", "a", "at", 1.0, "body", word("line", "text", "x"))), "another kind of message");
        equal(list(), mia.chat("Ben"), "nothing of it stands anywhere");
        equal(null, mia.shown("Eva"), "and nobody came in");
        equal(0, mia.calls.size(), "and nothing rang");
        equal(null, mia.friends.add(pub("Mia"), pub("mia2"), "Me", play.lists.get("Mia"), null, null), "nobody adds themselves");
        equal(null, mia.friends.add(pub("Eva"), pub("eva2"), "Eva", Collections.singletonList(People.open("Eva", "eva1")), null, null), "nor a device that is not in the list");
        ben.hears("mia1", "t1", word("line", "text", "x"));
        ben.friends.reads(pub("mia1"), said("t2", play.time.at + 86_400_000L, word("line", "text", "y")));
        equal(list("< x", "< y"), ben.chat("Mia"), "a clock that runs ahead makes no line of tomorrow");
        check(((Number) ((Map<?, ?>) ben.shown("Mia").get("last")).get("at")).longValue() <= play.time.at, "it has the time it came");
    }

    /** The ids a PC gives: only a line's own is kept to letters, the others may be any text of up to 200. */
    private static void idsOfThePc() {
        Play play = new Play();
        play.lists.get("Mia").add(People.add("Mia", "mia1", "mia2"));
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        String hash = Crypto.hex(Crypto.sha256(Crypto.utf8("x")));
        play.lists.get("Ben").add(People.add("Ben", "ben1", "ben2"));
        equal(FriendPost.Read.KEPT, mia.hears("ben1", "list:" + hash, word("list", "list", play.lists.get("Ben"))), "a list of a PC");
        equal(2, ((List<?>) mia.row("Ben").get("list")).size(), "and it counts");
        equal(FriendPost.Read.KEPT, mia.hears("mia2", "row:" + pub("Eva") + ":" + hash, word("row", "row", row("Eva", 1, "Eva", 1, false, null, null, Collections.singletonList(People.open("Eva", "eva1"))))), "a row of a PC");
        check(mia.shown("Eva") != null, "and Eva is there");
        equal(FriendPost.Read.KEPT, mia.hears("ben1", "call:c1:offer:" + hash, Json.map("w", "call", "call", "c1", "do", "offer", "sdp", "v=0")), "a call of a PC");
        equal("offer", mia.calls.get(0).get("do"), "and the page hears it");
        equal(FriendPost.Read.REFUSED, mia.hears("ben1", String.join("", Collections.nCopies(201, "x")), Json.map("w", "call", "call", "c1", "do", "ring")), "no id without an end");
        for (String bad : list("line:" + hash, "a:b")) equal(FriendPost.Read.REFUSED, mia.hears("ben1", bad, word("line", "text", "x")), "a line's id stays strict");
    }

    // ------------------------------------------------------------------ the files

    private static void files() {
        Play play = new Play();
        Phone1 mia = play.phone("Mia", "mia1"), ben = play.phone("Ben", "ben1");
        play.meet(mia, ben);
        ben.writes("Mia", "one");
        ben.writes("Mia", "two");
        play.later(SECOND);
        String file = FriendBook.fileOf(pub("Ben"));
        check(mia.disk.files.containsKey(file) && file.matches("[0-9a-f]{32}\\.jsonl"), "a file for each friend");
        byte[] whole = mia.disk.files.get(file);
        mia.disk.files.put(file, Arrays.copyOf(whole, whole.length - 9)); // the battery was empty
        mia = mia.again();
        equal(list("< one"), mia.chat("Ben"), "the half line is none");
        ben.writes("Mia", "three");
        play.later(SECOND);
        equal(list("< one", "< three"), mia.chat("Ben"), "and does not spoil the next");
        equal(mia.chat("Ben"), mia.again().chat("Ben"), "also in the file");

        mia = mia.again();
        mia.disk.full = true;
        ben.writes("Mia", "four");
        play.later(SECOND);
        check(!mia.chat("Ben").contains("< four"), "no room for it");
        equal("> four", ben.chat("Mia").get(3), "so Ben does not see it as arrived");
        mia.disk.full = false;
        play.later(MINUTE);
        equal(list("< one", "< three", "< four"), mia.chat("Ben"), "it comes again");
        equal(">+ four", ben.chat("Mia").get(3), "and Ben sees it");

        // Another My ID on this phone: none of Mia's friends is one of its.
        Phone1 eva = new Phone1(play, "Ben", "ben1", mia.disk);
        equal(0, eva.friends.all().size(), "nobody of Mia's");
        boolean aside = false;
        for (String name : mia.disk.files.keySet()) aside |= name.matches("friends\\.[0-9a-f]+\\.json");
        check(aside, "hers stand aside, nothing is thrown away: " + mia.disk.files.keySet());
    }


    public static void main(String[] args) {
        Map<String, Runnable> own = new LinkedHashMap<>();
        own.put("both write", FriendsTest::write);
        own.put("a phone that is off, an app that is closed, a confirmation that is lost", FriendsTest::later);
        own.put("the note that came back got lost", FriendsTest::lostNote);
        own.put("my second phone", FriendsTest::ownSecond);
        own.put("Ben's second phone, heard from his first", () -> benSecond(false));
        own.put("Ben's second phone, heard from my other one", () -> benSecond(true));
        own.put("two phones add the same friend at once", FriendsTest::sameTime);
        own.put("two rows become one", FriendsTest::joined);
        own.put("removed and added again", FriendsTest::removed);
        own.put("calls", FriendsTest::calls);
        own.put("removed on the other phone while it rings", FriendsTest::ringOfRemoved);
        own.put("who may say what", FriendsTest::refused);
        own.put("the ids a PC gives", FriendsTest::idsOfThePc);
        own.put("the files", FriendsTest::files);
        List<Map<String, Object>> cases = new ArrayList<>();
        for (String name : own.keySet()) cases.add(Json.map("name", name));
        PersonLineTest.all("friends", cases, one -> own.get(String.valueOf(one.get("name"))).run());
        PersonLineTest.ended("friends");
    }
}
