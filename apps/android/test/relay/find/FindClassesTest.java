// Owns: every value of apps/desktop/test/link-vectors/find-v1.json and row-v1.json through the app's own classes (relay/find), and
// BIP-340's vectors for the envelope. relay/FindVectorsTest computes the same values with code of its own, as the second opinion.
// Not here: proof-v2.json (relay/PairingVectorsTest), the network (FindTest, PairingTest).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.person.DeviceList;
import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.person.Signatures;
import com.teydralab.autark.android.relay.Crypto;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;

public final class FindClassesTest {
    private static int assertions;
    private static final List<String> WRONG = new ArrayList<>();

    public static void main(String[] args) throws Exception {
        Map<String, Object> find = vectors("find-v1.json"), row = vectors("row-v1.json");
        List<Object> each = list(at(find, "devices"), "each");
        devices(at(find, "devices"), each);
        for (Object value : list(find, "roots")) root(of(value), each);
        qr(at(find, "qr"));
        topics(at(find, "topics"), at(find, "order"));
        seal(at(find, "seal"));
        messages(at(find, "messages"), (Long) find.get("now"), Roots.derive(bytes(at(find, "topics"), "root"), "seal"));
        words(at(find, "words"));
        places(at(find, "places"));
        for (Object value : list(find, "sdp")) {
            Map<String, Object> one = of(value);
            same("sdp: " + one.get("why"), one.get("out"), SdpCheck.check(one.get("in"), one.get("op").equals("offer"), ((Long) one.get("try")).intValue()));
        }
        company(at(row, "company"));
        own(at(row, "own"));
        friend(at(row, "friend"));
        envelope();
        for (String wrong : WRONG) System.out.println(wrong);
        if (!WRONG.isEmpty()) throw new AssertionError(WRONG.size() + " of " + assertions + " are wrong");
        System.out.println("The app's classes for finding each other without a server, against the desktop's vectors: " + assertions + " assertions");
    }

    private static void devices(Map<String, Object> devices, List<Object> each) {
        for (Object value : each) {
            byte[] key = bytes(of(value), "key");
            same("find public", of(value).get("findPublic"), Strict.hex(Roots.findPublic(key)));
            same("place", of(value).get("fingerprint"), Strict.hex(Roots.place(key)));
            same("key in letters", of(value).get("keyB64url"), Strict.b64url(key));
        }
        for (Object value : list(devices, "odd")) same("odd key: " + of(value).get("why"), of(value).get("findPublic"), Strict.hex(Roots.findPublic(bytes(of(value), "key"))));
        for (Object key : list(devices, "noRoot")) {
            boolean refused = false;
            try { Roots.pair(bytes(of(each.get(0)), "seed"), unhex((String) key)); } catch (RuntimeException error) { refused = true; }
            same("no root for " + key, true, refused);
        }
    }

    private static void root(Map<String, Object> one, List<Object> each) {
        Map<String, Object> from = at(one, "from");
        String kind = (String) one.get("kind");
        byte[] root = bytes(one, "root"), place = bytes(one, "place");
        if (kind.equals("pair")) {
            Map<String, Object> mine = of(each.get(number(list(from, "devices").get(0)))), theirs = of(each.get(number(list(from, "devices").get(1))));
            same("pair", one.get("root"), Strict.hex(Roots.pair(bytes(mine, "seed"), bytes(theirs, "key"))));
            same("pair from the other side", one.get("root"), Strict.hex(Roots.pair(bytes(theirs, "seed"), bytes(mine, "key"))));
            same("pair's place", one.get("place"), Strict.hex(Roots.place(bytes(from.get("listener").equals(0L) ? mine : theirs, "key"))));
        } else if (kind.equals("door")) {
            byte[] key = bytes(of(each.get(number(from.get("listener")))), "key");
            same("door", one.get("root"), Strict.hex(Roots.door(key)));
            same("door's place", one.get("place"), Strict.hex(Roots.place(key)));
        } else if (!kind.equals("link")) { // the root of a friend's link is made by nobody here yet
            Roots.Meeting meeting = kind.equals("number") ? Roots.number((String) from.get("digits"), from.get("whose").equals("company"))
                : kind.equals("qr") ? Roots.qr(bytes(from, "value")) : kind.equals("code") ? Roots.code((String) from.get("last43"))
                : Roots.talk(bytes(from, "replySeed"), bytes(from, "answerKey"), bytes(from, "q"), new Roots.Meeting(root, place));
            same(kind, one.get("root"), Strict.hex(meeting.root));
            same(kind + "'s place", one.get("place"), Strict.hex(meeting.place));
            if (kind.equals("talk")) same("talk from the other side", one.get("root"), Strict.hex(Roots.talk(bytes(from, "answerSeed"), bytes(from, "replyKey"), bytes(from, "q"), meeting).root));
        }
        for (String name : new String[] {"topic", "seal"}) same(kind + ": " + name + " key", at(one, "keys").get(name), Strict.hex(Roots.derive(root, name)));
        same(kind + ": topic", one.get("topic"), Roots.topic(Roots.derive(root, "topic"), 499583));
        same(kind + ": order", one.get("order"), Roots.order(place, sorted(list(one, "order"))));
    }

    private static void qr(Map<String, Object> qr) {
        for (Object value : list(qr, "good")) {
            Map<String, Object> one = of(value);
            String text = (String) one.get("text");
            same("QR written", text, new Qr((String) one.get("want"), bytes(one, "fingerprint"), bytes(one, "value"), texts(list(one, "at"))).text());
            Qr read = Qr.read(text);
            same("QR read", one.get("want") + " " + one.get("fingerprint") + " " + one.get("value") + " " + one.get("at"),
                read == null ? null : read.want + " " + Strict.hex(read.fingerprint) + " " + Strict.hex(read.value) + " " + read.at);
        }
        for (Object value : list(qr, "also")) same("QR: " + of(value).get("why"), of(value).get("as"), Qr.read((String) of(value).get("text")).text());
        for (Object value : list(qr, "bad")) same("no QR: " + of(value).get("why"), true, Qr.read((String) of(value).get("text")) == null);
    }

    private static void topics(Map<String, Object> topics, Map<String, Object> order) {
        byte[] key = Roots.derive(bytes(topics, "root"), "topic");
        for (Object value : list(topics, "at")) {
            Map<String, Object> one = of(value);
            long hour = Roots.hour((Long) one.get("ts"));
            same("hour", one.get("hour"), hour);
            same("topic", one.get("topic"), Roots.topic(key, hour));
            same("listener's topics", one.get("listener"), Arrays.asList(Roots.topic(key, hour - 1), Roots.topic(key, hour), Roots.topic(key, hour + 1)));
        }
        same("order", order.get("order"), Roots.order(bytes(order, "place"), sorted(list(order, "order"))));
    }

    private static void seal(Map<String, Object> seal) {
        byte[] one = new byte[32], two = new byte[32], iv = bytes(seal, "iv");
        Arrays.fill(one, (byte) 1);
        Arrays.fill(two, (byte) 2);
        byte[] key = Roots.derive(Roots.pair(one, Crypto.ed25519Public(two)), "seal");
        same("seal key", seal.get("key"), Strict.hex(key));
        same("most JSON", seal.get("mostJson"), (long) Roots.MAX_JSON);
        List<Object> sizes = new ArrayList<>();
        for (int size : Roots.SIZES) sizes.add((long) size);
        List<Object> wanted = new ArrayList<>();
        for (Object value : list(seal, "sizes")) wanted.add(of(value).get("size"));
        same("sizes", wanted, sizes);
        for (Object value : list(seal, "lengths")) {
            Map<String, Object> length = of(value);
            byte[] json = new byte[number(length.get("length"))];
            Arrays.fill(json, (byte) ((String) seal.get("fill")).charAt(0));
            String content = Roots.seal(key, json, iv);
            same("letters of " + json.length, length.get("characters"), (long) content.length());
            same("hash of " + json.length, length.get("sha256"), Strict.hex(Crypto.sha256(Strict.utf8(content))));
            same("opened " + json.length, Strict.hex(json), hexOrNull(Roots.open(key, content)));
        }
        Map<String, Object> whole = at(seal, "whole");
        String content = (String) whole.get("content");
        same("sealed", content, Roots.seal(key, Strict.utf8((String) whole.get("json")), iv));
        same("opened", whole.get("json"), new String(Roots.open(key, content), StandardCharsets.UTF_8));
        for (Object value : list(seal, "closed")) same("closed: " + of(value).get("why"), null, hexOrNull(Roots.open(key, (String) of(value).get("content"))));
        byte[] raw = Strict.b64(content);
        for (int i = 0; i < raw.length; i++) {
            raw[i] ^= 1;
            same("sealed, byte " + i + " changed", null, hexOrNull(Roots.open(key, Strict.b64(raw))));
            raw[i] ^= 1;
        }
    }

    private static void messages(Map<String, Object> messages, long now, byte[] sealKey) {
        for (Object value : list(messages, "largest")) {
            Map<String, Object> one = of(value);
            byte[] json = Strict.utf8((String) one.get("json"));
            Messages.Read read = Messages.read(json, now);
            same("largest, bytes: " + one.get("name"), one.get("bytes"), (long) json.length);
            same("largest, read: " + one.get("name"), null, read.refused);
            same("largest, written: " + one.get("name"), one.get("json"), written(Messages.write(mixed(of(Strict.read((String) one.get("json")))))));
            same("largest, sealed: " + one.get("name"), one.get("content"), Roots.seal(sealKey, json, bytes(one, "iv")));
            same("largest, letters: " + one.get("name"), one.get("characters"), (long) ((String) one.get("content")).length());
        }
        for (Object value : list(messages, "ways")) {
            Map<String, Object> one = of(value);
            Messages.Read read = Messages.read(Strict.utf8((String) one.get("json")), (Long) one.get("now"));
            same("read: " + one.get("why"), null, read.refused);
            if (one.get("written") != null) same("written: " + one.get("why"), one.get("written"), written(Messages.write(read.message)));
        }
        for (Object value : list(messages, "refused")) {
            Map<String, Object> one = of(value);
            same("refused: " + one.get("why"), one.get("refused"), Messages.read(Strict.utf8((String) one.get("json")), (Long) one.get("now")).refused);
        }
    }

    private static void words(Map<String, Object> words) {
        for (Object value : list(words, "good")) {
            byte[] json = Strict.utf8((String) of(value).get("json"));
            same("word, bytes", of(value).get("bytes"), (long) json.length);
            same("word: " + of(value).get("json"), true, Messages.readWord(json) != null);
        }
        for (Object value : list(words, "bad")) same("bad word: " + of(value).get("why"), true, Messages.readWord(Strict.utf8((String) of(value).get("json"))) == null);
        for (Object value : list(words, "ways")) {
            Map<String, Object> word = Messages.readWord(Strict.utf8((String) of(value).get("json")));
            same("word, written: " + of(value).get("why"), of(value).get("written"), word == null ? null : written(Messages.writeWord(word)));
        }
        Map<String, Object> cut = at(words, "cut");
        same("pieces", Strict.write(cut.get("pieces")), Strict.write(Messages.cut(Strict.utf8((String) cut.get("json")), (String) cut.get("doc"))));
    }

    private static void places(Map<String, Object> places) {
        for (Object value : list(places, "good")) same("place " + value, true, Places.place((String) value) != 0);
        for (Object value : list(places, "bad")) same("bad place " + value, true, !(value instanceof String) || Places.place((String) value) == 0);
        for (Object value : list(at(places, "turn"), "good")) same("turn " + value, true, Places.turn((String) value) != 0);
        for (Object value : list(at(places, "turn"), "bad")) same("bad turn " + value, true, !(value instanceof String) || Places.turn((String) value) == 0);
    }

    // ------------------------------------------------------------------ row-v1.json

    private static void company(Map<String, Object> all) {
        Rows.Company held = held(at(all, "list"));
        for (Object value : list(all, "cases")) {
            Map<String, Object> one = of(value);
            Rows.Verdict verdict = Rows.company(held, (String) one.get("key"), list(one, "rows"));
            same("row: " + one.get("why"), one.get("no"), verdict.no);
            if (one.containsKey("no")) continue;
            List<Object> takes = new ArrayList<>();
            for (Map<String, Object> row : verdict.rows == null ? Collections.<Map<String, Object>>emptyList() : verdict.rows) takes.add(at(row, "device").get("key"));
            same("row takes: " + one.get("why"), one.get("takes"), takes);
            // One changed bit in what counts, and it is a no; the rows before those that count are not looked at beyond their form.
            for (List<Object> changed : changed(list(one, "rows"))) same("row, one bit changed: " + one.get("why"), true, Rows.company(held, (String) one.get("key"), changed).no != null);
        }
    }

    private static Rows.Company held(Map<String, Object> list) {
        Rows.Company held = new Rows.Company((Long) list.get("me"));
        for (Object value : list(list, "users")) held.user((Long) of(value).get("n"), (String) of(value).get("ref"), (String) of(value).get("kind"), (String) of(value).get("role"), (String) of(value).get("status"));
        for (Object value : list(list, "devices")) held.device((String) of(value).get("key"), (String) of(value).get("ref"), (Long) of(value).get("user"), Boolean.TRUE.equals(of(value).get("removed")));
        for (Object key : list(list, "out")) held.out((String) key);
        return held;
    }

    private static void own(Map<String, Object> all) {
        DeviceList held = deviceList(list(all, "held"));
        for (Object value : list(all, "cases")) {
            Map<String, Object> one = of(value);
            Rows.Verdict verdict = Rows.own(held, (String) one.get("key"), list(one, "rows"));
            same("own: " + one.get("why"), one.get("no"), verdict.no);
            if (one.containsKey("no")) continue;
            same("own takes: " + one.get("why"), new ArrayList<>(new TreeSet<>(texts(list(one, "in")))), verdict.list == null ? null : new ArrayList<>(new TreeSet<>(verdict.list.standing().in)));
            for (List<Object> changed : changed(list(one, "rows"))) same("own, one bit changed: " + one.get("why"), true, Rows.own(held, (String) one.get("key"), changed).no != null);
        }
    }

    private static void friend(Map<String, Object> all) {
        DeviceList held = deviceList(list(all, "held"));
        for (Object value : list(all, "cases")) {
            Map<String, Object> one = of(value);
            Rows.Verdict verdict = Rows.friend(held, (String) one.get("key"), list(one, "rows"));
            same("friend: " + one.get("why"), one.get("no"), verdict.no);
            if (one.containsKey("no")) continue;
            same("friend is: " + one.get("why"), one.get("friend"), verdict.friend);
            for (List<Object> changed : changed(list(one, "rows"))) same("friend, one bit changed: " + one.get("why"), true, Rows.friend(held, (String) one.get("key"), changed).no != null);
        }
    }

    private static DeviceList deviceList(List<Object> held) {
        List<Entry> entries = new ArrayList<>();
        for (Object value : held) entries.add(Entry.ok(value, Signatures::fits));
        return DeviceList.restored(entries);
    }

    /** These rows with one bit changed in one key or signature, each once. */
    private static List<List<Object>> changed(List<Object> rows) {
        List<List<Object>> out = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) for (Object changed : changedIn(rows.get(i))) {
            List<Object> copy = new ArrayList<>(rows);
            copy.set(i, changed);
            out.add(copy);
        }
        return out;
    }

    private static List<Object> changedIn(Object value) {
        List<Object> out = new ArrayList<>();
        if (value instanceof String) {
            byte[] raw = Strict.b64url(value, 32, 64);
            if (raw == null || raw.length != 32 && raw.length != 64) return out;
            raw[raw.length / 2] ^= 1;
            out.add(Strict.b64url(raw));
        } else if (value instanceof Map) for (Map.Entry<String, Object> field : of(value).entrySet()) for (Object changed : changedIn(field.getValue())) {
            Map<String, Object> copy = new LinkedHashMap<>(of(value));
            copy.put(field.getKey(), changed);
            out.add(copy);
        }
        return out;
    }

    // ------------------------------------------------------------------ the envelope

    private static void envelope() {
        String[][] vectors = { // secret, public key, random bytes, message, signature: BIP-340's own test vectors 0 and 1
            {"0000000000000000000000000000000000000000000000000000000000000003", "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9", "0000000000000000000000000000000000000000000000000000000000000000",
                "0000000000000000000000000000000000000000000000000000000000000000", "e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0"},
            {"b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef", "dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659", "0000000000000000000000000000000000000000000000000000000000000001",
                "243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89", "6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a"}};
        for (String[] one : vectors) {
            same("BIP-340 public key", one[1], Strict.hex(Event.publicKey(unhex(one[0]))));
            same("BIP-340 signature", one[4], Strict.hex(Event.sign(unhex(one[3]), unhex(one[0]), unhex(one[2]))));
        }
        String topic = String.join("", Collections.nCopies(64, "a"));
        Event event = Event.of(topic, "AAAA", 1767000000L);
        Map<String, Object> read = of(Strict.list(Strict.read(event.text)).get(1));
        same("event id", event.id, Strict.hex(Crypto.sha256(Strict.utf8(Strict.write(Arrays.asList(0L, read.get("pubkey"), read.get("created_at"), read.get("kind"), read.get("tags"), read.get("content")))))));
        same("event tag", "[[\"p\",\"" + topic + "\"]]", Strict.write(read.get("tags")));
        same("a new sender each time", false, read.get("pubkey").equals(of(Strict.list(Strict.read(Event.of(topic, "AAAA", 1767000000L).text)).get(1)).get("pubkey")));
    }

    // ------------------------------------------------------------------ helpers

    private static Map<String, Object> vectors(String name) throws Exception {
        Path root = Paths.get(System.getProperty("autark.android", "."));
        return Strict.object(Files.readAllBytes(root.resolve("../desktop/test/link-vectors/" + name)));
    }

    /** The same fields in another order: writing must bring them into ours. */
    private static Map<String, Object> mixed(Map<String, Object> value) {
        List<String> names = new ArrayList<>(value.keySet());
        Collections.reverse(names);
        Map<String, Object> out = new LinkedHashMap<>();
        for (String name : names) out.put(name, value.get(name) instanceof Map ? mixed(of(value.get(name))) : value.get(name));
        return out;
    }

    private static List<String> sorted(List<Object> hosts) {
        List<String> out = texts(hosts);
        Collections.sort(out);
        return out;
    }

    private static List<String> texts(List<Object> list) {
        List<String> out = new ArrayList<>();
        for (Object value : list) out.add((String) value);
        return out;
    }

    private static String written(byte[] json) { return json == null ? null : new String(json, StandardCharsets.UTF_8); }
    private static String hexOrNull(byte[] bytes) { return bytes == null ? null : Strict.hex(bytes); }
    private static int number(Object value) { return ((Long) value).intValue(); }
    private static Map<String, Object> of(Object value) { return Strict.object(value); }
    private static Map<String, Object> at(Map<String, Object> from, String name) { return of(from.get(name)); }
    private static List<Object> list(Map<String, Object> from, String name) { return Strict.list(from.get(name)); }
    private static byte[] bytes(Map<String, Object> from, String name) { return unhex((String) from.get(name)); }

    private static byte[] unhex(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void same(String what, Object wanted, Object got) {
        assertions++;
        if (Objects.equals(wanted, got)) return;
        String line = what + ": wanted " + wanted + ", got " + got;
        WRONG.add(line.length() > 400 ? line.substring(0, 400) + "…" : line);
    }
}
