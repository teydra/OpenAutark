// Owns: the form of what stands inside the seal (29.12.2026), as the PC's shared/link/find/messages.ts: the messages two devices
// exchange over public relays (hello offer answer meet ask take say got old) and the words cut into them. One table drives writing and
// reading, so nothing goes out that our own reader would drop. Strict about what it knows (a field of the wrong form, or null in place
// of an absent one, drops the message), open about what it does not know (other fields are left out).
// Vectors: apps/desktop/test/link-vectors/find-v1.json.
// Never: a repeated `m`, the reader's own `f`, which `n` or `re` is awaited, who may say something under which root, or whether a
// signature holds (Pair, Finder, Rows).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.person.Keys;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import java.util.function.ToIntFunction;
import java.util.regex.Pattern;

final class Messages {
    static final int VERSION = 1;
    /** Seconds a message's `ts` may be away from the reader's clock. */
    static final int MAX_AWAY = 120;
    /** Characters of an SDP as it stands in the JSON, where CR and LF take two each. */
    static final int MAX_SDP = 5300;
    /** Bytes of a word in one piece, and pieces of a word. */
    static final int PIECE = 4400, MAX_PIECES = 20, MAX_WORD = PIECE * MAX_PIECES;
    private static final long SECONDS = 9_999_999_999L;
    /** Every entry a list or chain can hold that still fits a word is far below this; it only bounds the work. */
    private static final int MOST = 1000;
    private static final Pattern LETTERS = Pattern.compile("[A-Za-z0-9_-]+");

    private Messages() {}

    /** A message read, or the one word why it is dropped: json, envelope, time, version, kind, field. */
    static final class Read {
        final Map<String, Object> message;
        final String refused;
        /** The kind named in a message of another version, which may be answered with `old`. */
        final String t;
        private Read(Map<String, Object> message, String refused, String t) { this.message = message; this.refused = refused; this.t = t; }
    }

    // ------------------------------------------------------------------ the form of each value

    private static final class Field {
        final String name;
        final boolean optional;
        final Predicate<Object> check;
        Field(String name, boolean optional, Predicate<Object> check) { this.name = name; this.optional = optional; this.check = check; }
    }

    private static Field must(String name, Predicate<Object> check) { return new Field(name, false, check); }
    private static Field may(String name, Predicate<Object> check) { return new Field(name, true, check); }

    private static Predicate<Object> hex(int bytes) { return value -> Strict.isHex(value, bytes); }
    private static Predicate<Object> bytes(int from, int to) { return value -> Strict.b64url(value, from, to) != null; }
    private static Predicate<Object> whole(long from, long to) { return value -> Strict.whole(value, from, to); }
    private static Predicate<Object> one(String... of) { return value -> value instanceof String && Arrays.asList(of).contains(value); }
    private static Predicate<Object> letters(int most) { return value -> value instanceof String && ((String) value).length() <= most && LETTERS.matcher((String) value).matches(); }

    private static Predicate<Object> list(int from, int to, Predicate<Object> check) {
        return value -> value instanceof List && ((List<?>) value).size() >= from && ((List<?>) value).size() <= to && Strict.list(value).stream().allMatch(check);
    }

    /** At most `most` of them, two of them IPv6: with more the largest offer would not fit. */
    private static Predicate<Object> places(int most, ToIntFunction<String> kind) {
        return value -> {
            if (!(value instanceof List) || ((List<?>) value).isEmpty() || ((List<?>) value).size() > most) return false;
            int six = 0;
            for (Object place : (List<?>) value) {
                int is = place instanceof String ? kind.applyAsInt((String) place) : 0;
                if (is == 0 || is == 6 && ++six > 2) return false;
            }
            return true;
        };
    }

    /** Printable ASCII without `"` and `\`, and line ends: the only two characters that grow in JSON. */
    private static boolean isSdp(Object value) {
        if (!(value instanceof String)) return false;
        String text = (String) value;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c != '\r' && c != '\n' && (c < ' ' || c > '~' || c == '"' || c == '\\')) return false;
        }
        return !text.isEmpty() && inJson(text) <= MAX_SDP;
    }

    /** The characters an SDP takes in the JSON. */
    static int inJson(String sdp) {
        int length = sdp.length();
        for (int i = 0; i < sdp.length(); i++) if (sdp.charAt(i) == '\r' || sdp.charAt(i) == '\n') length++;
        return length;
    }

    static boolean isObject(Object value) { return value instanceof Map; }

    private static final Field[] PASS = {must("urls", places(6, Places::turn)), must("user", letters(16)), must("word", letters(24)), must("until", whole(0, SECONDS))};
    /** These keep their form in every later version, or `old` could not be answered. */
    private static final Field[] ENVELOPE = {must("v", whole(1, Integer.MAX_VALUE)), must("t", value -> value instanceof String), must("m", hex(8)), must("f", hex(8)), must("ts", whole(0, SECONDS))};
    private static final Map<String, Field[]> KINDS = new LinkedHashMap<>(), WORDS = new LinkedHashMap<>();

    static boolean isPass(Object value) { return isObject(value) && fits(PASS, Strict.object(value)); }

    static {
        Predicate<Object> pass = Messages::isPass, at = places(4, Places::place), object = Messages::isObject;
        Predicate<Object> key = Keys::isKey, sig = Keys::isSig, name = value -> value instanceof String && !((String) value).isEmpty() && ((String) value).length() <= 80;
        Predicate<Object> chain = list(1, 201, object), many = list(0, MOST, object);
        Field[] note = {must("me", key), must("them", key), must("by", key), must("signed", sig)};
        KINDS.put("hello", new Field[] {must("n", hex(16)), must("relays", whole(1, 99)), may("a", at), may("pass", pass), may("to", hex(8))});
        KINDS.put("offer", new Field[] {must("to", hex(8)), must("re", hex(16)), must("n", hex(16)), must("sdp", Messages::isSdp), may("a", at), may("pass", pass)});
        KINDS.put("answer", new Field[] {must("to", hex(8)), must("re", hex(16)), must("sdp", Messages::isSdp)});
        KINDS.put("meet", new Field[] {must("key", key)});
        KINDS.put("ask", new Field[] {must("q", hex(16)), must("rk", bytes(32, 32)), must("kind", one("pc", "phone")), must("want", one("device", "person", "company"))});
        KINDS.put("take", new Field[] {must("q", hex(16)), must("ak", bytes(32, 32))});
        KINDS.put("say", new Field[] {must("doc", hex(8)), must("k", whole(0, MAX_PIECES - 1)), must("of", whole(1, MAX_PIECES)), must("b", bytes(1, PIECE))});
        KINDS.put("got", new Field[] {must("doc", hex(8))});
        KINDS.put("old", new Field[0]);
        WORDS.put("row", new Field[] {must("rows", list(1, Rows.MOST, object))});
        WORDS.put("point", new Field[] {must("y", bytes(32, 32))});
        WORDS.put("who", new Field[] {must("y", bytes(32, 32)), must("proof", bytes(32, 32)), must("id", key), must("key", key), must("sig", sig), must("chain", chain)});
        WORDS.put("mine", new Field[] {must("proof", bytes(32, 32)), must("key", key), must("sig", sig), may("name", name), may("joinSig", sig), may("dev", object), may("id", key), may("chain", chain)});
        WORDS.put("done", new Field[] {may("name", name), may("dev", object), may("list", list(1, MOST, object)),
            may("note", value -> isObject(value) && fits(note, Strict.object(value))), may("grant", bytes(16, MAX_WORD))});
        WORDS.put("no", new Field[] {must("why", one("wrong", "declined", "ended", "busy"))});
        WORDS.put("text", new Field[] {must("msg", object)});
        WORDS.put("list", new Field[] {must("list", list(1, MOST, object))});
        WORDS.put("gone", new Field[] {must("entry", object), may("vouched", many), may("words", many), may("rows", many), may("told", list(0, MOST, value -> value instanceof String))});
        WORDS.put("wake", new Field[] {must("body", object)});
        WORDS.put("closed", new Field[0]);
    }

    private static boolean fits(Field[] shape, Map<String, Object> value) {
        for (Field field : shape) if (value.containsKey(field.name) ? !field.check.test(value.get(field.name)) : !field.optional) return false;
        return true;
    }

    /** Adds the fields of `shape` in its order; what it does not name stays behind. */
    private static Map<String, Object> only(Map<String, Object> out, Field[] shape, Map<String, Object> value) {
        for (Field field : shape) {
            if (!value.containsKey(field.name)) continue;
            Object one = value.get(field.name);
            out.put(field.name, field.name.equals("pass") ? only(new LinkedHashMap<>(), PASS, Strict.object(one)) : one);
        }
        return out;
    }

    private static boolean bodyFits(String t, Map<String, Object> value) {
        if (!fits(KINDS.get(t), value)) return false;
        if (!t.equals("say")) return true;
        long k = (Long) value.get("k"), of = (Long) value.get("of");
        return k < of && (k == of - 1 || Strict.b64url(value.get("b"), PIECE, PIECE) != null); // every piece but the last is full
    }

    // ------------------------------------------------------------------ messages

    /** The JSON bytes of a message. Throws when a field does not have its form: a mistake of ours, never of the other side. */
    static byte[] write(Map<String, Object> message) {
        Object t = message.get("t");
        if (!(t instanceof String) || !KINDS.containsKey(t) || !fits(ENVELOPE, message) || (Long) message.get("v") != VERSION || !bodyFits((String) t, message)) throw new IllegalArgumentException("not a message: " + t);
        byte[] json = Strict.utf8(Strict.write(only(only(new LinkedHashMap<>(), ENVELOPE, message), KINDS.get(t), message)));
        if (json.length > Roots.MAX_JSON) throw new IllegalArgumentException("a message holds at most " + Roots.MAX_JSON + " bytes");
        return json;
    }

    /** A message from outside. `now`: the reader's clock in seconds; null on the same Wi-Fi, where `ts` is not checked. */
    static Read read(byte[] json, Long now) {
        Map<String, Object> value = Strict.object(json);
        if (value == null) return new Read(null, "json", null);
        if (!fits(ENVELOPE, value)) return new Read(null, "envelope", null);
        String t = (String) value.get("t");
        if (now != null && Math.abs((Long) value.get("ts") - now) > MAX_AWAY) return new Read(null, "time", t);
        if ((Long) value.get("v") != VERSION && !t.equals("old")) return new Read(null, "version", t);
        if (!KINDS.containsKey(t)) return new Read(null, "kind", t);
        if (!bodyFits(t, value)) return new Read(null, "field", t);
        return new Read(only(only(new LinkedHashMap<>(), ENVELOPE, value), KINDS.get(t), value), null, t);
    }

    // ------------------------------------------------------------------ words

    /** The JSON bytes of a word. Throws when a field does not have its form or it is longer than 20 pieces. */
    static byte[] writeWord(Map<String, Object> word) {
        Object w = word.get("w");
        if (!(w instanceof String) || !WORDS.containsKey(w) || !fits(WORDS.get(w), word)) throw new IllegalArgumentException("not a word: " + w);
        byte[] json = Strict.utf8(Strict.write(only(Strict.map("w", w), WORDS.get(w), word)));
        if (json.length > MAX_WORD) throw new IllegalArgumentException("a word holds at most " + MAX_WORD + " bytes");
        return json;
    }

    /** A whole word from outside; null: another kind or a wrong form. Its `got` goes out all the same: it speaks for the pieces. */
    static Map<String, Object> readWord(byte[] json) {
        Map<String, Object> value = json.length <= MAX_WORD ? Strict.object(json) : null;
        if (value == null || !(value.get("w") instanceof String) || !WORDS.containsKey(value.get("w"))) return null;
        Field[] shape = WORDS.get(value.get("w"));
        return fits(shape, value) ? only(Strict.map("w", value.get("w")), shape, value) : null;
    }

    /** A word cut into the bodies of its `say` messages: every piece but the last holds exactly PIECE bytes. */
    static List<Map<String, Object>> cut(byte[] json, String doc) {
        if (json.length == 0 || json.length > MAX_WORD) throw new IllegalArgumentException("a word holds 1 to " + MAX_WORD + " bytes");
        List<Map<String, Object>> out = new ArrayList<>();
        long of = (json.length + PIECE - 1) / PIECE;
        for (int k = 0; k < of; k++) {
            out.add(Strict.map("t", "say", "doc", doc, "k", (long) k, "of", of, "b", Strict.b64url(Arrays.copyOfRange(json, k * PIECE, Math.min(json.length, (k + 1) * PIECE)))));
        }
        return out;
    }
}
