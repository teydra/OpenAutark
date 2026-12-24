package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;

/**
 * A person's device list ("My ID") on Android against the desktop's vectors (apps/desktop/test/link-vectors/person-v1.json, written by
 * person.ts beside it, which says what each section is): the same entries in, exactly the PC's answer out. A list that the phone and
 * the PC read differently would leave a removed device trusted on one of them, or lock a good one out.
 */
public final class PersonVectorsTest {
    private static final Verify LIBRARY = Signatures::fits;
    private static Map<String, Object> file;
    private static final List<Map<String, Object>> VALUES = new ArrayList<>();

    public static void main(String[] args) throws Exception {
        file = Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", "person-v1.json")), StandardCharsets.UTF_8));
        Set<String> known = new HashSet<>(List.of("keys", "limits", "entries", "lists", "refused", "spelling", "library", "points", "takes", "joins", "gives", "hears", "asks", "proofs", "shown", "people"));
        equal(known, file.keySet(), "the sections of the file; a new one needs its test here");
        for (Map<String, Object> one : rows("entries")) VALUES.add(cast(one.get("entry")));
        keysAndLimits();
        entries();
        lists();
        refused();
        spelling();
        library();
        points();
        takes();
        joins();
        gives();
        hears();
        asks();
        proofs();
        shown();
        people();
        System.out.println("PersonVectorsTest: " + People.assertions + " assertions");
    }

    private static void keysAndLimits() {
        for (Map.Entry<String, Object> one : map(file, "keys").entrySet()) {
            Map<String, Object> key = cast(one.getValue());
            equal(key.get("seed"), Crypto.hex(People.seed(one.getKey())), "the seed of " + one.getKey());
            equal(key.get("pub"), People.pub(one.getKey()), "the key of " + one.getKey());
        }
        Map<String, Object> limits = map(file, "limits");
        equal(200L, Json.num(limits, "adds", -1), "limit of adds");
        equal(200, Entry.MAX_ADDS, "adds");
        equal(Json.num(limits, "removalsBySigner", -1), (long) DeviceList.MAX_REMOVALS, "removals by one signer");
        equal(Json.num(limits, "removalsInAll", -1), (long) DeviceList.MAX_REMOVALS_ALL, "removals in all");
        equal(Json.num(limits, "linksInARow", -1), (long) PersonProof.MAX_LINKS, "links in a row");
        equal(5, limits.size(), "the limits of the file; a new one needs its test here");
    }

    private static void entries() {
        for (Map<String, Object> one : rows("entries")) {
            Map<String, Object> value = cast(one.get("entry"));
            List<String> texts = cast(one.get("texts"));
            Entry entry = Entry.ok(value, LIBRARY);
            equal(one.get("holds"), entry != null, "an entry holds");
            if (entry == null) continue;
            equal(texts.get(0), entry.id(), "the text of an entry");
            equal(value, entry.map(), "an entry written again");
            boolean two = entry.yes != null;
            equal(two ? 2 : 1, texts.size(), "how many sign");
            String signer = entry.by == null ? entry.root : entry.by;
            check(LIBRARY.fits(Crypto.fromB64url(signer), texts.get(0), Crypto.fromB64url(two ? entry.yes : entry.sig)), "the first signature");
            if (two) check(LIBRARY.fits(Crypto.fromB64url(entry.key), texts.get(1), Crypto.fromB64url(entry.sig)), "the second signature");
        }
    }

    private static void lists() {
        Random random = new Random(5);
        for (Map<String, Object> one : rows("lists")) {
            String why = (String) one.get("why");
            List<Object> given = values(one, "entries");
            for (int i = 0; i < 6; i++) {
                DeviceList list = People.listOf(given);
                DeviceList.Standing standing = list.standing();
                equal(one.get("ever"), People.names(standing.ever), why + ": ever in");
                equal(one.get("in"), People.names(standing.in), why + ": in");
                equal(Json.num(one, "kept", -1), (long) list.entries.size(), why + ": kept");
                equal(one.get("finished"), word(standing.finished), why + ": finished");
                Collections.shuffle(given, random);
            }
        }
    }

    private static void refused() {
        check(rows("refused").size() >= 20, "refused entries");
        for (Map<String, Object> one : rows("refused")) check(Entry.ok(one.get("entry"), LIBRARY) == null, "refused: " + one.get("why"));
        // Libraries do not agree on these two, so the rule itself has to refuse them.
        for (String start : new String[] { "a key of small order", "a signature that begins with" }) {
            int found = 0;
            for (Map<String, Object> one : rows("refused")) {
                if (!((String) one.get("why")).startsWith(start)) continue;
                found++;
                check(Entry.ok(one.get("entry"), (key, text, sig) -> true) == null, "refused whatever the library says: " + start);
            }
            equal(1, found, start);
        }
    }

    private static void spelling() {
        Map<String, Object> spelling = map(file, "spelling");
        equal(4, spelling.size(), "kinds of spelling");
        for (Map.Entry<String, Object> one : map(spelling, "keys").entrySet()) equal(one.getValue(), Keys.isKey(one.getKey()), "a key: " + one.getKey());
        for (Map.Entry<String, Object> one : map(spelling, "signatures").entrySet()) equal(one.getValue(), Keys.isSig(one.getKey()), "a signature: " + one.getKey());
        for (Map.Entry<String, Object> one : map(spelling, "joins").entrySet()) equal(one.getValue(), Entry.isJoin(one.getKey()), "a join value: " + one.getKey());
        for (Map.Entry<String, Object> one : map(spelling, "numbers").entrySet()) equal(one.getValue(), PersonProof.isNumber(one.getKey()), "a person's number: " + one.getKey());
        for (Object value : new Object[] { null, 5.0, true, Collections.emptyMap(), Collections.singletonList("A") }) {
            check(!Keys.isKey(value) && !Keys.isSig(value) && !Entry.isJoin(value), "no text: " + value);
        }
    }

    private static void library() {
        List<Object> holds = new ArrayList<>();
        for (Map<String, Object> one : rows("library")) {
            String why = (String) one.get("why"), key = (String) one.get("key"), text = (String) one.get("text"), sig = (String) one.get("sig");
            holds.add(one.get("holds"));
            check(Keys.isKey(key) && Keys.isSig(sig), "well spelled: " + why);
            // The app's own library, and one that says yes to everything: the rule gives the same answer.
            for (Verify library : new Verify[] { LIBRARY, (k, t, s) -> true }) equal(one.get("holds"), Keys.signedBy(library, key, text, sig), why);
            check(!Keys.signedBy((k, t, s) -> false, key, text, sig), "never against the library: " + why);
        }
        equal(25, holds.size(), "signatures on which libraries do not agree");
        check(holds.indexOf(true) == 0 && holds.lastIndexOf(true) == 0, "only the ordinary one holds");
    }

    /** Which points lie in the main group: here a library says it, on the PC the rule's own arithmetic. */
    private static void points() {
        int points = 0;
        for (Map<String, Object> one : rows("points")) for (String side : new String[] { "inside", "outside" }) for (String text : JsonRows.<String>list(one, side)) {
            points++;
            equal(side.equals("inside"), Signatures.inMainGroup(Crypto.fromB64url(text)), one.get("why") + ": " + text);
        }
        equal(413, points, "points");
    }

    /** Which signatures are looked at is part of the rule: never more of them than the PC needs. */
    private static void looks(Map<String, Object> one, People.Asked asked) {
        check(asked.looks <= Json.num(one, "looks", -1), one.get("why") + ": looks " + asked.looks);
    }

    private static void takes() {
        for (Map<String, Object> one : rows("takes")) {
            String why = (String) one.get("why");
            DeviceList held = People.listOf(values(one, "holds"));
            People.Asked asked = new People.Asked();
            Taking.Taken got = Taking.take(held, pub(one, "me"), pub(one, "from"), values(one, "given"), asked);
            looks(one, asked);
            equal(one.get("list"), got == null ? null : numbers(got.list.entries), why);
            equal(one.get("refused"), got == null ? null : (Object) (double) got.refused, why + ": refused");
            equal(one.get("stopped"), got == null ? null : (Object) got.stopped, why + ": stopped");
            equal(one.get("in"), got == null ? null : People.names(got.list.standing().in), why + ": in");
        }
    }

    private static void joins() {
        for (Map<String, Object> one : rows("joins")) {
            String why = (String) one.get("why");
            People.Asked asked = new People.Asked();
            DeviceList list = Taking.firstList(values(one, "given"), pub(one, "root"), pub(one, "me"), pub(one, "by"), asked);
            if (list == null) { equal(one.get("list"), "refused", why); looks(one, asked); continue; }
            List<Object> told = new ArrayList<>();
            for (List<Double> answer : JsonRows.<List<Double>>list(one, "told")) told.add(valuesOf(answer));
            List<Object> held = values(one, "held");
            Taking.Joining got = Taking.joinList(list, pub(one, "me"), pub(one, "by"), held.isEmpty() ? null : People.listOf(held), told, asked);
            looks(one, asked);
            equal(one.get("list"), got.why == null ? numbers(got.list.entries) : word(got.why), why);
        }
    }

    private static void gives() {
        for (Map<String, Object> one : rows("gives")) {
            Taking.Given got = Taking.give(People.listOf(values(one, "holds")), pub(one, "me"), pub(one, "to"));
            Object says = got == null ? null : got.list != null ? Json.map("list", numbers(got.list))
                    : Json.map("chain", numbers(got.notice.chain), "removal", numbers(Collections.singletonList(got.notice.removal)).get(0));
            equal(one.get("says"), says, (String) one.get("why"));
        }
    }

    private static void hears() {
        for (Map<String, Object> one : rows("hears")) {
            List<Object> chain = values(one, "chain");
            if (one.get("beside") != null) chain.addAll(JsonRows.<Object>list(one, "beside")); // no entries: they have no number
            Object notice = Json.map("chain", chain, "removal", VALUES.get((int) Json.num(one, "removal", -1)));
            People.Asked asked = new People.Asked();
            DeviceList got = Taking.hear(People.listOf(values(one, "holds")), pub(one, "me"), pub(one, "from"), notice, asked);
            looks(one, asked);
            equal(one.get("list"), got == null ? null : numbers(got.entries), (String) one.get("why"));
        }
    }

    private static void asks() {
        for (Map<String, Object> one : rows("asks")) {
            DeviceList held = People.listOf(values(one, "holds"));
            List<Object> falls = new ArrayList<>();
            for (Taking.Falls fall : Taking.fallsWith(held, pub(one, "me"), pub(one, "target"))) falls.add(Json.map("key", People.name(fall.key), "by", People.name(fall.by)));
            equal(one.get("falls"), falls, "what falls");
            List<String> ticked = new ArrayList<>();
            for (String name : JsonRows.<String>list(one, "ticked")) ticked.add(People.pub(name));
            Taking.Removal removal = Taking.removalOf(held, pub(one, "me"), pub(one, "target"), ticked);
            check(!removal.full, "there is room for this removal");
            equal(one.get("out"), each(removal.out), "who is out"); // in this order: it is signed
            equal(one.get("stay"), each(removal.stay), "who stays");
        }
    }

    private static void proofs() {
        for (Map<String, Object> one : rows("proofs")) {
            PersonProof proof = PersonProof.of(People.listOf(values(one, "holds")), pub(one, "key"));
            equal(one.get("proof"), proof.map(), "the proof of " + one.get("key"));
            equal(proof.map(), PersonProof.ok(one.get("proof"), pub(one, "key"), LIBRARY).map(), "the proof read again");
            check(PersonProof.ok(one.get("proof"), People.pub("X"), LIBRARY) == null, "a proof of somebody else");
        }
    }

    /** Proofs as a device may show them; `key` is the key itself here. */
    private static void shown() {
        for (Map<String, Object> one : rows("shown")) equal(one.get("holds"), PersonProof.ok(one.get("proof"), (String) one.get("key"), LIBRARY) != null, (String) one.get("why"));
    }

    private static void people() {
        for (Map<String, Object> one : rows("people")) {
            String longForm = PersonProof.longOf(pub(one, "root"));
            equal(one.get("long"), longForm, "the long form");
            equal(one.get("sameAs"), Crypto.fingerprint(Crypto.fromB64url(pub(one, "root"))).equals(longForm), "the fingerprint");
            equal(one.get("number"), PersonProof.numberOf(longForm), "the nine digits");
            check(PersonProof.isNumber((String) one.get("number")), "the check digit");
        }
    }

    // ------------------------------------------------------------------ helpers

    /** Lists out of the file, with the type the reader wants. */
    private static final class JsonRows {
        static <T> List<T> list(Map<String, Object> from, String key) { return cast(from.get(key)); }
    }

    private static List<Map<String, Object>> rows(String section) { return JsonRows.list(file, section); }
    private static Map<String, Object> map(Map<String, Object> from, String key) { return cast(from.get(key)); }
    private static String pub(Map<String, Object> from, String key) { return People.pub((String) from.get(key)); }
    private static List<Object> values(Map<String, Object> from, String key) { return valuesOf(JsonRows.list(from, key)); }

    private static List<Object> valuesOf(List<Double> numbers) {
        List<Object> values = new ArrayList<>();
        for (Double number : numbers) values.add(VALUES.get(number.intValue()));
        return values;
    }

    /** The numbers these entries have in the file. */
    private static List<Object> numbers(List<Entry> entries) {
        List<Object> numbers = new ArrayList<>();
        for (Entry entry : entries) numbers.add((double) VALUES.indexOf(entry.map()));
        return numbers;
    }

    private static List<String> each(List<String> keys) {
        List<String> names = new ArrayList<>();
        for (String key : keys) names.add(People.name(key));
        return names;
    }

    private static String word(Enum<?> value) { return value == null ? null : value.name().toLowerCase(java.util.Locale.ROOT); }

    @SuppressWarnings("unchecked")
    private static <T> T cast(Object value) { return (T) value; }
}
