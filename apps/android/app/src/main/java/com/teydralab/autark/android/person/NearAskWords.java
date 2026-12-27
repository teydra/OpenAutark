// The words with which a new device looks for a number in the own network (My ID, joining), like the head of the desktop's runtime/person/
// join/near-ask.ts: "who has the number?" to everybody, "here, at this port" back, and the path of the line that follows. Each carries a tag
// made with the number, so that a device answers only whoever knows it. The words of devices that are in already are NearWords.
// Owns: the shape of these three and their tags. Never: a socket (Net), when they are said (NearAsk), who is let in.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;

final class NearAskWords {
    private NearAskWords() {}

    /** A longer path is not read. */
    static final int MAX_PATH = 200;
    private static final int NONCE = 22;
    private static final int TAG = 43;

    /** The new device's question; `nonce` from NearWords.newNonce. */
    static byte[] who(String number, String nonce) {
        return Crypto.utf8(Json.write(Json.map("v", 1, "t", "w", "n", nonce, "m", tag(number, "w|" + nonce))));
    }

    /** The answer of a device that has the number and takes lines at `port`. */
    static byte[] here(String number, String nonce, int port) {
        return Crypto.utf8(Json.write(Json.map("v", 1, "t", "h", "n", nonce, "p", port, "m", tag(number, "h|" + nonce + "|" + port))));
    }

    /** The nonce of a question for this number, or null when it is none. */
    static String whoIn(byte[] message, String number) {
        Map<String, Object> value = value(message, "w");
        String nonce = value == null ? null : (String) value.get("n");
        return nonce != null && same(value.get("m"), tag(number, "w|" + nonce)) ? nonce : null;
    }

    /** The port an answer to `nonce` names, or 0 when it is none. */
    static int hereIn(byte[] message, String number, String nonce) {
        Map<String, Object> value = value(message, "h");
        if (value == null || !nonce.equals(value.get("n"))) return 0;
        long port = Json.num(value, "p", 0);
        return port >= 1024 && port <= 65_535 && same(value.get("m"), tag(number, "h|" + nonce + "|" + port)) ? (int) port : 0;
    }

    /** What the new device asks for when it opens a line. */
    static String path(String number, String nonce) { return "/ask?n=" + nonce + "&m=" + tag(number, "ask|" + nonce); }

    /** Whether a line with this path is a request to join at all. */
    static boolean isAsk(String target) { return target != null && target.startsWith("/ask?"); }

    /** Whether a line with this path comes from somebody who knows the number. */
    static boolean mayAsk(String target, String number) {
        if (number == null || number.isEmpty() || !isAsk(target) || target.length() > MAX_PATH) return false;
        // As on the PC the first value of each field counts. Extra query fields do not change the proof.
        String nonce = null, proof = null;
        for (String field : target.substring("/ask?".length()).split("&")) {
            int at = field.indexOf('=');
            String key = at < 0 ? field : field.substring(0, at);
            String value = at < 0 ? "" : field.substring(at + 1);
            if ("n".equals(key) && nonce == null) nonce = value;
            if ("m".equals(key) && proof == null) proof = value;
        }
        return Keys.isLetters(nonce, NONCE, NONCE) && Keys.isLetters(proof, TAG, TAG) && same(proof, tag(number, "ask|" + nonce));
    }

    private static Map<String, Object> value(byte[] message, String kind) {
        if (message.length > NearWords.MAX_MESSAGE) return null;
        try {
            Map<String, Object> value = Json.object(new String(message, StandardCharsets.UTF_8));
            return Double.valueOf(1).equals(value.get("v")) && kind.equals(value.get("t")) && Keys.isLetters(value.get("n"), NONCE, NONCE) && Keys.isLetters(value.get("m"), TAG, TAG) ? value : null;
        } catch (RuntimeException unreadable) { return null; }
    }

    private static boolean same(Object given, String tag) { return given instanceof String && MessageDigest.isEqual(Crypto.utf8((String) given), Crypto.utf8(tag)); }

    private static String tag(String number, String text) { return Crypto.b64url(Crypto.hmac(Crypto.utf8(number), Crypto.utf8("wf-my-id-near-v1|" + text))); }
}
