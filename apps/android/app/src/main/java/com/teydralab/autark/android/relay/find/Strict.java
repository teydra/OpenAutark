// Owns: texts as the messages between two devices over public relays need them (29.12.2026): one right spelling of hex, base64 and
// base64url, strict UTF-8, and JSON that takes nothing JSON does not allow, tells whole numbers (Long) from others (Double) and
// writes without escapes that are not needed, or the sizes of find-v1.json would not hold. relay/Json and Crypto.fromB64url read more
// loosely, for what comes from our own PC.
// Never: what a field means (Messages).
package com.teydralab.autark.android.relay.find;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

final class Strict {
    /** Deeper than any word of ours: without an end, `[[[[…` from a stranger would overflow the stack. */
    private static final int DEEPEST = 64;
    /** 2^53 - 1, the largest whole number every platform reads alike. */
    private static final double LARGEST = 9007199254740991d;
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private Strict() {}

    // ------------------------------------------------------------------ bytes

    static String hex(byte[] bytes) {
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            out[2 * i] = HEX[bytes[i] >> 4 & 15];
            out[2 * i + 1] = HEX[bytes[i] & 15];
        }
        return new String(out);
    }

    /** True for `bytes` bytes in lower-case hex. */
    static boolean isHex(Object value, int bytes) {
        if (!(value instanceof String) || ((String) value).length() != bytes * 2) return false;
        String text = (String) value;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c < '0' || c > '9') && (c < 'a' || c > 'f')) return false;
        }
        return true;
    }

    /** The bytes of a base64url text without padding in its one right spelling, `from` to `to` of them; else null. */
    static byte[] b64url(Object value, int from, int to) {
        if (!(value instanceof String)) return null;
        String text = (String) value;
        if (text.length() < (from * 4L + 2) / 3 || text.length() > (to * 4L + 2) / 3) return null;
        try {
            byte[] out = Base64.getUrlDecoder().decode(text);
            return out.length >= from && out.length <= to && b64url(out).equals(text) ? out : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    static String b64url(byte[] bytes) { return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes); }

    /** The bytes of a base64 text with its padding in its one right spelling; else null. */
    static byte[] b64(String text) {
        try {
            byte[] out = Base64.getDecoder().decode(text);
            return b64(out).equals(text) ? out : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    static String b64(byte[] bytes) { return Base64.getEncoder().encodeToString(bytes); }

    static byte[] utf8(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    // ------------------------------------------------------------------ reading JSON

    /** The object in these bytes, or null when they are no UTF-8, no JSON or something other than an object. */
    static Map<String, Object> object(byte[] utf8) {
        try { return object(read(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(utf8)).toString())); }
        catch (CharacterCodingException | IllegalArgumentException error) { return null; }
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

    /** True for a whole number from `least` to `most`. */
    static boolean whole(Object value, long least, long most) { return value instanceof Long && (Long) value >= least && (Long) value <= most; }

    /** Throws IllegalArgumentException when `text` is no JSON. */
    static Object read(String text) {
        Reader in = new Reader(text);
        Object value = in.value(0);
        in.space();
        if (in.at != text.length()) throw in.bad();
        return value;
    }

    private static final class Reader {
        private final String text;
        private int at;

        Reader(String text) { this.text = text; }

        IllegalArgumentException bad() { return new IllegalArgumentException("no JSON at " + at); }

        void space() {
            while (at < text.length()) {
                char c = text.charAt(at);
                if (c != ' ' && c != '\t' && c != '\n' && c != '\r') return;
                at++;
            }
        }

        private char peek() { return at < text.length() ? text.charAt(at) : 0; }

        private boolean next(char letter) {
            space();
            if (peek() != letter || at >= text.length()) return false;
            at++;
            return true;
        }

        Object value(int depth) {
            if (depth > DEEPEST) throw bad();
            space();
            switch (peek()) {
                case '{': at++; return fields(depth);
                case '[': at++; return items(depth);
                case '"': at++; return string();
                case 't': return word("true", Boolean.TRUE);
                case 'f': return word("false", Boolean.FALSE);
                case 'n': return word("null", null);
                default: return number();
            }
        }

        private Object word(String word, Object value) {
            if (!text.startsWith(word, at)) throw bad();
            at += word.length();
            return value;
        }

        private int digits() {
            int from = at;
            while (peek() >= '0' && peek() <= '9') at++;
            if (at == from) throw bad();
            return at - from;
        }

        /** Whole is what has no part after the point, whichever way it is written (1.0, 1e2), as on the PC; larger ones stay a Double. */
        private Object number() {
            int from = at;
            if (peek() == '-') at++;
            boolean zero = peek() == '0';
            if (digits() > 1 && zero) throw bad();
            if (peek() == '.') { at++; digits(); }
            if (peek() == 'e' || peek() == 'E') {
                at++;
                if (peek() == '+' || peek() == '-') at++;
                digits();
            }
            double value = Double.parseDouble(text.substring(from, at));
            return value == Math.rint(value) && Math.abs(value) <= LARGEST ? (Object) (long) value : (Object) value;
        }

        private Map<String, Object> fields(int depth) {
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

        private List<Object> items(int depth) {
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
                out.append(c == '\\' ? escaped() : c);
            }
            throw bad();
        }

        private char escaped() {
            if (at >= text.length()) throw bad();
            char c = text.charAt(at++);
            switch (c) {
                case '"': case '\\': case '/': return c;
                case 'b': return '\b';
                case 'f': return '\f';
                case 'n': return '\n';
                case 'r': return '\r';
                case 't': return '\t';
                case 'u': break;
                default: throw bad();
            }
            if (at + 4 > text.length()) throw bad();
            int code = 0;
            for (int end = at + 4; at < end; at++) {
                char digit = text.charAt(at);
                int value = digit < 128 ? Character.digit(digit, 16) : -1;
                if (value < 0) throw bad();
                code = code * 16 + value;
            }
            return (char) code;
        }
    }

    // ------------------------------------------------------------------ writing JSON

    static String write(Object value) { return write(new StringBuilder(), value, false).toString(); }

    /** The form signatures cover (the desktop's stable-json.ts): the names of every object sorted. */
    static String stable(Object value) { return write(new StringBuilder(), value, true).toString(); }

    private static StringBuilder write(StringBuilder out, Object value, boolean sorted) {
        if (value instanceof Map) {
            char before = '{';
            Map<String, Object> fields = object(value);
            for (Map.Entry<String, Object> field : (sorted ? new TreeMap<>(fields) : fields).entrySet()) {
                quote(out.append(before), field.getKey()).append(':');
                write(out, field.getValue(), sorted);
                before = ',';
            }
            return out.append(before == '{' ? "{}" : "}");
        }
        if (value instanceof List) {
            char before = '[';
            for (Object item : (List<?>) value) {
                write(out.append(before), item, sorted);
                before = ',';
            }
            return out.append(before == '[' ? "[]" : "]");
        }
        if (value instanceof String) return quote(out, (String) value);
        if (value == null || value instanceof Boolean || value instanceof Long || value instanceof Integer) return out.append(value);
        if (value instanceof Double && (Double) value == Math.rint((Double) value) && Math.abs((Double) value) <= LARGEST) return out.append(((Double) value).longValue()); // from relay/Json
        throw new IllegalArgumentException("not written: " + value.getClass().getSimpleName());
    }

    private static StringBuilder quote(StringBuilder out, String text) {
        out.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); continue;
                case '\\': out.append("\\\\"); continue;
                case '\b': out.append("\\b"); continue;
                case '\f': out.append("\\f"); continue;
                case '\n': out.append("\\n"); continue;
                case '\r': out.append("\\r"); continue;
                case '\t': out.append("\\t"); continue;
                default: break;
            }
            if (Character.isHighSurrogate(c) && i + 1 < text.length() && Character.isLowSurrogate(text.charAt(i + 1))) out.append(c).append(text.charAt(++i));
            else if (c < ' ' || Character.isSurrogate(c)) {
                out.append("\\u");
                for (int shift = 12; shift >= 0; shift -= 4) out.append(HEX[c >> shift & 15]);
            } else out.append(c);
        }
        return out.append('"');
    }

    /** The named values in this order; a null is left out. */
    static Map<String, Object> map(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) if (pairs[i + 1] != null) out.put((String) pairs[i], pairs[i + 1]);
        return out;
    }
}
