package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * How a person's own devices talk ("My ID") on Android against the desktop's cases (apps/desktop/test/link-vectors/person-line-v1.json;
 * person-line.ts beside it says what each field is). Here run the groups that need no connection; `dial`, `meeting` and the events of `near`
 * belong to the connections. A phone that answered otherwise than the PC would keep a removed device, or lose one that is in.
 */
public final class PersonLineTest {
    private static final String[] GUARDS = { "stranger", "locked-out", "cut" };
    private static final Pattern NUMBERED = Pattern.compile("\"#([0-9]+)\"");
    /** Rightly spelled, and signed by nobody: the entries of a sketch are never checked. */
    private static final String ANY_SIG = People.sign("nobody", "nothing");

    static Map<String, Object> file;
    static final Map<String, String> PUBS = new LinkedHashMap<>();
    static final Map<String, String> NAMES = new LinkedHashMap<>();
    private static final List<Map<String, Object>> VALUES = new ArrayList<>();
    private static final List<String> IDS = new ArrayList<>();
    private static final List<String> FAILED = new ArrayList<>();
    private static final StringBuilder COUNTS = new StringBuilder();

    interface Case { void run(Map<String, Object> one) throws Exception; }

    /** Reads the file; the tests of the connections run their groups of it with the same helpers. */
    static void read() throws Exception {
        file = Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", "person-line-v1.json")), StandardCharsets.UTF_8));
        // Only the PC handles the requests in "further" so far. Its pings are part of "messages" on both sides.
        equal(new HashSet<>(Arrays.asList("v", "begin", "keys", "entries", "sketches", "digests", "messages", "patience", "draws", "whom", "dial", "near", "meeting", "find", "further")),
                file.keySet(), "the groups of the file; a new one needs its test here");
        for (Map.Entry<String, Object> one : cast(file.get("keys")).entrySet()) {
            String pub = text(cast(one.getValue()), "pub");
            PUBS.put(one.getKey(), pub);
            NAMES.put(pub, one.getKey());
        }
        for (Map<String, Object> one : rows(file, "entries")) { VALUES.add(cast(one.get("entry"))); IDS.add(text(one, "id")); }
    }

    public static void main(String[] args) throws Exception {
        read();
        all("keys", Collections.singletonList(file), one -> keysAndEntries());
        all("digests", rows(file, "digests"), one -> equal(text(one, "digest"), Line.digestOf(entries(one.get("list"))), "digest"));
        all("messages", rows(file, "messages"), PersonLineTest::messages);
        pingChecks();
        all("last notices", Arrays.asList(Json.map("name", "queued"), Json.map("name", "later")), one -> lastNotice("queued".equals(one.get("name"))));
        all("patience", rows(file, "patience"), PersonLineTest::patience);
        all("draws", rows(file, "draws"), one -> equal(text(one, "hash"), Whom.drawn(text(one, "one"), text(one, "other"), number(one, "turn")), "drawn"));
        all("whom", rows(file, "whom"), PersonLineTest::whom);
        all("find", rows(file, "find"), PersonLineTest::find);
        all("near (the words)", rows(file, "near"), PersonLineTest::nearWords);
        ended("person line");
    }

    static void ended(String what) {
        System.out.println(what + ": " + People.assertions + " checks;" + COUNTS);
        for (String failed : FAILED) System.out.println("  " + failed);
        if (!FAILED.isEmpty()) throw new AssertionError(FAILED.size() + " cases differ from the PC");
    }

    /** Every case runs, so that one difference does not hide the next. */
    static void all(String group, List<Map<String, Object>> cases, Case run) {
        Map<String, Integer> guards = new TreeMap<>();
        int passed = 0;
        for (Map<String, Object> one : cases) {
            try {
                run.run(one);
                passed++;
                if (one.get("guards") != null) guards.merge(text(one, "guards"), 1, Integer::sum);
                check(one.get("guards") == null || Arrays.asList(GUARDS).contains(text(one, "guards")), "a new kind of guard");
            } catch (Exception | AssertionError differs) {
                String why = String.valueOf(differs);
                FAILED.add(group + " / " + one.get("name") + ": " + why.substring(0, Math.min(700, why.length())));
            }
        }
        COUNTS.append(' ').append(group).append(' ').append(passed).append('/').append(cases.size()).append(guards.isEmpty() ? "" : " " + guards).append(';');
    }

    private static void keysAndEntries() {
        for (Map.Entry<String, Object> one : cast(file.get("keys")).entrySet()) {
            Map<String, Object> key = cast(one.getValue());
            equal(key.get("pub"), Crypto.b64url(Crypto.ed25519Public(seed(one.getKey()))), "the key of a seed");
            equal(key.get("fp"), Whom.fingerprintOf(text(key, "pub")), "its fingerprint");
        }
        for (int at = 0; at < VALUES.size(); at++) equal(IDS.get(at), Line.entryId(entry(at)), "the id of entry " + at);
    }

    // ------------------------------------------------------------------ messages

    /** The turns have stopped. The only possible answer is to this same signed removal, once. */
    private static void lastNotice(boolean queued) {
        Phone office = new Phone();
        holds(office, "A", entries(Arrays.asList(0.0, 1.0)), office.clock - Phone.DAY);
        office.speak();
        Entry removal = office.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList()).entry;
        List<Object> sent = new ArrayList<>();
        List<Runnable> turns = new ArrayList<>();
        int[] paid = { 0 };
        Line line = new Line(pub("A"), new Line.Channel() {
            @Override public void send(Map<String, Object> message) { sent.add(message); }
            @Override public void close() { throw new AssertionError("the other side closes this line"); }
        }, null, new Patience.Purse() { // no speaker, list or notes to consult
            @Override public boolean may() { throw new AssertionError("no signatures to check"); }
            @Override public boolean spend(Patience.Cost cost) {
                check(cost == Patience.Cost.MESSAGE, "nothing but the message");
                return ++paid[0] <= 7;
            }
        }, turns::add);
        if (!queued) { line.removed(removal); line.tell(); }
        Map<String, Object> wrong = removal.map();
        wrong.put("sig", ANY_SIG);
        Map<String, Object> more = removal.map();
        more.put("extra", true);
        line.gets(null);
        line.gets(Json.map("t", "list", "notice", Json.map("removal", removal.map())));
        line.gets(Json.map("t", "notice", "notice", false));
        line.gets(Json.map("t", "notice", "notice", Json.map("removal", wrong)));
        line.gets(Json.map("t", "notice", "notice", Json.map("removal", more)));
        check(sent.isEmpty(), "no other message or removal counts");
        Map<String, Object> notice = Json.map("t", "notice", "v", 1, "notice", Json.map("removal", removal.map()));
        line.gets(notice);
        if (queued) {
            check(sent.isEmpty(), "still waiting");
            line.removed(removal);
        }
        check(line.last && sent.equals(Collections.singletonList(Json.map("t", "heard", "v", 1))), "just the receipt");
        line.gets(notice);
        line.tell();
        equal(queued ? 6 : 0, turns.size(), "no more turns");
        for (Runnable turn : turns) turn.run();
        equal(7, paid[0], "each message paid for once");
        equal(1, sent.size(), "one answer in all");
    }

    private static void pingChecks() {
        Map<String, Object> ping = Json.map("t", "ping", "v", 1, "n", "test", "h", "different");
        Talk stranger = new Talk("X");
        stranger.line.gets(ping);
        check(stranger.says.isEmpty(), "a stranger gets neither list nor pong");

        Talk talk = new Talk("B");
        Map<String, Object> before = talk.beside();
        for (String kind : Arrays.asList("pong", "answer", "echo")) {
            talk.line.gets(Json.map("t", kind, "v", 1, "n", "test", "h", "different"));
        }
        check(talk.open && talk.says.isEmpty() && !talk.changed, "unasked answers and unknown kinds leave the line alone");
        equal(before, talk.beside(), "no word about what the other device knows");
        talk.waits = true;
        talk.line.gets(ping);
        talk.phone.speaker.remove(talk.peer, Collections.emptyList(), Collections.emptyList());
        talk.lying.remove(0).run();
        check(talk.says.isEmpty(), "the device went out before its turn: neither list nor pong");

        Talk cut = new Talk("B");
        cut.afterList = () -> cut.phone.speaker.remove(cut.peer, Collections.emptyList(), Collections.emptyList());
        cut.line.gets(ping);
        equal(1, cut.says.size(), "no pong after removal during the list");
        equal("list", cast(cut.says.get(0)).get("t"), "the list went while both were in");

        Talk busy = new Talk("B");
        int left = Patience.CALM;
        do {
            busy.line.gets(ping);
            left -= Patience.OPENING.messages;
            equal(left > 0, busy.open, "asking for the whole list costs as much as opening a line");
        } while (left > 0);
    }

    /** The case's device, with one line at a time. */
    private static final class Talk implements Line.Around, Line.Channel {
        final Phone phone = new Phone();
        final Notes notes = new Notes(phone.disk);
        final Patience patience = new Patience(() -> phone.clock);
        final Notes.Card card;
        final String peer;
        final List<Object> says = new ArrayList<>();
        /** What came in while its turn had not come. */
        final List<Runnable> lying = new ArrayList<>();
        Runnable afterList;
        boolean waits;
        Line line;
        boolean open;
        boolean changed;

        Talk(String other) {
            card = new Notes.Card("Phone", Notes.Card.PHONE);
            peer = pub(other);
            holds(phone, "A", entries(Arrays.asList(0.0, 1.0)), phone.clock - Phone.DAY);
            phone.speak();
            begin();
        }

        Talk(Map<String, Object> one) {
            card = Notes.Card.of(one.get("card"));
            peer = pub(text(one, "peer"));
            holds(phone, text(one, "me"), entries(one.get("holds")), number(file, "begin") - Phone.DAY);
            phone.clock = number(file, "begin");
            phone.speak();
            Map<String, Object> beside = cast(one.get("beside"));
            notes.change(kept -> {
                for (Map.Entry<String, Object> row : cast(beside.get("cards")).entrySet()) {
                    Notes.Card its = Notes.Card.of(row.getValue());
                    kept.cards.put(pub(row.getKey()), Boolean.TRUE.equals(cast(row.getValue()).get("own")) ? its.itsOwn() : its);
                }
                for (Map.Entry<String, Object> row : cast(beside.get("agents")).entrySet()) kept.agents.put(row.getKey(), (String) row.getValue());
                for (Map.Entry<String, Object> row : cast(beside.get("heard")).entrySet()) kept.heard.put(pub(row.getKey()), ((Double) row.getValue()).longValue());
                for (Map.Entry<String, Object> row : cast(beside.get("told")).entrySet()) kept.told.put(pub(row.getKey()), ((Double) row.getValue()).longValue());
                for (Map.Entry<String, Object> row : cast(beside.get("knows")).entrySet()) kept.knows.put(row.getKey(), pubs(row.getValue()));
            });
            begin();
        }

        private boolean out() { return !phone.store.look().list.standing().in.contains(peer); }

        void begin() {
            open = true;
            line = new Line(peer, this, new Line.Deps(phone.store, phone.speaker, notes, () -> phone.clock, this), new Patience.Purse() {
                @Override public boolean may() { return patience.may(peer, out()); }
                @Override public boolean spend(Patience.Cost cost) { return patience.spend(peer, out(), cost); }
            }, work -> { if (waits) lying.add(work); else work.run(); });
        }

        @Override public Notes.Card card() { return card; }
        @Override public void changed() { changed = true; }
        @Override public void noted() {}
        @Override public void send(Map<String, Object> message) {
            says.add(Json.parse(Json.write(message)));
            if (afterList != null && "list".equals(message.get("t"))) afterList.run();
        }
        @Override public void close() { open = false; }

        /** What the device has noted, by the names of the file. */
        Map<String, Object> beside() {
            Notes.Kept kept = notes.read();
            Map<String, Object> cards = new LinkedHashMap<>();
            for (Map.Entry<String, Notes.Card> row : kept.cards.entrySet()) {
                Map<String, Object> its = row.getValue().map();
                if (row.getValue().own) its.put("own", true);
                cards.put(NAMES.get(row.getKey()), its);
            }
            Map<String, Object> knows = new LinkedHashMap<>();
            for (Map.Entry<String, List<String>> row : kept.knows.entrySet()) knows.put(row.getKey(), names(row.getValue()));
            return cast(Json.parse(Json.write(Json.map("cards", cards, "agents", kept.agents, "heard", named(kept.heard), "told", named(kept.told), "knows", knows))));
        }
    }

    private static void messages(Map<String, Object> one) {
        Talk talk = new Talk(one);
        int at = 0;
        for (Map<String, Object> step : rows(one, "steps")) {
            String where = "step " + ++at;
            known(step, "at", "line", "tell", "gets", "waits", "turn", "says", "open", "changed");
            talk.phone.clock = number(step, "at");
            talk.says.clear();
            talk.changed = false;
            if ("new".equals(step.get("line"))) talk.begin();
            if (step.get("tell") != null) talk.line.tell();
            talk.waits = Boolean.TRUE.equals(step.get("waits"));
            if (step.get("gets") != null) talk.line.gets(Json.parse(whole(text(step, "gets"))));
            if (Boolean.TRUE.equals(step.get("turn"))) {
                for (Runnable work : talk.lying) work.run();
                talk.lying.clear();
            }
            List<Object> wanted = new ArrayList<>();
            for (Object says : (List<?>) step.get("says")) wanted.add(Json.parse(whole((String) says)));
            equal(wanted, talk.says, where + " says");
            equal(step.get("open"), talk.open, where + " open");
            equal(step.get("changed"), talk.changed, where + " changed");
        }
        Map<String, Object> then = cast(one.get("then"));
        Look look = talk.phone.store.look();
        equal(then.get("is"), look.is.name().toLowerCase(java.util.Locale.ROOT), "it is");
        List<Object> holds = new ArrayList<>();
        for (Entry entry : look.list.entries) holds.add((double) IDS.indexOf(Line.entryId(entry)));
        equal(then.get("holds"), holds, "it holds");
        Map<String, Object> noted = talk.beside();
        for (String field : noted.keySet()) equal(then.get(field), noted.get(field), "noted " + field);
    }

    /** A step says nothing this test does not know: a new field would otherwise be passed over in silence. */
    static void known(Map<String, Object> step, String... fields) {
        for (String field : step.keySet()) check(Arrays.asList(fields).contains(field), "a field nobody reads here: " + field);
    }

    /** `phone` is in with the key of `me` and holds `list`, each entry since `seen`. */
    static void holds(Phone phone, String me, List<Entry> list, long seen) { holds(phone, seed(me), list, seen); }

    static void holds(Phone phone, byte[] seed, List<Entry> list, long seen) {
        byte[] sealed;
        try { sealed = phone.seal.seal(seed.clone()); } catch (Exception never) { throw new AssertionError(never); }
        KeyRow row = new KeyRow(Crypto.b64url(Crypto.ed25519Public(seed)), sealed, phone.seal.id(), null, null, null);
        new PersonRecord(phone.disk, Signatures::fits).change((here, write) -> {
            write.now(row.in(list.get(0).root));
            write.keep(DeviceList.restored(list), entry -> new Snapshot.Seen(seen, false));
            return null;
        });
    }

    // ------------------------------------------------------------------ patience, whom, find, near

    private static void patience(Map<String, Object> one) {
        long[] clock = { number(file, "begin") };
        Patience it = new Patience(() -> clock[0]);
        int at = 0;
        for (Map<String, Object> step : rows(one, "steps")) {
            String where = "step " + ++at;
            known(step, "at", "of", "out", "may", "spend", "times", "open", "wait");
            clock[0] = number(step, "at");
            String of = text(step, "of");
            boolean out = Boolean.TRUE.equals(step.get("out"));
            if (step.get("may") != null) { equal(step.get("may"), it.may(of, out), where + " may"); continue; }
            if (step.get("spend") != null) {
                Map<String, Object> spend = cast(step.get("spend"));
                String how = (String) spend.get("how");
                Patience.Cost cost = new Patience.Cost((int) Json.num(spend, "messages", 1), (int) Json.num(spend, "useless", 0),
                        how == null ? null : Patience.How.valueOf(how.toUpperCase(java.util.Locale.ROOT)));
                boolean open = true;
                for (long times = Json.num(step, "times", 1); times > 0; times--) open &= it.spend(of, out, cost);
                equal(step.get("open"), open, where + " open");
            }
            equal(number(step, "wait"), it.left(of, out), where + " wait");
        }
    }

    private static void whom(Map<String, Object> one) {
        String me = pub(text(one, "me"));
        List<Entry> list = new ArrayList<>();
        Map<String, Snapshot.Seen> days = new LinkedHashMap<>();
        List<?> seen = (List<?>) one.get("seen");
        for (Object at : (List<?>) one.get("list")) {
            Entry entry = sketch((String) ((List<?>) file.get("sketches")).get(((Double) at).intValue()));
            days.put(entry.id(), new Snapshot.Seen(((Double) seen.get(list.size())).longValue(), false));
            list.add(entry);
        }
        String root = list.get(0).root;
        DeviceList held = DeviceList.restored(list);
        KeyRow row = new KeyRow(me, new byte[] { 1 }, "test", root, null, null);
        Look look = Look.of(new Snapshot(row, null, Collections.singletonMap(root, new Snapshot.Kept(held, days))));
        Notes.Kept kept = new Notes.Kept();
        for (Object told : (List<?>) one.get("told")) kept.told.put(pub((String) told), 1L);
        if (one.get("knows") != null) kept.knows.put(Line.entryId(Whom.leaveOf(held, me)), pubs(one.get("knows")));
        Whom whom = Whom.of(look, kept, number(one, "at"));
        List<String> pins = new ArrayList<>();
        for (Whom.Pin pin : whom.pins) pins.add(NAMES.get(pin.pub));
        equal(one.get("pins"), pins, "pins");
        equal(one.get("next") == null ? 0L : number(one, "next"), whom.next, "next");
    }

    private static void find(Map<String, Object> one) {
        Found found = Found.in(Json.object(text(one, "reply")), text(one, "digits"), Signatures::fits);
        List<Object> is = found == null ? null : new ArrayList<>();
        if (found != null) for (Found.Device device : found.devices) is.add(Json.map("of", NAMES.get(device.pub), "box", device.box, "links", (double) device.proof.links.size()));
        equal(one.get("is"), is, "found");
    }

    /** What the device says on its network, word for word; when it says it belongs to the connections. */
    private static void nearWords(Map<String, Object> one) {
        String fp = Whom.fingerprintOf(pub(text(one, "me")));
        for (Map<String, Object> event : rows(one, "events")) {
            if (event.get("then") == null) continue;
            for (Map<String, Object> then : rows(event, "then")) {
                if (then.get("says") == null) continue;
                byte[] said = Crypto.utf8(text(then, "says"));
                NearWords words = NearWords.in(said, said.length);
                check(words != null, "it can be read");
                equal(fp, words.from(text(one, "long"), Arrays.asList(Whom.fingerprintOf(People.pub("somebody")), fp)), "it is from this device");
                equal(null, words.from(text(one, "long"), Collections.singletonList(Whom.fingerprintOf(People.pub("somebody")))), "and from no other");
                equal(Json.parse(text(then, "says")), Json.parse(new String(NearWords.say(words.answers, words.nonce, words.port, text(one, "long"), fp), StandardCharsets.UTF_8)), "the words");
            }
        }
    }

    // ------------------------------------------------------------------ reading the file

    /** The person of every sketch; the file names no key for it, since only who came and went counts there. */
    private static final String PERSON = People.pub("R");

    /** 'R:A', 'A+B', 'A-B,C/D' and 'A!' as entries of the person R. */
    private static Entry sketch(String text) {
        Map<String, Object> value;
        if (text.contains(":")) value = Json.map("t", "open", "root", PERSON, "key", pub(text.substring(text.indexOf(':') + 1)), "yes", ANY_SIG, "sig", ANY_SIG);
        else if (text.endsWith("!")) value = Json.map("t", "leave", "root", PERSON, "by", pub(text.substring(0, text.length() - 1)), "sig", ANY_SIG);
        else if (text.contains("+")) {
            String[] two = text.split("\\+");
            value = Json.map("t", "add", "root", PERSON, "by", pub(two[0]), "key", pub(two[1]), "join", "AAAAAAAAAAAAAAAAAAAAAA", "yes", ANY_SIG, "sig", ANY_SIG);
        } else {
            String[] two = text.split("-");
            String[] parts = two[1].split("/");
            value = Json.map("t", "remove", "root", PERSON, "by", pub(two[0]), "out", listed(parts[0]), "stay", listed(parts.length > 1 ? parts[1] : ""), "sig", ANY_SIG);
        }
        Entry entry = Entry.in(value);
        if (entry == null) throw new AssertionError("no such sketch: " + text);
        return entry;
    }

    private static List<String> listed(String names) {
        List<String> keys = new ArrayList<>();
        for (String name : names.split(",")) if (!name.isEmpty()) keys.add(pub(name));
        Collections.sort(keys);
        return keys;
    }

    /** `text` with the entries in the place of their numbers. */
    private static String whole(String text) {
        StringBuffer out = new StringBuffer();
        for (Matcher at = NUMBERED.matcher(text); ; ) {
            if (!at.find()) { at.appendTail(out); return out.toString(); }
            at.appendReplacement(out, Matcher.quoteReplacement(Json.write(VALUES.get(Integer.parseInt(at.group(1))))));
        }
    }

    static Entry entry(int at) {
        Entry entry = Entry.ok(VALUES.get(at), Signatures::fits);
        if (entry == null) throw new AssertionError("entry " + at + " does not hold");
        return entry;
    }

    static List<Entry> entries(Object numbers) {
        List<Entry> some = new ArrayList<>();
        for (Object at : (List<?>) numbers) some.add(entry(((Double) at).intValue()));
        return some;
    }

    static byte[] seed(String name) {
        String hex = text(cast(cast(file.get("keys")).get(name)), "seed");
        byte[] seed = new byte[hex.length() / 2];
        for (int i = 0; i < seed.length; i++) seed[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return seed;
    }

    static String pub(String name) {
        String pub = PUBS.get(name);
        if (pub == null) throw new AssertionError("no key called " + name);
        return pub;
    }

    private static List<String> pubs(Object names) {
        List<String> pubs = new ArrayList<>();
        for (Object name : (List<?>) names) pubs.add(pub((String) name));
        return pubs;
    }

    private static List<String> names(List<String> pubs) {
        List<String> names = new ArrayList<>();
        for (String pub : pubs) names.add(NAMES.get(pub));
        return names;
    }

    private static Map<String, Object> named(Map<String, Long> times) {
        Map<String, Object> named = new LinkedHashMap<>();
        for (Map.Entry<String, Long> row : times.entrySet()) named.put(NAMES.get(row.getKey()), row.getValue());
        return named;
    }

    static String text(Map<String, Object> from, String field) { return (String) from.get(field); }
    static long number(Map<String, Object> from, String field) { return ((Double) from.get(field)).longValue(); }

    @SuppressWarnings("unchecked")
    static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> rows(Map<String, Object> from, String field) { return (List<Map<String, Object>>) from.get(field); }
}
