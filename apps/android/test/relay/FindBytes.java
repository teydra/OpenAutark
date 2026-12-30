// Owns: the bytes two devices without a server agree on, written a second time from the design's text alone ("Autark without our server",
// PR 0, 29.12.2026) so that FindVectorsTest can hold them against apps/desktop/test/link-vectors/find-v1.json: the find key, the roots,
// topic and relay order, the seal, every message and word, addresses, the QR text and the guest link.
// Never: the SDP (FindSdp), the pairing (FindPair), the row rule (FindRows), or any network. Test code: the app gets its own in PR 4.
package com.teydralab.autark.android.relay;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class FindBytes {
    static final byte[] NONE = new byte[0];
    private static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));

    private FindBytes() {}

    // ------------------------------------------------------------------ bytes in their one spelling

    static byte[] unhex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    static boolean isHex(Object value, int bytes) { return value instanceof String && ((String) value).matches("[0-9a-f]{" + 2 * bytes + "}"); }

    /** The bytes of base64url without padding in its one spelling, or null. */
    static byte[] b64u(Object value) {
        if (!(value instanceof String) || !((String) value).matches("[A-Za-z0-9_-]*") || ((String) value).length() % 4 == 1) return null;
        byte[] raw = Base64.getUrlDecoder().decode((String) value);
        return Crypto.b64url(raw).equals(value) ? raw : null;
    }

    static boolean isB64u(Object value, int bytes) {
        byte[] raw = b64u(value);
        return raw != null && raw.length == bytes;
    }

    // ------------------------------------------------------------------ find key, roots, topic, order

    /** The X25519 form of an Ed25519 key: u = (1 + y) / (1 − y). */
    static byte[] findPublic(byte[] key) {
        byte[] high = new byte[32];
        for (int i = 0; i < 32; i++) high[i] = key[31 - i];
        high[0] &= 0x7f;
        BigInteger y = new BigInteger(1, high).mod(P);
        // The division by 0 (y = 1) gives 0, as raising to p − 2 does.
        BigInteger u = BigInteger.ONE.add(y).multiply(BigInteger.ONE.subtract(y).mod(P).modPow(P.subtract(BigInteger.valueOf(2)), P)).mod(P);
        byte[] out = new byte[32], raw = u.toByteArray();
        for (int i = 0; i < Math.min(32, raw.length); i++) out[i] = raw[raw.length - 1 - i];
        return out;
    }

    static byte[] findSecret(byte[] seed) { return Arrays.copyOf(Crypto.sha512(seed), 32); }

    /** The salt of a pair: both fingerprints, the smaller first. */
    static byte[] pairSalt(byte[] key, byte[] other) {
        String mine = Crypto.fingerprint(key), theirs = Crypto.fingerprint(other);
        return unhex(mine.compareTo(theirs) < 0 ? mine + theirs : theirs + mine);
    }

    static byte[] pairRoot(byte[] seed, byte[] other) {
        return Crypto.hkdf(Crypto.x25519(findSecret(seed), findPublic(other)), pairSalt(Crypto.ed25519Public(seed), other), "wf-root-pair-v1", 32);
    }

    static byte[] hashed(String label, byte[] rest) { return Crypto.sha256(Crypto.concat(Crypto.utf8(label + "|"), rest)); }

    static byte[] linkRoot(String last33) { return Crypto.hkdf(last33.getBytes(StandardCharsets.US_ASCII), NONE, "wf-root-link-v1", 32); }

    static byte[] talkRoot(byte[] secret, byte[] other, byte[] q) { return Crypto.hkdf(Crypto.x25519(secret, other), q, "wf-root-talk-v1", 32); }

    static byte[] derive(byte[] from, String label) { return Crypto.hkdf(from, NONE, "no-server/find/1/" + label, 32); }

    static String topic(byte[] root, long hour) { return Crypto.hex(Crypto.hmac(derive(root, "topic"), Crypto.utf8("t" + hour))); }

    static String orderValue(byte[] place, String relay) { return Crypto.hex(Crypto.hmac(derive(place, "rank"), Crypto.utf8(relay))); }

    static List<Object> order(byte[] place, List<?> relays) {
        List<Object> out = new ArrayList<>(relays);
        out.sort((a, b) -> orderValue(place, (String) a).compareTo(orderValue(place, (String) b)));
        return out;
    }

    // ------------------------------------------------------------------ the seal

    static final int[] SIZES = {512, 1024, 2048, 4096, 6116};
    static final int MOST_LETTERS = 8192, MOST_JSON = 6112;

    /** The plain text under the seal: length, JSON, zeros up to the smallest size that fits. */
    static byte[] padded(byte[] json) {
        for (int size : SIZES) {
            if (json.length + 4 > size) continue;
            byte[] out = Arrays.copyOf(new byte[] {(byte) (json.length >> 24), (byte) (json.length >> 16), (byte) (json.length >> 8), (byte) json.length}, size);
            System.arraycopy(json, 0, out, 4, json.length);
            return out;
        }
        throw new IllegalArgumentException("too long");
    }

    static String seal(byte[] root, byte[] iv, byte[] json) {
        return Base64.getEncoder().encodeToString(Crypto.concat(iv, gcm(Cipher.ENCRYPT_MODE, root, iv, padded(json))));
    }

    /** The JSON bytes in a sealed content, or null. */
    static byte[] open(byte[] root, String content) {
        if (content.length() > MOST_LETTERS) return null;
        byte[] raw;
        try { raw = Base64.getDecoder().decode(content); } catch (IllegalArgumentException error) { return null; }
        // Java reads base64 without its `=` too, and with loose last bits: only the one spelling counts.
        if (!Base64.getEncoder().encodeToString(raw).equals(content) || Arrays.stream(SIZES).noneMatch(size -> size == raw.length - 28)) return null;
        byte[] plain = gcm(Cipher.DECRYPT_MODE, root, Arrays.copyOf(raw, 12), Arrays.copyOfRange(raw, 12, raw.length));
        if (plain == null) return null;
        long length = new BigInteger(1, Arrays.copyOf(plain, 4)).longValue();
        return length > plain.length - 4 ? null : Arrays.copyOfRange(plain, 4, 4 + (int) length);
    }

    private static byte[] gcm(int mode, byte[] root, byte[] iv, byte[] text) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, new SecretKeySpec(derive(root, "seal"), "AES"), new GCMParameterSpec(128, iv));
            return cipher.doFinal(text);
        } catch (GeneralSecurityException error) { return null; }
    }

    // ------------------------------------------------------------------ messages

    private static final long MOST_VERSION = 2147483647L, MOST_SECONDS = 9999999999L;
    /** The fields of each kind in the order they are written; `?` stands behind one that may be missing. */
    private static final Map<String, String> KINDS = new LinkedHashMap<>();
    static {
        KINDS.put("hello", "n relays a? pass? to?");
        KINDS.put("offer", "to re n sdp a? pass?");
        KINDS.put("answer", "to re sdp");
        KINDS.put("meet", "key");
        KINDS.put("ask", "q rk kind want");
        KINDS.put("take", "q ak");
        KINDS.put("say", "doc k of b");
        KINDS.put("got", "doc");
        KINDS.put("old", "");
    }

    /** What refuses this JSON: `json`, `envelope`, `time`, `version`, `kind` or `field`; null when it is a message. `now` null: the clock is not looked at. */
    static String refused(byte[] json, Long now) {
        Map<String, Object> m;
        try { m = FindJson.object(FindJson.read(json)); } catch (IllegalArgumentException error) { return "json"; }
        if (m == null) return "json";
        if (!FindJson.whole(m.get("v"), 1, MOST_VERSION) || !(m.get("t") instanceof String) || !isHex(m.get("m"), 8) || !isHex(m.get("f"), 8)
            || !FindJson.whole(m.get("ts"), 0, MOST_SECONDS)) return "envelope";
        if (now != null && Math.abs((Long) m.get("ts") - now) > 120) return "time";
        if ("old".equals(m.get("t"))) return null;
        if ((Long) m.get("v") != 1) return "version";
        String fields = KINDS.get(m.get("t"));
        if (fields == null) return "kind";
        for (String field : fields.split(" ")) {
            String name = field.replace("?", "");
            if (!m.containsKey(name) && field.endsWith("?")) continue;
            if (!isField(name, m.get(name))) return "field";
        }
        return "say".equals(m.get("t")) && !isPiece(m) ? "field" : null;
    }

    private static boolean isField(String name, Object value) {
        switch (name) {
            case "to": case "doc": return isHex(value, 8);
            case "n": case "re": case "q": return isHex(value, 16);
            case "key": case "rk": case "ak": return isB64u(value, 32);
            case "relays": return FindJson.whole(value, 1, 99);
            case "kind": return "pc".equals(value) || "phone".equals(value);
            case "want": return "device".equals(value) || "person".equals(value) || "company".equals(value);
            case "sdp": return isSdpText(value);
            case "a": return arePlaces(value, 4, FindBytes::isPlace);
            case "pass": return isPass(FindJson.object(value));
            case "k": return FindJson.whole(value, 0, 19);
            case "of": return FindJson.whole(value, 1, 20);
            case "b": return b64u(value) != null;
            default: return false;
        }
    }

    private static boolean isPiece(Map<String, Object> m) {
        int length = b64u(m.get("b")).length;
        boolean last = (Long) m.get("k") == (Long) m.get("of") - 1;
        return (Long) m.get("k") < (Long) m.get("of") && length <= PIECE && (last ? length > 0 : length == PIECE);
    }

    static boolean isSdpText(Object value) {
        if (!(value instanceof String) || !((String) value).matches("[ !#-\\[\\]-~\r\n]+")) return false;
        return ((String) value).chars().map(c -> c < ' ' ? 2 : 1).sum() <= 5300;
    }

    private static boolean isPass(Map<String, Object> pass) {
        return pass != null && arePlaces(pass.get("urls"), 6, FindBytes::isTurn) && isName(pass.get("user"), 16) && isName(pass.get("word"), 24)
            && FindJson.whole(pass.get("until"), 0, MOST_SECONDS);
    }

    private static boolean isName(Object value, int most) { return value instanceof String && ((String) value).matches("[A-Za-z0-9_-]{1," + most + "}"); }

    private static boolean arePlaces(Object value, int most, java.util.function.Predicate<Object> is) {
        List<Object> places = FindJson.list(value);
        return places != null && !places.isEmpty() && places.size() <= most && places.stream().allMatch(is)
            && places.stream().filter(place -> ((String) place).contains("[")).count() <= 2;
    }

    /** The one text of a message: its fields in our order, unknown ones left out. */
    static String written(Map<String, Object> m) {
        String kind = (String) m.get("t");
        Map<String, Object> out = new LinkedHashMap<>();
        for (String field : ("v t m f ts " + KINDS.get(kind)).trim().split(" ")) {
            String name = field.replace("?", "");
            if (!m.containsKey(name)) continue;
            Map<String, Object> pass = name.equals("pass") ? FindJson.object(m.get(name)) : null;
            out.put(name, pass == null ? m.get(name)
                : FindJson.map("urls", pass.get("urls"), "user", pass.get("user"), "word", pass.get("word"), "until", pass.get("until")));
        }
        return FindJson.write(out);
    }

    // ------------------------------------------------------------------ addresses

    static boolean isPort(String text, int least) {
        return text.matches("[1-9][0-9]{0,4}") && Integer.parseInt(text) >= least && Integer.parseInt(text) <= 65535;
    }

    static boolean isIp4(String text) { return text.matches("((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])(\\.(?!$)|$)){4}"); }

    static boolean isIp6(String text) {
        if (!text.matches("[0-9a-fA-F:]+")) return false;
        int gap = text.indexOf("::");
        if (gap < 0) return groups(text) == 8;
        if (text.indexOf("::", gap + 1) >= 0) return false;
        int before = gap == 0 ? 0 : groups(text.substring(0, gap)), after = gap + 2 == text.length() ? 0 : groups(text.substring(gap + 2));
        return before >= 0 && after >= 0 && before + after <= 7;
    }

    /** How many groups stand in it, −1 when one is wrong. */
    private static int groups(String text) {
        String[] groups = text.split(":", -1);
        for (String group : groups) if (!group.matches("[0-9a-fA-F]{1,4}")) return -1;
        return groups.length;
    }

    static boolean isPlace(Object value) {
        if (!(value instanceof String)) return false;
        String text = (String) value;
        int colon = text.lastIndexOf(':');
        if (colon < 0 || !isPort(text.substring(colon + 1), 1)) return false;
        String ip = text.substring(0, colon);
        return ip.startsWith("[") && ip.endsWith("]") && ip.length() > 2 ? isIp6(ip.substring(1, ip.length() - 1)) : isIp4(ip);
    }

    static boolean isTurn(Object value) {
        if (!(value instanceof String) || !((String) value).matches("turn:[^?]*\\?transport=(udp|tcp)")) return false;
        return isPlace(((String) value).substring(5, ((String) value).indexOf('?')));
    }

    // ------------------------------------------------------------------ words

    static final int PIECE = 4400, MOST_WORD = 20 * PIECE;
    /** The fields of each word, as in KINDS. */
    private static final Map<String, String> WORDS = new LinkedHashMap<>();
    static {
        WORDS.put("row", "rows");
        WORDS.put("point", "y");
        WORDS.put("who", "y proof id key sig chain");
        WORDS.put("mine", "proof key sig name? joinSig? dev? id? chain?");
        WORDS.put("done", "name? dev? list? note? grant?");
        WORDS.put("no", "why");
        WORDS.put("text", "msg");
        WORDS.put("list", "list");
        WORDS.put("gone", "entry vouched? words? rows? told?");
        WORDS.put("wake", "body");
        WORDS.put("closed", "");
    }

    /** The `say` messages' own fields for one word. */
    static List<Object> cut(byte[] word, String doc) {
        int of = Math.max(1, (word.length + PIECE - 1) / PIECE);
        if (of > 20) throw new IllegalArgumentException("too long");
        List<Object> out = new ArrayList<>();
        for (int k = 0; k < of; k++) {
            byte[] piece = Arrays.copyOfRange(word, k * PIECE, Math.min(word.length, (k + 1) * PIECE));
            out.add(FindJson.map("t", "say", "doc", doc, "k", (long) k, "of", (long) of, "b", Crypto.b64url(piece)));
        }
        return out;
    }

    /** The word in these bytes with the fields we know, in our order; null when it is none of the design's table or a field has another form. */
    static Map<String, Object> word(byte[] json) {
        if (json.length > MOST_WORD) return null;
        Map<String, Object> w;
        try { w = FindJson.object(FindJson.read(json)); } catch (IllegalArgumentException error) { return null; }
        String fields = w == null || !(w.get("w") instanceof String) ? null : WORDS.get(w.get("w"));
        if (fields == null) return null;
        Map<String, Object> out = FindJson.map("w", w.get("w"));
        for (String field : fields.isEmpty() ? new String[0] : fields.split(" ")) {
            String name = field.replace("?", "");
            if (!w.containsKey(name) && field.endsWith("?")) continue;
            if (!isWordField((String) w.get("w"), name, w.get(name))) return null;
            out.put(name, w.get(name));
        }
        return out;
    }

    static boolean isWord(byte[] json) { return word(json) != null; }

    private static boolean isWordField(String word, String name, Object value) {
        switch (name) {
            case "y": case "proof": case "id": case "key": return isB64u(value, 32);
            case "sig": case "joinSig": return isB64u(value, 64);
            case "chain": return areObjects(value, 1, 201);
            case "rows": return word.equals("row") ? areObjects(value, 1, 20) : areObjects(value, 0, 1000);
            case "list": return areObjects(value, 1, 1000);
            case "vouched": case "words": return areObjects(value, 0, 1000);
            case "told": return FindJson.list(value) != null && FindJson.list(value).size() <= 1000 && FindJson.list(value).stream().allMatch(one -> one instanceof String);
            case "name": return value instanceof String && !((String) value).isEmpty() && ((String) value).length() <= 80;
            case "note": return isNote(FindJson.object(value));
            case "grant": return b64u(value) != null && b64u(value).length >= 16;
            case "why": return Arrays.asList("wrong", "declined", "ended", "busy").contains(value);
            case "dev": case "msg": case "entry": case "body": return FindJson.object(value) != null;
            default: return false;
        }
    }

    private static boolean isNote(Map<String, Object> note) {
        return note != null && isB64u(note.get("me"), 32) && isB64u(note.get("them"), 32) && isB64u(note.get("by"), 32) && isB64u(note.get("signed"), 64);
    }

    private static boolean areObjects(Object value, int least, int most) {
        List<Object> list = FindJson.list(value);
        return list != null && list.size() >= least && list.size() <= most && list.stream().allMatch(item -> item instanceof Map);
    }

    // ------------------------------------------------------------------ QR text and guest link

    private static final String QR = "https://openautark.com/my-id/#id2.", COMPANY_QR = "https://openautark.com/pair/#id2.", LINK = "https://openautark.com/meet/#3-";
    private static final List<String> WANTS = Arrays.asList("", "device", "person", "company");

    static byte[] qrBytes(String want, byte[] fingerprint, byte[] value, List<?> at) {
        byte[] out = Arrays.copyOf(Crypto.concat(new byte[] {2, (byte) WANTS.indexOf(want)}, fingerprint, value), 68);
        for (int i = 0; i < at.size(); i++) {
            String[] parts = ((String) at.get(i)).split("[.:]");
            for (int n = 0; n < 4; n++) out[50 + 6 * i + n] = (byte) Integer.parseInt(parts[n]);
            out[54 + 6 * i] = (byte) (Integer.parseInt(parts[4]) >> 8);
            out[55 + 6 * i] = (byte) Integer.parseInt(parts[4]);
        }
        return out;
    }

    static String qrText(byte[] bytes) { return (bytes[1] == 3 ? COMPANY_QR : QR) + Crypto.b64url(bytes) + ".id"; }

    /** What the QR says, in the fields of the vectors, or null. */
    static Map<String, Object> readQr(String text) {
        boolean company = text.startsWith(COMPANY_QR);
        int start = (company ? COMPANY_QR : QR).length();
        if (!company && !text.startsWith(QR) || !text.endsWith(".id") || text.length() != start + 91 + 3) return null;
        byte[] raw = b64u(text.substring(start, start + 91));
        if (raw == null || raw.length != 68 || raw[0] != 2 || raw[1] < 1 || raw[1] > 3 || company && raw[1] != 3) return null;
        List<Object> at = new ArrayList<>();
        boolean empty = false;
        for (int i = 50; i < 68; i += 6) {
            byte[] place = Arrays.copyOfRange(raw, i, i + 6);
            if (Arrays.equals(place, new byte[6])) { empty = true; continue; }
            int port = (place[4] & 255) << 8 | place[5] & 255;
            if (empty || port < 1024) return null;
            at.add((place[0] & 255) + "." + (place[1] & 255) + "." + (place[2] & 255) + "." + (place[3] & 255) + ":" + port);
        }
        return FindJson.map("want", WANTS.get(raw[1]), "fingerprint", Crypto.hex(Arrays.copyOfRange(raw, 2, 34)), "value", Crypto.hex(Arrays.copyOfRange(raw, 34, 50)), "at", at);
    }

    private static final String LETTERS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

    static String last33(byte[] host, byte[] secret) {
        BigInteger rest = new BigInteger(1, Crypto.concat(host, secret));
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < 33; i++) {
            out.insert(0, LETTERS.charAt(rest.mod(BigInteger.valueOf(58)).intValue()));
            rest = rest.divide(BigInteger.valueOf(58));
        }
        return out.toString();
    }

    static String link(String last33) { return LINK + last33; }

    /** The 24 bytes in the 33 letters, or null. */
    static byte[] readLast33(String text) {
        if (text.length() != 33) return null;
        BigInteger value = BigInteger.ZERO;
        for (char letter : text.toCharArray()) {
            if (LETTERS.indexOf(letter) < 0) return null;
            value = value.multiply(BigInteger.valueOf(58)).add(BigInteger.valueOf(LETTERS.indexOf(letter)));
        }
        if (value.bitLength() > 192) return null;
        byte[] raw = value.toByteArray(), out = new byte[24];
        for (int i = 0; i < Math.min(24, raw.length); i++) out[23 - i] = raw[raw.length - 1 - i];
        return out;
    }

    /** The 8 bytes that name a meeting's PC in the link. */
    static byte[] hostOf(byte[] hostKey) { return Arrays.copyOf(Crypto.sha256(Crypto.utf8("autark-meet-v3|" + Crypto.b64url(hostKey))), 8); }
}
