package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.pub;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/**
 * This phone in its person's My ID, from the first key to the last, with real signatures, as the desktop's test/unit/person/store.test.ts.
 * The names in quotes are those of the design (my-id/design.md 1.10).
 */
public final class PersonSpeakerTest {
    private static final List<String> NONE = Collections.emptyList();

    public static void main(String[] args) {
        aFirstDevice();
        aSecondDevice();
        changeMyId();
        outAndBack();
        joinsAgain();
        whatOthersTell();
        allThrownOut();
        aNoticeThatDoesNotHold();
        twoThatRemoveEachOther();
        dates();
        aClockAYearWrong();
        aYesIsOnTheDiskFirst();
        aKeyGivesItsWordOnce();
        letInOnlyWithItsOwnWord();
        aRemovalGoesOnlyAsFarAsAsked();
        tooMany();
        aFinishedList();
        noWordForAJoinThatWillFail();
        signsForAConnection();
        oneSpeaks();
        aSealedKeyIsReplacedOnlyByThePerson();
        aKeyStoreThatOpensInTheMiddle();
        aJoinUnderWayWaitsForItsKey();
        aRecordThatWasExchanged();
        aNumberSomebodyElseHas();
        System.out.println("PersonSpeakerTest: " + People.assertions + " assertions");
    }

    private static Phone fresh() { Phone phone = new Phone(); phone.speak(); return phone; }

    private static List<String> there(Phone phone) { return new ArrayList<>(new TreeSet<>(phone.store.look().list.standing().in)); }
    private static List<String> keys(Phone... phones) {
        TreeSet<String> keys = new TreeSet<>();
        for (Phone phone : phones) keys.add(phone.me());
        return new ArrayList<>(keys);
    }

    private static List<String> ids(Phone phone) {
        List<String> ids = new ArrayList<>();
        for (Entry entry : phone.store.look().list.entries) ids.add(entry.id());
        return ids;
    }

    private static List<Object> list(Phone phone) { return Phone.values(phone.store.look().list.entries); }

    /** Both tell each other what they have. */
    private static void meet(Phone a, Phone b) { a.tells(b); b.tells(a); a.tells(b); }

    private static Object removes(Phone by, String target, List<String> asked, List<String> mine) {
        Speaker.Removed removed = by.speaker.remove(target, mine, asked);
        return removed.entry == null ? removed.why : removed.entry;
    }
    private static Object removes(Phone by, String target) { return removes(by, target, NONE, NONE); }
    private static void out(Phone by, Phone target) { check(removes(by, target.me()) instanceof Entry, "a device is removed"); }

    // ------------------------------------------------------------------ in and out

    private static void aFirstDevice() {
        Phone a = Phone.begun();
        equal(keys(a), there(a), "the first device");
        PersonProof proof = PersonProof.ok(Json.parse(Json.write(a.speaker.proof().map())), a.me(), Signatures::fits);
        check(proof != null && proof.root.equals(a.root()), "what it shows holds");
        check(Phone.refusal(() -> a.speaker.begin(false)).contains("leave it first"), "a second press begins no second one");
    }

    private static void aSecondDevice() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = Phone.begun();
        a.lets(b);
        equal(ids(a), ids(b), "both hold the same list");
        check(a.speaker.trusts(b.me()) && b.speaker.trusts(a.me()), "and trust each other");
        check(!a.speaker.trusts(a.me()) && !a.speaker.trusts(c.me()) && !c.speaker.trusts(a.me()), "and nobody else");
        PersonProof proof = PersonProof.ok(Json.parse(Json.write(b.speaker.proof().map())), b.me(), Signatures::fits);
        check(proof != null && proof.links.size() == 2, "b shows the way it came in");
        List<String> before = ids(b);
        byte[] file = b.record();
        check(b.speaker.take(c.me(), list(c)) == null, "nothing from a stranger's list");
        check(b.speaker.take(c.me(), list(a)) == null, "not even what is right");
        check(!b.speaker.hear(c.me(), notice(c, a)).holds, "nor from his notice");
        check(b.speaker.give(c.me()) == null && b.speaker.give("x") == null, "and he gets nothing");
        equal(before, ids(b), "b's list");
        check(Arrays.equals(file, b.record()), "and nothing was written");
    }

    /** A notice as `from` would make it up about itself. */
    private static Map<String, Object> notice(Phone from, Phone about) {
        return Json.map("chain", list(from), "removal", Json.map("t", "remove", "root", about.root(), "by", from.me(), "out", Arrays.asList(about.me()), "stay", new ArrayList<>(),
                "sig", from.speaker.sign(Crypto.utf8("x"), Speaker.As.NOW)));
    }

    private static void changeMyId() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = Phone.begun();
        a.lets(b);
        String old = b.me();
        b.speaker.newKey(); // the digits are proven with it while b is still in
        equal(Look.Is.IN, b.is(), "with a new key ready");
        check(Phone.refusal(() -> b.speaker.joinBy(c.root(), c.me(), People.joinOf("x"))).contains("leave it first"), "it leaves first");
        check(Phone.refusal(() -> b.speaker.begin(false)).contains("leave it first"), "also before a new one");
        Entry word = b.speaker.leave();
        equal(Look.Is.LEFT, b.is(), "after it left");
        check(Phone.refusal(() -> b.speaker.leave()).contains("in no My ID"), "nobody leaves twice");
        check(!b.speaker.trusts(a.me()) && b.speaker.proof() == null, "who left trusts nobody by the old list");
        meet(a, b);
        equal(keys(a), there(a), "a heard of it");
        c.lets(b);
        check(!old.equals(b.me()), "a new key for a new My ID");
        equal(c.root(), b.root(), "it is in c's");
        check(c.speaker.trusts(b.me()) && !a.speaker.trusts(b.me()) && !a.speaker.trusts(old), "c trusts it and a does not");
        check(Keys.signedBy(Signatures::fits, old, Entry.leaveText(word.root, old), word.sig), "the leave is signed with the old key");
    }

    private static void outAndBack() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = fresh();
        a.lets(b);
        a.lets(c);
        meet(a, b);
        String old = b.me();
        out(a, b);
        check(b.speaker.trusts(a.me()), "b was off and does not know yet");
        Taking.Given given = a.speaker.give(old);
        check(given.list == null && given.notice != null, "a removed device gets the notice and no list");
        check(!Json.write(Phone.notice(given.notice)).contains(c.me()), "nor whom else there is");
        List<String> before = ids(a);
        check(a.speaker.take(old, list(b)) == null, "nothing is taken from it");
        Speaker.Heard back = a.speaker.hear(old, notice(b, a));
        check(!back.holds && back.news == 0, "nor does a notice of it count");
        equal(before, ids(a), "a's list");
        meet(b, a);
        equal(Look.Is.OUT, b.is(), "b heard it");
        check(!b.speaker.trusts(a.me()) && b.speaker.give(a.me()) == null && b.speaker.proof() == null, "and says nothing any more");
        check(b.speaker.take(c.me(), list(c)) == null, "and takes nothing");
        Speaker.LetIn again = a.speaker.letIn(old, People.joinOf("x"), new String(new char[86]).replace('\0', 's'));
        check(again.entry == null && again.why == Taking.NoRoom.KNOWN, "its old key never comes back");
        a.lets(b);
        check(!old.equals(b.me()), "it comes back with a new one");
        equal(Look.Is.IN, b.is(), "b is back");
        equal(keys(a, b, c), there(a), "all three");
        equal(there(a), there(b), "for both");
    }

    private static void joinsAgain() {
        Phone a = Phone.begun();
        Phone[] more = { fresh(), fresh(), fresh() };
        Phone b = more[0];
        Phone c = more[1];
        Phone d = more[2];
        for (Phone one : more) a.lets(one);
        for (Phone one : more) meet(a, one);
        // d removes b while a and c are off, then goes itself: it knows that b is out, a and c do not.
        out(d, b);
        List<Object> told = list(d);
        d.speaker.leave();
        List<String> before = ids(b);
        String me = d.me();
        equal(Speaker.Joined.REMOVED, b.lets(d, NONE), "its own list says that b is out");
        equal(before, ids(b), "so b never let in a key for it");
        check(d.me().equals(me) && d.is() == Look.Is.LEFT, "and nothing changed");
        Phone e = fresh();
        equal(Speaker.Joined.REMOVED, b.lets(e, Arrays.asList((Object) told)), "another device says so");
        equal(Look.Is.NONE, e.is(), "e is in nothing");
        equal(Speaker.Joined.IN, c.lets(d, NONE), "c is a way in");
        check(!d.store.look().list.standing().in.contains(b.me()), "the removal d holds counts on");
    }

    private static void whatOthersTell() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = fresh();
        Phone quiet = fresh();
        a.lets(b);
        a.lets(c);
        meet(a, b);
        out(c, b);
        equal(Speaker.Joined.IN, a.lets(quiet, Arrays.asList(list(c), "no list", Arrays.asList(Json.map("t", "remove")), null)), "it names neither of the two");
        check(quiet.speaker.trusts(b.me()), "what was only told is not kept");
        meet(a, c);
        meet(quiet, a);
        check(!quiet.speaker.trusts(b.me()), "it comes from a device that is in");
    }

    private static void allThrownOut() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone thief = fresh();
        a.lets(b);
        a.lets(thief);
        meet(a, b);
        String first = a.root();
        check(removes(thief, a.me(), Arrays.asList(b.me()), NONE) instanceof Entry, "the thief removes all");
        for (Phone one : new Phone[] { a, b }) {
            meet(thief, one);
            equal(Look.Is.OUT, one.is(), "thrown out");
            check(!one.speaker.trusts(thief.me()), "and trusts nobody");
        }
        a.speaker.begin(false);
        a.lets(b);
        check(!first.equals(a.root()), "a new My ID");
        check(a.speaker.trusts(b.me()) && b.speaker.trusts(a.me()), "both are in it");
        check(!a.speaker.trusts(thief.me()) && a.speaker.give(thief.me()) == null && a.speaker.take(thief.me(), list(thief)) == null, "the thief stays outside");
    }

    private static void aNoticeThatDoesNotHold() {
        Phone office = Phone.begun();
        Phone phone = fresh();
        Phone laptop = fresh();
        Phone later = fresh();
        office.lets(phone);
        office.lets(laptop);
        meet(office, phone);
        phone.lets(later);
        out(later, laptop);
        Map<String, Object> notice = Phone.notice(later.speaker.give(laptop.me()).notice);
        Map<String, Object> wrong = new HashMap<>(notice);
        @SuppressWarnings("unchecked") Map<String, Object> removal = new HashMap<>((Map<String, Object>) notice.get("removal"));
        removal.put("sig", Crypto.b64url(Crypto.random(64)));
        wrong.put("removal", removal);
        check(!laptop.speaker.trusts(later.me()), "it never heard of that one");
        heard(laptop.speaker.hear(phone.me(), wrong), false, 1, 1, "what is right in it stays");
        check(laptop.speaker.trusts(later.me()), "the way to the signer");
        heard(laptop.speaker.hear(phone.me(), wrong), false, 0, 1, "and is not checked again");
        equal(Look.Is.IN, laptop.is(), "a notice that does not hold");
        heard(laptop.speaker.hear(later.me(), notice), true, 1, 0, "the right one");
        equal(Look.Is.OUT, laptop.is(), "it holds");
    }

    private static void heard(Speaker.Heard got, boolean holds, int news, long useless, String what) {
        equal(holds + " " + news + " " + useless, got.holds + " " + got.news + " " + got.useless, what);
    }

    private static void twoThatRemoveEachOther() {
        Phone a = Phone.begun();
        Phone b = fresh();
        a.lets(b);
        out(a, b);
        out(b, a);
        meet(a, b);
        for (Phone[] two : new Phone[][] { { a, b }, { b, a } }) {
            equal(keys(two[0]), there(two[0]), "each is alone");
            check(!two[0].speaker.trusts(two[1].me()), "and does not trust the other");
        }
    }

    // ------------------------------------------------------------------ days, clocks, stops

    private static String day(Phone one, String by, String key) {
        Look look = one.store.look();
        for (Entry entry : look.list.entries) if (entry.kind == Entry.Kind.ADD && entry.by.equals(by) && entry.key.equals(key)) {
            Snapshot.Seen seen = look.days.get(entry.id());
            return (seen.seen - BEGIN) / Phone.DAY + (seen.before ? " before" : "");
        }
        return "no such entry";
    }
    private static final long BEGIN = new Phone().clock;

    private static void dates() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = fresh();
        a.clock = BEGIN + 2 * Phone.DAY;
        a.lets(b);
        b.clock = BEGIN + 10 * Phone.DAY;
        b.lets(c);
        equal("2", day(a, a.me(), b.me()), "a's day for b");
        equal("0", day(b, a.me(), b.me()), "b's own entry is no older than itself");
        equal("0 before", day(c, a.me(), b.me()), "c came later and knows no day for it");
        equal("0", day(c, b.me(), c.me()), "c's own");
        a.clock = BEGIN + 33 * Phone.DAY;
        List<Object> dated = new ArrayList<>();
        for (Entry entry : b.store.look().list.entries) { Map<String, Object> one = new HashMap<>(entry.map()); one.put("seen", 1); one.put("day", "2020-01-01"); dated.add(one); }
        equal(0, a.speaker.take(b.me(), dated).news, "an entry with a date in it is none");
        equal(1, a.speaker.take(b.me(), list(b)).news, "without one it is");
        equal("33", day(a, b.me(), c.me()), "the day a saw it");
        a.clock = BEGIN + 50 * Phone.DAY;
        meet(a, b);
        a.start();
        equal("33", day(a, b.me(), c.me()), "and it stays that day");
    }

    /** The clock never decides who is in. */
    private static void aClockAYearWrong() {
        for (long off : new long[] { -365 * Phone.DAY, 365 * Phone.DAY, -BEGIN }) {
            Phone a = Phone.begun();
            Phone b = fresh();
            Phone c = fresh();
            a.lets(b);
            b.clock += off;
            b.start();
            b.speak();
            equal(Look.Is.IN, b.is(), "still in");
            a.lets(c);
            meet(a, b);
            check(b.speaker.trusts(c.me()) && b.speaker.trusts(a.me()), "it hears of the new one");
            out(b, c);
            meet(a, b);
            check(!a.speaker.trusts(c.me()) && a.speaker.trusts(b.me()), "and its removal counts");
        }
    }

    private static void aYesIsOnTheDiskFirst() {
        Phone a = Phone.begun();
        Phone b = fresh();
        String key = b.speaker.newKey();
        String join = People.joinOf("yes");
        Speaker.JoinWord word = b.speaker.joinBy(a.root(), a.me(), join);
        check(a.speaker.letIn(key, join, word.sig).entry != null, "let in");
        a.start();
        b.start();
        a.speak();
        b.speak(); // the answer never reached b
        check(a.store.look().list.standing().in.contains(key), "a remembers its yes");
        Look look = b.store.look();
        check(key.equals(look.joins) && a.root().equals(look.joinsRoot) && a.me().equals(look.joinsBy), "b remembers whom to ask");
        Taking.Given again = a.speaker.give(key);
        equal(Speaker.Joined.IN, b.speaker.joined(Phone.values(again.list), NONE), "and the join goes on");
        equal(key, b.me(), "with the same key");
        check(b.store.look().joins == null, "nothing is on its way any more");
    }

    private static void aKeyGivesItsWordOnce() {
        Phone a = Phone.begun();
        Phone b = fresh();
        String root = a.root();
        String by = a.me();
        String join = People.joinOf("j");
        String none = "no key to join with";
        check(Phone.refusal(() -> b.speaker.joinBy(root, by, join)).contains(none), "no key yet");
        check(Phone.refusal(() -> b.speaker.joined(new ArrayList<>(), NONE)).contains(none), "nor a list for it");
        String own = b.speaker.newKey();
        check(Phone.refusal(() -> b.speaker.joined(list(a), NONE)).contains(none), "nor for a key that gave no word");
        check(Phone.refusal(() -> b.speaker.joinBy(root, own, join)).contains(none) && Phone.refusal(() -> b.speaker.joinBy(own, by, join)).contains(none), "nobody lets himself in");
        String word = b.speaker.joinBy(root, by, join).sig;
        equal(word, b.speaker.joinBy(root, by, join).sig, "the same question gets the same answer");
        check(Phone.refusal(() -> b.speaker.joinBy(root, by, People.joinOf("k"))).contains("already on its way"), "another join");
        check(Phone.refusal(() -> b.speaker.joinBy(root, pub("other"), join)).contains("already on its way"), "another device");
        for (String[] bad : new String[][] { { root, root, join }, { "x", by, join }, { root, "x", join }, { root, by, "short" } }) check(Phone.refusal(() -> b.speaker.joinBy(bad[0], bad[1], bad[2])).contains("unreadable"), "what is none");
        check(!own.equals(b.speaker.newKey()), "each try has its own key");
    }

    private static void letInOnlyWithItsOwnWord() {
        Phone a = Phone.begun();
        Phone b = fresh();
        String key = b.speaker.newKey();
        String join = People.joinOf("own");
        String sig = b.speaker.joinBy(a.root(), a.me(), join).sig;
        byte[] before = a.record();
        String noSig = new String(new char[86]).replace('\0', 'A');
        for (String[] bad : new String[][] { { key, People.joinOf("other"), sig }, { key, join, noSig }, { "x", join, sig }, { key, "x", sig }, { key, join, null }, { pub("other"), join, sig } }) {
            Speaker.LetIn got = a.speaker.letIn(bad[0], bad[1], bad[2]);
            check(got.entry == null && got.why == null, "a word that does not hold");
        }
        check(Arrays.equals(before, a.record()), "nobody is in for it");
        equal(Speaker.Joined.REFUSED, b.speaker.joined(list(a), NONE), "the list does not have b");
        equal(Look.Is.NONE, b.is(), "so b is in nothing");
        check(a.speaker.letIn(key, join, sig).entry != null, "its own word lets it in");
        equal(Taking.NoRoom.KNOWN, a.speaker.letIn(key, join, sig).why, "once");
        for (Object bad : new Object[] { null, "x", new ArrayList<>(), Arrays.asList(1, null), list(Phone.begun()) }) equal(Speaker.Joined.REFUSED, b.speaker.joined(bad, NONE), "a list that is none");
        equal(Speaker.Joined.IN, b.speaker.joined(list(a), NONE), "the right one");
    }

    private static void aRemovalGoesOnlyAsFarAsAsked() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = fresh();
        a.lets(b);
        b.lets(c);
        meet(a, b);
        equal(Speaker.NotRemoved.CHANGED, removes(a, b.me()), "c came in through b since the question");
        equal(3, there(a).size(), "nobody is out");
        check(removes(a, b.me(), Arrays.asList(c.me()), Arrays.asList(c.me())) instanceof Entry, "asked, and c stays");
        equal(keys(a, c), there(a), "only b is out");
        equal(Speaker.NotRemoved.CHANGED, removes(a, b.me()), "once more would take c after all");
        equal(2, there(a).size(), "still two");
        equal(Speaker.NotRemoved.NOTHING, removes(a, a.me(), Arrays.asList(c.me()), NONE), "nobody removes himself");
        equal(Speaker.NotRemoved.NOTHING, removes(a, "x"), "nor what is no device");
    }

    // ------------------------------------------------------------------ limits

    private static Map<String, Object> add(String root, String by, String next) {
        String join = People.joinOf(by + next);
        return Json.map("t", "add", "root", root, "by", pub(by), "key", pub(next), "join", join,
                "yes", People.sign(by, Entry.addText(root, pub(by), pub(next), join)), "sig", People.sign(next, Entry.joinText(root, pub(by), pub(next), join)));
    }

    private static Map<String, Object> remove(String root, String by, String gone) {
        List<String> out = Arrays.asList(pub(gone));
        return Json.map("t", "remove", "root", root, "by", pub(by), "out", out, "stay", new ArrayList<>(), "sig", People.sign(by, Entry.removeText(root, pub(by), out, new ArrayList<>())));
    }

    private static void tooMany() {
        Phone a = Phone.begun();
        String root = a.root();
        String join = People.joinOf("T");
        check(a.speaker.letIn(pub("T"), join, People.sign("T", Entry.joinText(root, a.me(), pub("T"), join))).entry != null, "T is in");
        List<Object> many = new ArrayList<>();
        List<String> own = new ArrayList<>();
        for (int i = 0; i < 10; i++) { many.add(add(root, "T", "made up " + i)); own.add(pub("made up " + i)); }
        for (int i = 0; i < DeviceList.MAX_REMOVALS_ALL - 1; i++) many.add(remove(root, "made up " + i / 40, "gone " + i % 40));
        equal(many.size(), a.speaker.take(pub("T"), many).news, "all of it counts");
        byte[] before = a.record();
        equal(Speaker.NotRemoved.FULL, removes(a, pub("T"), own, NONE), "no removal fits any more");
        check(Arrays.equals(before, a.record()), "nothing is signed");
        check(a.speaker.trusts(pub("T")), "it is not out, so nobody may be told that it is");
        a.speaker.leave(); // the way that is left: a new My ID, without that device
        a.speaker.begin(false);
        check(!a.speaker.trusts(pub("T")), "the new one is without it");
    }

    /** A list that reached its limit says nothing any more: nobody in it is trusted, told or looked for. */
    private static void aFinishedList() {
        Phone a = Phone.begun();
        Phone b = fresh();
        a.lets(b);
        String join = People.joinOf("T");
        check(a.speaker.letIn(pub("T"), join, People.sign("T", Entry.joinText(a.root(), a.me(), pub("T"), join))).entry != null, "T is in");
        check(a.speaker.trusts(b.me()) && a.speaker.give(b.me()) != null, "before that they trust each other");
        List<Object> many = new ArrayList<>();
        for (int i = 0; i < Entry.MAX_ADDS; i++) many.add(add(a.root(), "T", "made up " + i));
        a.speaker.take(pub("T"), many);
        equal(Look.Is.FINISHED, a.is(), "it is finished");
        check(!a.speaker.trusts(b.me()) && !a.speaker.trusts(pub("T")), "nobody is trusted by it");
        equal(null, a.speaker.give(b.me()), "nobody hears it");
        Whom whom = Whom.of(a.store.look(), new Notes(a.disk).read(), a.clock);
        check(whom.pins.isEmpty(), "and nobody is looked for");
    }

    private static void noWordForAJoinThatWillFail() {
        Phone a = Phone.begun();
        Phone b = fresh();
        Phone c = fresh();
        a.lets(b);
        a.lets(c);
        meet(a, b);
        out(b, c);
        b.speaker.leave();
        String key = b.speaker.newKey();
        String join = People.joinOf("w");
        equal(Taking.NoJoin.REMOVED, b.speaker.mayJoin(c.root(), c.me()), "it knows before it asks");
        Speaker.JoinWord word = b.speaker.joinBy(c.root(), c.me(), join);
        check(word.sig == null && word.why == Taking.NoJoin.REMOVED, "no word");
        Look look = b.store.look();
        check(key.equals(look.joins) && look.joinsBy == null, "the key is still free for another device");
        check(b.speaker.joinBy(a.root(), a.me(), join).sig != null, "and a is one");
        check(b.speaker.mayJoin(pub("never heard of"), pub("x")) == null, "nothing is known about a stranger");
    }

    private static void signsForAConnection() {
        Phone a = fresh();
        byte[] hello = Crypto.utf8("wf-relay-v1|hello|x");
        for (Speaker.As as : Speaker.As.values()) check(Phone.refusal(() -> a.speaker.sign(hello, as)).contains("no key to sign with"), "without a key");
        a.speaker.begin(false);
        String next = a.speaker.newKey();
        check(Keys.signedBy(Signatures::fits, a.me(), "wf-relay-v1|hello|x", a.speaker.sign(hello, Speaker.As.NOW)), "with the key it is in with");
        check(Keys.signedBy(Signatures::fits, next, "wf-relay-v1|hello|x", a.speaker.sign(hello, Speaker.As.NEXT)), "with the next one");
        for (Speaker.As as : Speaker.As.values()) for (String text : new String[] { Entry.leaveText(a.root(), a.me()), Entry.removeText(a.root(), a.me(), Arrays.asList(pub("B")), NONE), Entry.addText(a.root(), a.me(), pub("B"), People.joinOf("B")), "wf-person-" }) {
            check(Phone.refusal(() -> a.speaker.sign(Crypto.utf8(text), as)).contains("not for a connection"), "never an entry of a list");
        }
    }

    // ------------------------------------------------------------------ who speaks

    private static void oneSpeaks() {
        Phone a = Phone.begun();
        Speaker first = a.speaker;
        equal(PersonStore.Silent.BUSY, a.store.speak(false).why, "one speaks");
        equal(PersonStore.Silent.BUSY, a.store.speak(true).why, "whatever the person says");
        equal(Look.Is.IN, a.is(), "the other looks");
        first.release();
        Speaker second = a.speak();
        for (Runnable step : new Runnable[] { () -> first.leave(), () -> first.give("x"), () -> first.trusts("x"), () -> first.proof(), () -> first.sign(new byte[1], Speaker.As.NOW), () -> first.startOver(), () -> first.begin(false), () -> first.newKey(),
                () -> first.take("x", null), () -> first.hear("x", null), () -> first.joined(null, NONE), () -> first.mayJoin("x", "x") }) check(Phone.refusal(step).contains("speaks for this device now"), "who released says nothing");
        first.release();
        equal(PersonStore.Silent.BUSY, a.store.speak(false).why, "a second release frees nothing");
        check(second.leave() != null, "the second one speaks");
    }

    private static void aSealedKeyIsReplacedOnlyByThePerson() {
        Phone a = Phone.begun();
        String root = a.root();
        byte[] before = a.record();
        a.start();
        a.seal.busy = true;
        equal(PersonStore.Silent.SEALED, a.store.speak(false).why, "shut");
        a.speaker = a.store.speak(true).speaker;
        check(Phone.refusal(() -> a.speaker.begin(false)).startsWith("unavailable"), "it begins with no key that would not open");
        check(Arrays.equals(before, a.record()), "and nothing changed");
        a.seal.busy = false;
        a.start();
        a.speak();
        equal(root, a.root(), "the key store is open again: the same My ID");
        a.start();
        a.seal.id = "another";
        a.speaker = a.store.speak(true).speaker;
        a.speaker.begin(false);
        check(!root.equals(a.root()), "with the person's word a new one begins");
    }

    private static void aKeyStoreThatOpensInTheMiddle() {
        Phone a = Phone.begun();
        Phone b = Phone.begun();
        a.start();
        a.seal.busy = true;
        a.speaker = a.store.speak(true).speaker;
        a.seal.busy = false;
        String key = a.speaker.newKey();
        String join = People.joinOf("middle");
        check(b.speaker.letIn(key, join, a.speaker.joinBy(b.root(), b.me(), join).sig).entry != null, "b lets it in");
        a.start();
        a.speak();
        List<Object> without = new ArrayList<>(list(b).subList(0, 1));
        equal(false, a.speaker.leavesFor(without, NONE), "for a list without this device it leaves nothing");
        equal(Speaker.Joined.REFUSED, a.speaker.joined(without, NONE), "such a list is refused, and the old My ID is not named");
        equal(true, a.speaker.leavesFor(list(b), NONE), "for a list with both in it the old one is to be left");
        check(Phone.refusal(() -> a.speaker.joined(list(b), NONE)).contains("leave it first"), "the old My ID is left first");
        a.speaker.leave();
        equal(Speaker.Joined.IN, a.speaker.joined(list(b), NONE), "then it is in");
        equal(key, a.me(), "with the key b knows");
    }

    /** Another device may have let that key in already: a new one would leave it in the list for good. */
    private static void aJoinUnderWayWaitsForItsKey() {
        Phone a = fresh();
        Phone b = Phone.begun();
        String key = a.speaker.newKey();
        String join = People.joinOf("under way");
        check(b.speaker.letIn(key, join, a.speaker.joinBy(b.root(), b.me(), join).sig).entry != null, "b lets it in");
        byte[] before = a.record();
        a.start();
        a.seal.busy = true;
        PersonStore.Speaking speaking = a.store.speak(true, true);
        check(speaking.speaker == null && speaking.why == PersonStore.Silent.SEALED, "a key that does not open right now is waited for");
        check(Arrays.equals(before, a.record()), "and nothing is written");
        a.seal.busy = false;
        a.speaker = a.store.speak(true, true).speaker;
        equal(Speaker.Joined.IN, a.speaker.joined(list(b), NONE), "then the join goes on");
        equal(key, a.me(), "with the key b knows");
        for (boolean gone : new boolean[] { false, true }) {
            Phone c = fresh();
            c.speaker.newKey();
            c.start();
            if (gone) c.seal.forget(); else c.seal.busy = true;
            if (gone) {
                equal(PersonStore.Silent.SEALED, c.store.speak(true, true).why, "one that is not there is looked for again");
                c.clock += PersonStore.SECOND_LOOK_MS;
            }
            check(c.store.speak(true, gone).speaker != null, gone ? "one that is gone for good is not waited for" : "nor is it when a new join begins");
        }
    }

    private static void aRecordThatWasExchanged() {
        Phone a = Phone.begun();
        Phone b = Phone.begun();
        a.disk.files.put(PersonRecord.FILE, b.record());
        check(Phone.refusal(() -> a.speaker.leave()).contains("speak for") && Phone.refusal(() -> a.speaker.proof()).contains("speak for"), "somebody else's list is not spoken for");
        Phone c = fresh();
        Phone d = fresh();
        c.speaker.newKey();
        d.speaker.newKey();
        c.disk.files.put(PersonRecord.FILE, d.record());
        check(Phone.refusal(() -> c.speaker.joinBy(b.root(), b.me(), People.joinOf("c"))).contains("no key to join with"), "nor is somebody else's next key");
    }

    /** The number of a My ID just begun belongs to somebody else: only while nobody else was ever in it is a new one begun in its place. */
    private static void aNumberSomebodyElseHas() {
        Phone a = Phone.begun();
        String root = a.root();
        a.speaker.begin(true);
        check(!root.equals(a.root()) && a.is() == Look.Is.IN, "alone: another one");
        Phone b = fresh();
        a.lets(b);
        String with = a.root();
        check(Phone.refusal(() -> a.speaker.begin(true)).contains("leave it first"), "with a second device never");
        out(a, b);
        check(Phone.refusal(() -> a.speaker.begin(true)).contains("leave it first"), "nor after it was removed");
        equal(with, a.root(), "the same My ID");
    }
}
