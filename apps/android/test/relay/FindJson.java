// Owns: JSON as the messages between devices without a server need it ("Autark without our server", PR 0, 29.12.2026), for the check in
// FindVectorsTest: strict UTF-8 and strict JSON, whole numbers as Long, everything else that is a number as Double (so it is never taken
// for a whole one), and a writer that escapes only what JSON needs. The app's relay/Json reads more loosely and turns every number into a
// Double. Never: what a field means (FindBytes, FindPair, FindRows).
package com.teydralab.autark.android.relay;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

final class FindJson {
    /** Deeper than any word of ours; without an end, a message of `[[[[…` would overflow the stack. */
    private static final int DEEPEST = 64;
    private static final String NUMBER = "-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?", WHOLE = "-?(0|[1-9][0-9]{0,17})";

    private final String text;
    private int at;

    private FindJson(String text) { this.text = text; }

    /** The value in these bytes. Throws IllegalArgumentException when they are no UTF-8 or no JSON. */
    static Object read(byte[] utf8) {
        try {
            return read(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(utf8)).toString());
        } catch (CharacterCodingException error) { throw new IllegalArgumentException("no UTF-8"); }
    }

    static Object read(String text) {
        FindJson in = new FindJson(text);
        Object value = in.value(0);
        in.space();
        if (in.at != text.length()) throw in.bad();
        return value;
    }

    private IllegalArgumentException bad() { return new IllegalArgumentException("no JSON at " + at); }

    private void space() { while (at < text.length() && " \t\n\r".indexOf(text.charAt(at)) >= 0) at++; }

    private boolean next(char letter) {
        space();
        if (at >= text.length() || text.charAt(at) != letter) return false;
        at++;
        return true;
    }

    private Object value(int depth) {
        if (depth > DEEPEST) throw bad();
        if (next('{')) return object(depth);
        if (next('[')) return list(depth);
        if (next('"')) return string();
        for (String word : new String[] {"true", "false", "null"}) {
            if (text.startsWith(word, at)) { at += word.length(); return word.equals("null") ? null : (Object) word.equals("true"); }
        }
        int from = at;
        while (at < text.length() && "+-.eE0123456789".indexOf(text.charAt(at)) >= 0) at++;
        String number = text.substring(from, at);
        if (!number.matches(NUMBER)) throw bad();
        return number.matches(WHOLE) ? (Object) Long.valueOf(number) : (Object) Double.valueOf(number);
    }

    private Map<String, Object> object(int depth) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (next('}')) return out;
        do {
            if (!next('"')) throw bad();
            String name = string();
            if (!next(':')) throw bad();
            out.put(name, value(depth + 1));
        } while (next(','));
        if (!next('}')) throw bad();
        return out;
    }

    private List<Object> list(int depth) {
        List<Object> out = new ArrayList<>();
        if (next(']')) return out;
        do out.add(value(depth + 1)); while (next(','));
        if (!next(']')) throw bad();
        return out;
    }

    private String string() {
        StringBuilder out = new StringBuilder();
        while (at < text.length()) {
            char c = text.charAt(at++);
            if (c == '"') return out.toString();
            if (c < ' ') throw bad();
            if (c != '\\') { out.append(c); continue; }
            if (at >= text.length()) throw bad();
            char escaped = text.charAt(at++);
            int plain = "\"\\/bfnrt".indexOf(escaped);
            if (plain >= 0) { out.append("\"\\/\b\f\n\r\t".charAt(plain)); continue; }
            if (escaped != 'u' || at + 4 > text.length() || !text.substring(at, at + 4).matches("[0-9a-fA-F]{4}")) throw bad();
            out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
            at += 4;
        }
        throw bad();
    }

    static String write(Object value) { return write(value, false); }

    /** The form signatures cover (the desktop's stable-json.ts): the names of every object sorted. */
    static String stable(Object value) { return write(value, true); }

    private static String write(Object value, boolean sorted) {
        StringBuilder out = new StringBuilder();
        if (value instanceof Map) {
            Map<String, Object> named = new LinkedHashMap<>();
            for (Map.Entry<?, ?> field : ((Map<?, ?>) value).entrySet()) named.put((String) field.getKey(), field.getValue());
            for (Map.Entry<String, Object> field : (sorted ? new TreeMap<>(named) : named).entrySet()) {
                out.append(out.length() == 0 ? "{" : ",").append(quoted(field.getKey())).append(':').append(write(field.getValue(), sorted));
            }
            return (out.length() == 0 ? "{" : out) + "}";
        }
        if (value instanceof List) {
            for (Object item : (List<?>) value) out.append(out.length() == 0 ? "[" : ",").append(write(item, sorted));
            return (out.length() == 0 ? "[" : out) + "]";
        }
        return value instanceof String ? quoted((String) value) : String.valueOf(value);
    }

    private static String quoted(String text) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            int named = "\"\\\b\f\n\r\t".indexOf(c);
            boolean half = Character.isSurrogate(c) && !(Character.isHighSurrogate(c) && i + 1 < text.length() && Character.isLowSurrogate(text.charAt(i + 1)))
                && !(Character.isLowSurrogate(c) && i > 0 && Character.isHighSurrogate(text.charAt(i - 1)));
            if (named >= 0) out.append('\\').append("\"\\bfnrt".charAt(named));
            else if (c < ' ' || half) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        return out.append('"').toString();
    }

    /** `value` as an object, or null. */
    static Map<String, Object> object(Object value) {
        if (!(value instanceof Map)) return null;
        @SuppressWarnings("unchecked") Map<String, Object> map = (Map<String, Object>) value;
        return map;
    }

    /** `value` as a list, or null. */
    static List<Object> list(Object value) {
        if (!(value instanceof List)) return null;
        @SuppressWarnings("unchecked") List<Object> list = (List<Object>) value;
        return list;
    }

    static Map<String, Object> map(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) if (pairs[i + 1] != null) out.put((String) pairs[i], pairs[i + 1]);
        return out;
    }

    /** True for a whole number from `least` to `most`. */
    static boolean whole(Object value, long least, long most) { return value instanceof Long && (Long) value >= least && (Long) value <= most; }
}
