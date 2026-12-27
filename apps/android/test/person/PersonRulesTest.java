package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.listOf;
import static com.teydralab.autark.android.person.People.pub;
import static com.teydralab.autark.android.person.People.said;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * The rules of a person's device list ("My ID") that the shared vectors hold no case for, above all the limits, whose lists would be too
 * long for that file. The desktop has the same cases in test/unit/person (list, taking, proof); what reading a list costs is in PersonLooksTest.
 */
public final class PersonRulesTest {
    private static final Verify LIBRARY = Signatures::fits;
    private static final String NOBODY = "nothing changes";

    public static void main(String[] args) {
        spellings();
        ordinarySignatures();
        shapes();
        tooManyDevices();
        tooManyRemovals();
        finishedLists();
        cutOffLists();
        lastRemoval();
        storedLists();
        nothingNew();
        takesFrom();
        firstLists();
        joining();
        hearing();
        telling();
        lettingIn();
        removing();
        proofs();
        numbers();
        aLibraryThatThrows();
        System.out.println("PersonRulesTest: " + People.assertions + " assertions");
    }

    // ------------------------------------------------------------------ what is an entry

    private static void spellings() {
        for (int i = 0; i < 30; i++) {
            String key = pub("person " + i), sig = People.sign("person " + i, "a text");
            check(Keys.isKey(key) && Keys.isSig(sig), "a key and a signature");
            for (String no : new String[] { key + "A", key.substring(1), otherwise(key), key + "=" }) check(!Keys.isKey(no), "no key: " + no.length());
            for (String no : new String[] { sig + "A", sig + "AA", sig.substring(1), otherwise(sig), sig + "==" }) check(!Keys.isSig(no), "no signature: " + no.length());
        }
    }

    /** What counts beside the library's answer never refuses an ordinary key or signature; the odd ones are in the vectors. */
    private static void ordinarySignatures() {
        Verify all = (key, text, sig) -> true;
        for (int i = 0; i < 150; i++) {
            String key = pub("ordinary " + i), sig = People.sign("ordinary " + i, "text " + i);
            check(Keys.signedBy(LIBRARY, key, "text " + i, sig) && Keys.signedBy(LIBRARY, key, "text " + i, sig), "an ordinary one, and the same again");
            check(!Keys.signedBy(LIBRARY, key, "text " + (i + 1), sig), "another text");
        }
        String a = pub("A"), sig = People.sign("A", "a text"), noPoint = "Ag" + "A".repeat(41);
        BigInteger order = BigInteger.ONE.shiftLeft(252).add(new BigInteger("27742317777372353535851937790883648493"));
        check(Keys.signedBy(all, a, "a text", secondHalf(sig, order.subtract(BigInteger.ONE))), "the largest second half there is");
        for (int more = 0; more < 3; more++) check(!Keys.signedBy(all, a, "a text", secondHalf(sig, order.add(BigInteger.valueOf(more)))), "the group order is too much");
        check(!Keys.signedBy(all, a, "a text", secondHalf(sig, BigInteger.ONE.shiftLeft(256).subtract(BigInteger.ONE))), "the largest number of 32 bytes");
        // For what is no key or no signature no library is asked. The neutral point lies in the main group, so only this keeps it out.
        Verify never = (key, text, one) -> { throw new AssertionError("the library was asked"); };
        for (String no : new String[] { "AQ" + "A".repeat(41), otherwise(a), a + "A", "" }) check(!Keys.signedBy(never, no, "a text", sig), "no key");
        byte[] neutral = Crypto.fromB64url(sig);
        Arrays.fill(neutral, 0, 32, (byte) 0);
        neutral[0] = 1;
        for (String no : new String[] { Crypto.b64url(neutral), otherwise(sig), sig + "A", "" }) check(!Keys.signedBy(never, a, "a text", no), "no signature");
        for (int again = 0; again < 2; again++) check(Keys.isKey(noPoint) && !Keys.signedBy(all, noPoint, "a text", sig), "a key that is no point, asked again too");
        for (int i = 1; i <= 3_900; i++) Keys.ORDINARY.add(BigInteger.valueOf(-i)); // as if that many points had been seen: no point is below 0
        for (int i = 0; i < 200; i++) check(Keys.signedBy(all, pub("one of many " + i), "a text", sig) && Keys.ORDINARY.size() <= 4_000, "what it remembers does not pile up");
        check(Keys.signedBy(LIBRARY, a, "a text", sig), "a key it had forgotten");
        // { byte, value, 1 inside }: 32 bytes that only begin like the neutral point, as the PC's own arithmetic answers them.
        int[][] almost = { { 0, 0, 0 }, { 0, 1, 1 }, { 0, 2, 0 }, { 1, 1, 1 }, { 1, 2, 0 }, { 2, 1, 0 }, { 15, 1, 0 }, { 15, 2, 1 }, { 30, 1, 0 }, { 30, 3, 1 }, { 31, 1, 0 } };
        for (int[] one : almost) {
            byte[] point = new byte[32];
            point[0] = 1;
            point[one[0]] = (byte) one[1];
            equal(one[2] == 1, Signatures.inMainGroup(point), "byte " + one[0] + " is " + one[1] + ": in the main group");
        }
    }

    /** The signature with this number as its second half. */
    private static String secondHalf(String sig, BigInteger number) {
        byte[] raw = Crypto.fromB64url(sig);
        for (int i = 0; i < 32; i++) raw[32 + i] = number.shiftRight(8 * i).byteValue();
        return Crypto.b64url(raw);
    }

    /** Signed by everybody who has to, over the very text they hold, and still no entries. */
    private static void shapes() {
        String r = pub("R"), a = pub("A"), b = pub("B"), c = pub("C");
        List<String> none = Collections.emptyList(), many = many(202);
        for (Object good : new Object[] { opened("R", r, "A", a), added("B", b), removed(pubs("BC"), none), removed(pubs("B"), pubs("C")), removed(many.subList(0, 201), none) }) check(holds(good), "as they should be");
        Map<String, Object> open = People.open("R", "A"), add = People.add("R", "A", "B");
        Object[][] bad = {
                { "R in a second spelling", opened("R", otherwise(r), "A", a) }, { "the first device in a second spelling", opened("R", r, "A", otherwise(a)) }, { "R as its own first device", opened("R", r, "R", r) },
                { "the yes for the first device in a second spelling", with(open, "yes", otherwise((String) open.get("yes"))) }, { "without the word of the first device", with(open, "sig", People.sign("X", Entry.firstText(r, a))) },
                { "a new device in a second spelling", added("B", otherwise(b)) }, { "R comes in as a device", added("R", r) }, { "a device lets itself in", added("A", a) },
                { "the yes for a new device in a second spelling", with(add, "yes", otherwise((String) add.get("yes"))) },
                { "a key twice in out", removed(Arrays.asList(b, b), none) }, { "a key twice in stay", removed(Arrays.asList(b), Arrays.asList(c, c)) },
                { "a key in a second spelling in out", removed(Arrays.asList(otherwise(b)), none) }, { "a key in a second spelling in stay", removed(Arrays.asList(b), Arrays.asList(otherwise(c))) },
                { "a word that is no key in out", removed(Arrays.asList("A"), none) }, { "a word that is no key in stay", removed(Arrays.asList(b), Arrays.asList("A")) },
                { "stay not sorted", removed(pubs("X"), reversed(pubs("BC"))) }, { "the signer stays", removed(pubs("B"), pubs("A")) },
                { "more keys out than a list can name", removed(many, none) }, { "more keys in both than a list can name", removed(many.subList(0, 150), many.subList(150, 202)) },
        };
        for (Object[] one : bad) check(!holds(one[1]), one[0] + ": no entry");
        List<Object> endless = new java.util.AbstractList<Object>() {
            @Override public int size() { return 202; }
            @Override public Object get(int i) { throw new AssertionError("a list that is too long is refused before its keys are looked at"); }
        };
        check(!holds(with(removed(pubs("B"), none), "out", endless)) && !holds(with(removed(pubs("B"), none), "stay", endless)), "too long");
    }

    private static boolean holds(Object value) { return Entry.ok(value, LIBRARY) != null; }
    private static Map<String, Object> with(Map<String, Object> entry, String field, Object value) { Map<String, Object> other = new HashMap<>(entry); other.put(field, value); return other; }
    private static List<String> reversed(List<String> keys) { List<String> other = new ArrayList<>(keys); Collections.reverse(other); return other; }

    /** The same bytes with another last letter: its lowest bit is one of the unused ones. */
    private static String otherwise(String text) {
        String letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        return text.substring(0, text.length() - 1) + letters.charAt(letters.indexOf(text.charAt(text.length() - 1)) + 1);
    }

    private static List<String> many(int n) {
        List<String> keys = new ArrayList<>();
        for (int i = 0; i < n; i++) keys.add(pub("made up " + i));
        Collections.sort(keys);
        return keys;
    }

    /** The first device `key` of `root`, both as they are spelled here, signed by the two names. */
    private static Map<String, Object> opened(String r, String root, String first, String key) {
        return Json.map("t", "open", "root", root, "key", key, "yes", People.sign(r, Entry.openText(root, key)), "sig", People.sign(first, Entry.firstText(root, key)));
    }

    private static Map<String, Object> added(String next, String key) {
        String join = People.joinOf("A B"), r = pub("R"), a = pub("A");
        return Json.map("t", "add", "root", r, "by", a, "key", key, "join", join, "yes", People.sign("A", Entry.addText(r, a, key, join)), "sig", People.sign(next, Entry.joinText(r, a, key, join)));
    }

    private static Map<String, Object> removed(List<String> out, List<String> stay) {
        return Json.map("t", "remove", "root", pub("R"), "by", pub("A"), "out", out, "stay", stay, "sig", People.sign("A", Entry.removeText(pub("R"), pub("A"), out, stay)));
    }

    // ------------------------------------------------------------------ the limits

    private static void tooManyDevices() {
        DeviceList held = listOf(said("R:A A+B A+T"));
        equal(197, held.room(), "room beside two adds");
        DeviceList almost = more(held, flood("T", 197, ""));
        equal(null, almost.finish(), "199 adds do not finish a list");
        equal(null, almost.standing().finished, "199 adds do not finish a list");
        equal(0, almost.room(), "the one that would finish it is not counted");
        List<String> firsts = new ArrayList<>();
        for (String sort : new String[] { "x", "y" }) {
            DeviceList full = more(held, flood("T", 260, sort));
            equal(DeviceList.Finish.DEVICES, full.standing().finished, "200 adds finish a list");
            equal(201, full.entries.size(), "cut off exactly at the limit");
            equal(0, full.room(), "no room in a finished list");
            check(more(full, said("A-T")) == full, "a finished list takes nothing more");
            equal(names(full), names(DeviceList.begun(full.entries.get(0)).joined(full.entries)), "nothing in it hangs in the air");
            firsts.add(full.entries.get(200).id());
        }
        check(!firsts.get(0).equals(firsts.get(1)), "whichever 200 they are");
    }

    private static void tooManyRemovals() {
        DeviceList held = listOf(said("R:A A+B A+T"));
        DeviceList almost = more(held, gone("T", 49, ""));
        equal(null, almost.finish(), "49 removals by one device do not finish a list");
        equal(null, more(almost, gone("B", 49, "")).finish(), "counted for each signer");
        DeviceList last = more(almost, gone("T", 3, "more "));
        equal(DeviceList.Finish.REMOVALS, last.finish(), "50 removals by one device finish it");
        equal(53, last.entries.size(), "cut off exactly at the limit");
        check(more(almost, gone("T", 49, "")) == almost, "the same removal once more is not a new one");
        DeviceList many = crowd();
        equal(null, more(many, someGone(399)).finish(), "399 removals in all do not finish a list");
        DeviceList full = more(many, someGone(405));
        equal(DeviceList.Finish.REMOVALS, full.finish(), "400 in all finish it");
        equal(many.entries.size() + 400, full.entries.size(), "cut off exactly at the limit");
    }

    private static void finishedLists() {
        DeviceList held = listOf(said("R:A A+B A+T A+C A-C"));
        DeviceList full = Taking.take(held, pub("A"), pub("T"), flood("T", 200, ""), LIBRARY).list;
        equal(DeviceList.Finish.DEVICES, full.finish(), "a thief finishes it");
        check(Taking.take(full, pub("A"), pub("B"), said("B-T"), LIBRARY) == null, "a finished list takes nothing, not even from a good one");
        for (String two : new String[] { "AB", "AC" }) check(Taking.give(full, pub(two.substring(0, 1)), pub(two.substring(1))) == null, "it gives nothing");
        DeviceList left = more(more(held, said("B!")), flood("T", 197, ""));
        check(left.finish() != null && Taking.give(left, pub("B"), pub("A")) == null, "nor the word of one that left");
        equal(Taking.NoRoom.OUT, Taking.cannotLetIn(full, pub("A"), pub("N")), "it lets nobody in");
        check(Taking.removalOf(full, pub("A"), pub("T"), new ArrayList<>()) == null, "nobody signs a removal for it");
        check(!full.mayRemove(pub("A")), "nor may");
        check(Taking.firstList(maps(full), pub("R"), pub("B"), pub("A"), LIBRARY) == null, "nobody joins by it");
        equal(Taking.NoJoin.FINISHED, Taking.cannotJoin(full, pub("A")), "and knows that before");
        equal(Taking.NoJoin.FINISHED, Taking.cannotJoin(full, pub("C")), "which counts more than who is out");
        check(hear(full, "A", "B", said("R:A A+B"), said("B-A").get(0)) == null, "nobody is told by it that it is out");
        DeviceList given = listOf(said("R:A A+B A+C A+N"));
        for (String who : new String[] { "gone", "N" }) {
            List<Object> before = new ArrayList<>(gone("B", 50, "gone "));
            if (who.equals("N")) before.set(0, said("B-N").get(0));
            Taking.Joining got = Taking.joinList(given, pub("N"), pub("A"), more(listOf(said("R:A A+B")), before), Collections.emptyList(), LIBRARY);
            check(got.list == null, "a list finished by what the device held itself");
            equal(Taking.NoJoin.FINISHED, got.why, "a finished list is said before a removal");
        }
        Taking.Joining told = Taking.joinList(given, pub("N"), pub("A"), null, Collections.singletonList(gone("B", 50, "gone ")), LIBRARY);
        equal(Taking.NoJoin.REMOVED, told.why, "what others say finishes no list, but nobody joins by it");
        check(Taking.joinList(given, pub("N"), pub("A"), null, null, LIBRARY).list != null, "nobody was asked, so nothing speaks against it");
    }

    /** A list cut off at a limit still holds every signer. */
    private static void cutOffLists() {
        List<Object> row = new ArrayList<>();
        for (int i = 0; i < 230; i++) row.add(People.add("R", i == 0 ? "A" : "row " + (i - 1), "row " + i));
        Collections.shuffle(row, new Random(3));
        DeviceList list = more(listOf(said("R:A")), row);
        equal(DeviceList.Finish.DEVICES, list.finish(), "a long row");
        equal(201, list.standing().ever.size(), "every signer is there");
        equal(201, list.chainOf(pub("row 199")).size(), "down to the last one");
        check(list.chainOf(pub("row 200")) == null, "and nobody after it");
    }

    /** The removal that would finish a list is not signed: no other device would hear of it. */
    private static void lastRemoval() {
        DeviceList held = listOf(said("R:A A+B A+C"));
        check(!signs(more(held, gone("A", 48, "")), "A").full, "the 49th fits");
        DeviceList own = more(held, gone("A", 49, ""));
        equal(null, own.finish(), "49 of its own");
        Taking.Removal full = signs(own, "A");
        check(full.full && full.out.isEmpty() && full.stay.isEmpty(), "the 50th is not signed");
        check(!signs(own, "B").full, "another device can still do it");
        check(more(own, said("A-C")).finish() != null, "what would come of it");
        DeviceList many = more(held, flood("B", 10, ""));
        check(!signs(more(many, someGone(398)), "A").full, "the 399th fits");
        for (String by : new String[] { "A", "B" }) check(signs(more(many, someGone(399)), by).full, "the 400th in all is not signed, whoever asks");
    }

    private static Taking.Removal signs(DeviceList held, String by) { return Taking.removalOf(held, pub(by), pub("C"), new ArrayList<>()); }

    // ------------------------------------------------------------------ making a list

    private static void storedLists() {
        DeviceList list = listOf(said("R:A A+B B+C A-B/C C!"));
        List<Entry> stored = People.checked(maps(list));
        equal(maps(list), maps(DeviceList.restored(stored)), "a list read back is that list");
        check(DeviceList.restored(Collections.emptyList()) == null, "nothing");
        check(DeviceList.restored(stored.subList(1, 5)) == null && DeviceList.restored(stored.subList(1, 3)) == null, "without its beginning");
        check(DeviceList.restored(Arrays.asList(stored.get(1), stored.get(0), stored.get(2))) == null, "not begun with it");
        check(DeviceList.restored(Arrays.asList(stored.get(0), stored.get(2), stored.get(3))) == null, "without the entry that let a signer in");
        for (Object wrong : new Object[] { said("A+B").get(0), People.open("R", "X"), People.add("R2", "A", "Y"), People.add("R", "B", "A"), People.leave("R", "X") }) {
            List<Entry> one = new ArrayList<>(stored);
            one.addAll(People.checked(Collections.singletonList(wrong)));
            check(DeviceList.restored(one) == null, "twice, a second beginning, another My ID, the first device once more, a stranger");
        }
        equal(DeviceList.Finish.REMOVALS, DeviceList.restored(People.checked(maps(more(list, gone("A", 49, ""))))).finish(), "a finished list stays finished");
        try { DeviceList.begun(People.checked(said("A+B")).get(0)); check(false, "a list begun without a first device"); } catch (IllegalArgumentException right) { check(true, ""); }
    }

    private static void nothingNew() {
        DeviceList held = listOf(said("R:A A+B A+C"));
        String before = maps(held).toString();
        check(more(held, said("A+B R:A")) == held && more(held, new ArrayList<>()) == held, "the same list when there is nothing new");
        check(more(held, said("X+Y X-A X!")) == held, "nor by a stranger");
        equal("AC", names(more(held, said("A-B"))), "a new one");
        equal("A", names(more(more(held, said("A-B")), said("B-C"))), "a removal that comes after the one of its signer counts all the same");
        equal(before, maps(held).toString(), "and the old one is as it was");
        Map<String, Object> again = People.add("R", "A", "B");
        again.put("sig", People.sign("X", "x"));
        Taking.Taken lie = Taking.take(held, pub("A"), pub("B"), Collections.singletonList(again), LIBRARY);
        check(lie.list == held && lie.refused == 0, "a known entry with a bad signature changes nothing");
    }

    // ------------------------------------------------------------------ what is taken

    private static void takesFrom() {
        DeviceList held = listOf(said("R:A A+B A+C A+T A-T"));
        List<Object> news = new ArrayList<>(maps(held));
        news.addAll(said("B+D"));
        equal("ABCD", names(Taking.take(held, pub("A"), pub("B"), news, LIBRARY).list), "from one that is in");
        for (String two : new String[] { "AT", "AX", "AD", "AA", "TB" }) check(Taking.take(held, pub(two.substring(0, 1)), pub(two.substring(1)), news, LIBRARY) == null, two + " takes nothing");
        Map<String, Object> forged = People.add("R", "A", "X");
        forged.put("yes", People.sign("X", "forged"));
        List<Object> mixed = new ArrayList<>(Arrays.asList(forged, null, "x", 5.0, new ArrayList<>(), Json.map("t", "add"), Json.map("t", 7.0)));
        mixed.addAll(said("B+E"));
        Taking.Taken got = Taking.take(held, pub("A"), pub("B"), mixed, LIBRARY);
        equal("ABCE", names(got.list), "bad entries are left out, good ones are taken");
        equal(7, got.refused, "and counted");
        check(!got.newer, "none of them of a kind of its own");
        for (String kind : new String[] { "rename", "Open", "" }) {
            Taking.Taken later = Taking.take(held, pub("A"), pub("B"), Collections.singletonList(Json.map("t", kind, "root", pub("R"))), LIBRARY);
            check(later.newer && later.refused == 1 && later.list == held, "an entry of a later version is said: " + kind);
        }
        int[] checks = { 0 };
        Verify counts = (key, text, sig) -> { checks[0]++; return false; };
        check(Taking.take(held, pub("A"), pub("B"), maps(held), counts).list == held, "nothing new");
        List<Object> tooLong = new ArrayList<>(Collections.nCopies(803, said("B+D").get(0)));
        for (Object given : new Object[] { null, 5.0, "list", new HashMap<>(), Json.map("length", 1.0), tooLong }) {
            check(Taking.take(held, pub("A"), pub("B"), given, counts) == null, "no list");
            check(Taking.firstList(given, pub("R"), pub("A"), pub("B"), counts) == null, "no first list");
        }
        check(hear(held, "A", "B", Collections.nCopies(202, said("B+D").get(0)), said("B-A").get(0), counts) == null, "a way longer than a list has devices");
        equal(0, checks[0], "refused before anything is checked");
        check(Taking.take(held, pub("A"), pub("B"), tooLong.subList(0, 802), LIBRARY) != null, "as long as a list can be");
        equal(802, Taking.MAX_ENTRIES, "the longest list");
        List<Object> filled = said("R:A A+B");
        while (filled.size() < 802) filled.add(filled.get(1));
        equal("AB", names(first(filled, "R", "B", "A")), "a first list as long as a list can be");
        filled.add(filled.get(1));
        check(first(filled, "R", "B", "A") == null, "one more, though all of it is right");
    }

    private static void firstLists() {
        List<Object> list = said("R:A A+B A+C B-C");
        equal("AB", names(first(list, "R", "B", "A")), "whole, both in");
        Collections.reverse(list);
        equal("AB", names(first(list, "R", "B", "A")), "in any order");
        check(first(list, "A", "B", "A") == null, "another person than the digits said");
        check(first(list, "R", "C", "A") == null, "it is out already");
        check(first(list, "R", "N", "A") == null, "it is not in it");
        check(first(list, "R", "A", "B") == null, "the one it speaks with did not let it in");
        check(first(said("A+B"), "R", "B", "A") == null, "no beginning");
        list.add(People.open("R", "T"));
        check(first(list, "R", "B", "A") == null, "two beginnings");
        Collections.rotate(list, 1);
        check(first(list, "R", "B", "A") == null, "whichever comes first");
        list.set(0, People.open("R2", "T"));
        equal("AB", names(first(list, "R", "B", "A")), "another person's beginning is none");
        check(first(said("R:A A+D D+B A-D/B"), "R", "B", "D") == null, "the one that let it in is out");
    }

    private static DeviceList first(Object given, String root, String me, String by) { return Taking.firstList(given, pub(root), pub(me), pub(by), LIBRARY); }

    private static void joining() {
        DeviceList viaC = listOf(said("R:A A+B A+C C+N"));
        List<Object> no = new ArrayList<>(Collections.nCopies(803, said("A-C").get(0)));
        for (Object told : new Object[] { null, "A-C", Json.map("0", said("A-C").get(0)), Collections.singletonList(null), no }) {
            Taking.Joining got = Taking.joinList(viaC, pub("N"), pub("C"), null, Collections.singletonList(told), LIBRARY);
            check(got.why == null && got.list == viaC, "an answer that is no list says nothing");
        }
        List<Object> last = Arrays.asList(new ArrayList<>(), said("A-B"), said("A-C"));
        equal(Taking.NoJoin.REMOVED, Taking.joinList(viaC, pub("N"), pub("C"), null, last, LIBRARY).why, "one answer of several is enough");
        DeviceList list = listOf(said("R:A A+B A+C A+D B-C D!"));
        equal(null, Taking.cannotJoin(list, pub("A")), "through one that is in");
        equal(null, Taking.cannotJoin(list, pub("N")), "through one it never heard of: the list will tell");
        equal(Taking.NoJoin.REMOVED, Taking.cannotJoin(list, pub("C")), "not through one that is out");
        equal(Taking.NoJoin.REMOVED, Taking.cannotJoin(list, pub("D")), "nor one that left");
    }

    // ------------------------------------------------------------------ a device that is out

    private static void hearing() {
        DeviceList held = listOf(said("R:A A+B A+C"));
        List<Object> chain = said("R:A A+B");
        Object removal = said("B-C").get(0);
        equal("AB", names(hear(held, "C", "B", chain, removal)), "one of its own says so");
        check(Taking.hear(held, pub("C"), pub("B"), null, LIBRARY) == null && Taking.hear(held, pub("C"), pub("B"), "out", LIBRARY) == null, "nothing");
        check(Taking.hear(held, pub("C"), pub("B"), Json.map("removal", removal), LIBRARY) == null, "no way to the signer");
        check(Taking.hear(held, pub("C"), pub("B"), Json.map("chain", chain), LIBRARY) == null, "no removal");
        check(hear(held, "C", "B", chain, People.leave("R", "B")) == null, "a word that somebody left");
        check(hear(held, "C", "B", chain, said("A+D").get(0)) == null, "an entry that lets somebody in");
        check(hear(held, "C", "B", chain, said("X-C").get(0)) == null, "a removal by a stranger");
        check(hear(held, "C", "B", chain, said("B-A/C").get(0)) == null, "a removal that says it stays");
        check(hear(held, "C", "X", chain, removal) == null, "the truth from a stranger");
        check(hear(held, "C", "B", Arrays.asList(chain.get(0), chain.get(1), People.leave("R", "A")), removal) == null, "a way that brings something else along");
        check(hear(held, "C", "B", Collections.singletonList(People.open("R", "T")), said("T-C").get(0)) == null, "another beginning");
        Map<String, Object> forged = People.add("R", "A", "X");
        forged.put("yes", People.sign("X", "x"));
        check(hear(held, "C", "B", Arrays.asList(chain.get(0), chain.get(1), forged), removal) == null, "a forged step beside a true one");
        DeviceList out = listOf(said("R:A A+B A+C A-T A+T"));
        check(hear(out, "A", "U", said("R:A A+T T+U"), said("T-ABC").get(0)) == null, "a new key made by one that is out");
    }

    private static DeviceList hear(DeviceList held, String me, String from, Object chain, Object removal) { return hear(held, me, from, chain, removal, LIBRARY); }

    private static DeviceList hear(DeviceList held, String me, String from, Object chain, Object removal, Verify verify) {
        return Taking.hear(held, pub(me), pub(from), Json.map("chain", chain, "removal", removal), verify);
    }

    private static void telling() {
        DeviceList list = listOf(said("R:A A+B A+C A+D A-C D!"));
        check(Taking.give(list, pub("A"), pub("B")).list == list.entries, "the whole list");
        equal(said("A-C").get(0), Taking.give(list, pub("A"), pub("C")).notice.removal.map(), "the removal and nothing else");
        for (String two : new String[] { "CA", "CB", "AD", "CD", "DC", "AX", "XA", "AA", "CC", "DD" }) check(Taking.give(list, pub(two.substring(0, 1)), pub(two.substring(1))) == null, two + ": nothing");
        equal(said("D!"), maps(Taking.give(list, pub("D"), pub("A")).list), "one that left says that and nothing else");
        for (String name : new String[] { "A", "B", "D", "X" }) check(Taking.noticeFor(list, pub(name)) == null, name + " is not told that it is out");
        check(Taking.noticeFor(listOf(said("R:A A+B A-X")), pub("X")) == null, "a stranger, though a removal names it");
        equal(said("B-D").get(0), Taking.noticeFor(listOf(said("R:A A+B A+C A+D C-D A-C B-D")), pub("D")).removal.map(), "by one that is still there");
        equal(said("B-D").get(0), Taking.noticeFor(listOf(said("R:A A+B A+C C+D A-C B-D")), pub("D")).removal.map(), "that names the device");
        equal(said("C-D").get(0), Taking.noticeFor(listOf(said("R:A A+C A+D C-D A-C")), pub("D")).removal.map(), "else the one there is");
        for (String two : new String[] { "B-D A-D", "A-D B-D" }) equal(said(two).get(0), Taking.noticeFor(listOf(said("R:A A+B A+D " + two)), pub("D")).removal.map(), "of two that say the same, the first");
    }

    // ------------------------------------------------------------------ what the person presses

    private static void lettingIn() {
        DeviceList list = listOf(said("R:A A+B A+C A-C"));
        equal(null, Taking.cannotLetIn(list, pub("A"), pub("N")), "a new one");
        for (String known : new String[] { "A", "B", "C", "R" }) equal(Taking.NoRoom.KNOWN, Taking.cannotLetIn(list, pub("A"), pub(known)), known + " is known");
        for (String out : new String[] { "C", "X" }) equal(Taking.NoRoom.OUT, Taking.cannotLetIn(list, pub(out), pub("N")), out + " lets nobody in");
        equal(Taking.NoRoom.FULL, Taking.cannotLetIn(more(list, flood("B", 197, "")), pub("A"), pub("N")), "it would finish this My ID");
        equal(null, Taking.cannotLetIn(more(list, flood("B", 196, "")), pub("A"), pub("N")), "one more fits");
        DeviceList deep = row(32);
        equal(Taking.NoRoom.DEEP, Taking.cannotLetIn(deep, pub("row 31"), pub("N")), "the server takes 32 in a row");
        equal(null, Taking.cannotLetIn(deep, pub("row 30"), pub("N")), "the one before it still can");
    }

    /** A list of `n` devices, each let in by the one before. */
    private static DeviceList row(int n) {
        List<Object> entries = said("R:A");
        for (int i = 1; i < n; i++) entries.add(People.add("R", i == 1 ? "A" : "row " + (i - 1), "row " + i));
        return listOf(entries);
    }

    private static void removing() {
        DeviceList list = listOf(said("R:A A+B B+C A+D"));
        String[][] senseless = { { "A", "A", "" }, { "A", "X", "" }, { "X", "A", "" }, { "A", "B", "B" }, { "A", "B", "A" }, { "A", "B", "X" } };
        for (String[] one : senseless) check(Taking.removalOf(list, pub(one[0]), pub(one[1]), pubs(one[2])) == null, String.join(" ", one) + ": not signed");
        equal("D<A", falls(list, "B", "A"), "it asks about nobody below the one that removes");
        equal("C<B D<B", falls(listOf(said("R:A A+B B+C C+D B+D")), "A", "B"), "let in by the nearest one");
        DeviceList done = more(list, said("A-BC"));
        check(Taking.removalOf(done, pub("A"), pub("B"), pubs("")) == null, "nothing is left to do");
        check(Taking.removalOf(done, pub("B"), pub("A"), pubs("")) == null, "a device that is out signs nothing");
        equal(pubs("BC"), Taking.removalOf(more(list, said("B!")), pub("A"), pub("B"), pubs("")).out, "one that went itself can still be removed, with what it let in");
        check(Taking.removalOf(more(list, said("A-B/C")), pub("A"), pub("B"), pubs("")) != null, "and one whose device stayed below it");
        check(Taking.removalOf(more(list, said("D-B")), pub("A"), pub("C"), pubs("")) != null, "one that fell with another can be named itself");
        equal(pubs("C"), Taking.removalOf(list, pub("A"), pub("B"), Arrays.asList(pub("C"), pub("C"))).stay, "a tick twice is one tick");
    }

    private static String falls(DeviceList held, String me, String target) {
        List<String> each = new ArrayList<>();
        for (Taking.Falls one : Taking.fallsWith(held, pub(me), pub(target))) each.add(People.name(one.key) + "<" + People.name(one.by));
        return String.join(" ", each);
    }

    // ------------------------------------------------------------------ the proof for the meeting server

    private static void proofs() {
        DeviceList list = row(33);
        PersonProof most = PersonProof.of(list, pub("row 31"));
        equal(32, PersonProof.ok(most.map(), pub("row 31"), LIBRARY).links.size(), "32 devices in a row");
        check(PersonProof.of(list, pub("row 32")) == null, "33 are too many");
        check(PersonProof.of(list, pub("X")) == null, "one that was never in");
        List<Object> links = new ArrayList<>(JsonValue.list(most.map(), "links"));
        Map<String, Object> next = People.add("R", "row 31", "row 32");
        links.add(Json.map("pub", next.get("key"), "sig", next.get("yes"), "join", next.get("join")));
        check(PersonProof.ok(Json.map("root", pub("R"), "links", links), pub("row 32"), LIBRARY) == null, "33 true ones");

        List<Object> two = JsonValue.list(PersonProof.of(listOf(said("R:A A+B")), pub("B")).map(), "links");
        String first = "wf-person-open-v1|" + pub("R") + "|" + pub("B");
        Object[][] bad = {
                { "no value", null }, { "a text", "proof" }, { "a list", two }, { "no links", Json.map("root", pub("R")) }, { "no steps", proof(pub("R")) }, { "links is a map", Json.map("root", pub("R"), "links", Json.map("0", two.get(0))) },
                { "no root", Json.map("links", two) }, { "another root", proof(pub("X"), two.get(0), two.get(1)) }, { "a root of small order", proof("AQ" + "A".repeat(41), two.get(0), two.get(1)) },
                { "the last step left out", proof(pub("R"), two.get(0)) }, { "the first step left out", proof(pub("R"), two.get(1)) }, { "the other way round", proof(pub("R"), two.get(1), two.get(0)) },
                { "a step that is nothing", proof(pub("R"), null, two.get(0), two.get(1)) }, { "the last one is nothing", proof(pub("R"), two.get(0), two.get(1), null) },
                { "signed by the device itself", proof(pub("R"), Json.map("pub", pub("B"), "sig", People.sign("B", first))) },
        };
        for (Object[] one : bad) check(PersonProof.ok(one[1], pub("B"), LIBRARY) == null, one[0] + ": no proof");
        for (int step = 0; step < 2; step++) for (String field : new String[] { "pub", "sig", "join" }) {
            String text = (String) JsonValue.map(two.get(step)).get(field);
            if (text == null) continue;
            for (Object other : new Object[] { null, 5.0, "", text.substring(1), text + "A", text + "=", (text.startsWith("A") ? "B" : "A") + text.substring(1), "A".repeat(500), Collections.singletonList(text) }) {
                Map<String, Object> changed = new HashMap<>(JsonValue.map(two.get(step)));
                changed.put(field, other);
                Object[] steps = two.toArray();
                steps[step] = changed;
                check(PersonProof.ok(proof(pub("R"), steps), pub("B"), LIBRARY) == null, "step " + step + ", " + field + " is " + other);
            }
        }
        // Every signature fits the text with the second spelling, which the server refuses.
        String r = otherwise(pub("R")), a = otherwise(pub("A")), value = People.joinOf("A B");
        check(PersonProof.ok(proof(r, Json.map("pub", pub("B"), "sig", People.sign("R", Entry.openText(r, pub("B"))))), pub("B"), LIBRARY) == null, "R in a second spelling: no proof");
        check(PersonProof.ok(proof(pub("R"), Json.map("pub", a, "sig", People.sign("R", Entry.openText(pub("R"), a))),
                Json.map("pub", pub("B"), "sig", People.sign("A", Entry.addText(pub("R"), a, pub("B"), value)), "join", value)), pub("B"), LIBRARY) == null, "a step in a second spelling: no proof");
        // The server takes a shorter join value than a list does, and both leave out what they do not know.
        for (String join : new String[] { "x", "x".repeat(64) }) check(PersonProof.ok(proof(pub("R"), two.get(0), joined(join)), pub("B"), LIBRARY) != null, "a join value of " + join.length());
        for (String join : new String[] { "", "x".repeat(65), "x y", "x|y", "x=", "x\n", "é" }) check(PersonProof.ok(proof(pub("R"), two.get(0), joined(join)), pub("B"), LIBRARY) == null, "signed, but no join value: " + join);
        Map<String, Object> more = new HashMap<>(JsonValue.map(two.get(0)));
        more.put("join", "the first one has none");
        equal(proof(pub("R"), two.get(0), two.get(1)), PersonProof.ok(proof(pub("R"), more, two.get(1)), pub("B"), LIBRARY).map(), "what does not belong into a proof is left out");
    }

    private static Map<String, Object> proof(String root, Object... steps) { return Json.map("root", root, "links", new ArrayList<>(Arrays.asList(steps))); }
    private static Map<String, Object> joined(String join) { return Json.map("pub", pub("B"), "sig", People.sign("A", Entry.addText(pub("R"), pub("A"), pub("B"), join)), "join", join); }

    private static void numbers() {
        for (int i = 0; i < 30; i++) {
            String number = PersonProof.numberOf(PersonProof.longOf(pub("person " + i)));
            for (int end = 0; end < 10; end++) equal(number.equals(number.substring(0, 8) + end), PersonProof.isNumber(number.substring(0, 8) + end), "one last digit fits");
            check(!Crypto.codeOk(number), "an older kind of ID never looks like it");
            for (int end = 0; end < 10; end++) check(!PersonProof.isNumber(arabic(number.substring(0, 8)) + end) && !PersonProof.isNumber(arabic(number.substring(0, 8) + end)), "digits of another script");
        }
        String good = PersonProof.numberOf(PersonProof.longOf(pub("R")));
        check(PersonProof.isNumber(good), "nine digits");
        for (String digits : new String[] { null, "", good.substring(1), good + "0", good + "\n", good.substring(0, 8) + "x", good.substring(0, 8) + arabic(good.substring(8)) }) check(!PersonProof.isNumber(digits), "no number");
    }

    private static String arabic(String digits) {
        StringBuilder other = new StringBuilder();
        for (char digit : digits.toCharArray()) other.append((char) (digit - '0' + 0x0660));
        return other.toString();
    }

    /** A library that throws says no; it never stops the app, and never lets anybody in. */
    private static void aLibraryThatThrows() {
        Verify throwing = (key, text, sig) -> { throw new IllegalStateException("broken"); };
        DeviceList held = listOf(said("R:A A+B A+C"));
        check(Entry.ok(said("A+B").get(0), throwing) == null, "no entry");
        Taking.Taken got = Taking.take(held, pub("A"), pub("B"), said("B+D"), throwing);
        check(got.list == held && got.refused == 1, "nothing taken");
        check(first(said("R:A A+B"), "R", "B", "A") != null && Taking.firstList(said("R:A A+B"), pub("R"), pub("B"), pub("A"), throwing) == null, "no first list");
        check(hear(held, "C", "B", said("R:A A+B"), said("B-C").get(0), throwing) == null, "not out");
        check(PersonProof.ok(PersonProof.of(held, pub("B")).map(), pub("B"), throwing) == null, "no proof");
    }

    // ------------------------------------------------------------------ helpers

    /** Values as a parsed JSON text has them. */
    private static final class JsonValue {
        @SuppressWarnings("unchecked") static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }
        @SuppressWarnings("unchecked") static List<Object> list(Map<String, Object> from, String key) { return (List<Object>) from.get(key); }
    }

    private static DeviceList more(DeviceList held, List<?> entries) { return held.joined(People.checked(entries)); }
    private static String names(DeviceList list) { return list == null ? NOBODY : String.join("", People.names(list.standing().in)); }
    private static List<Object> maps(DeviceList list) { return maps(list.entries); }
    private static List<Object> maps(List<Entry> entries) { List<Object> maps = new ArrayList<>(); for (Entry entry : entries) maps.add(entry.map()); return maps; }

    /** Keys by one letter each, sorted as a removal has them. */
    private static List<String> pubs(String names) {
        List<String> pubs = new ArrayList<>();
        for (String name : People.letters(names)) pubs.add(pub(name));
        Collections.sort(pubs);
        return pubs;
    }

    /** `by` lets `n` made-up devices in. */
    private static List<Object> flood(String by, int n, String sort) {
        List<Object> adds = new ArrayList<>();
        for (int i = 0; i < n; i++) adds.add(People.add("R", by, "made up " + sort + i));
        return adds;
    }

    /** `n` different removals by one device, of keys nobody has. */
    private static List<Object> gone(String by, int n, String sort) {
        List<Object> removals = new ArrayList<>();
        for (int i = 0; i < n; i++) removals.add(People.remove("R", by, Collections.singletonList("gone " + sort + i), Collections.emptyList()));
        return removals;
    }

    /** Ten more devices, each of which may sign removals. */
    private static DeviceList crowd() { return more(listOf(said("R:A A+B A+C")), flood("B", 10, "")); }

    /** `n` removals, never more than 45 by one device. */
    private static List<Object> someGone(int n) {
        List<Object> removals = new ArrayList<>();
        for (int i = 0; i < 10; i++) removals.addAll(gone("made up " + i, 45, ""));
        return removals.subList(0, n);
    }
}
