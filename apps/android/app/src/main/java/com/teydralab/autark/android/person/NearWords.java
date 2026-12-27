// Owns: the question and the answer with which a person's own devices find each other on one network without the internet (My ID,
// 24.12.2026), as the desktop's runtime/person/near.ts: { v, t, n, p, m }, a random value, a port and a check value over both with the long
// form of the My ID as its key. They name no person, no device and no company; whom one is from is found by trying the few it may be.
// The check only keeps the network quiet. It is no proof: whoever knows the number can look its root up at the server. Who somebody is, the
// line proves that is dialed next.
// Never: the sockets, how many are looked at in a second, whether an answer fits a question of this phone.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;

public final class NearWords {
    public static final int PORT = 47_814;
    public static final int MAX_MESSAGE = 512;
    private static final int NONCE = 22;
    private static final int TAG = 43;

    /** An answer names the nonce of the question it is for. */
    public final boolean answers;
    public final String nonce;
    /** Where the sender takes lines. */
    public final int port;
    private final String tag;

    private NearWords(boolean answers, String nonce, int port, String tag) { this.answers = answers; this.nonce = nonce; this.port = port; this.tag = tag; }

    /** A random value for a new question. */
    public static String newNonce(Chance chance) { return Crypto.b64url(chance.bytes(16)); }

    /** The message to send. `fp`: the fingerprint of the device that sends it. */
    public static byte[] say(boolean answers, String nonce, int port, String longForm, String fp) {
        return Crypto.utf8(Json.write(Json.map("v", 1, "t", kind(answers), "n", nonce, "p", port, "m", tagOf(longForm, answers, nonce, port, fp))));
    }

    /** What came in, or null when it is none of these. */
    public static NearWords in(byte[] message, int length) {
        if (length > MAX_MESSAGE) return null;
        try {
            Map<String, Object> value = Json.object(new String(message, 0, length, StandardCharsets.UTF_8));
            Object kind = value.get("t");
            Object port = value.get("p");
            if (!Double.valueOf(1).equals(value.get("v")) || !("q".equals(kind) || "a".equals(kind)) || !(port instanceof Double)) return null;
            if (!Keys.isLetters(value.get("n"), NONCE, NONCE) || !Keys.isLetters(value.get("m"), TAG, TAG)) return null;
            int number = ((Double) port).intValue();
            if (number != (Double) port || number < 1024 || number > 65_535) return null;
            return new NearWords("a".equals(kind), (String) value.get("n"), number, (String) value.get("m"));
        } catch (RuntimeException unreadable) { return null; }
    }

    /** Which of these fingerprints it is from; null: none, so nobody is answered and nobody dialed. */
    public String from(String longForm, Iterable<String> known) {
        for (String fp : known) if (MessageDigest.isEqual(Crypto.utf8(tag), Crypto.utf8(tagOf(longForm, answers, nonce, port, fp)))) return fp;
        return null;
    }

    private static String kind(boolean answers) { return answers ? "a" : "q"; }

    private static String tagOf(String longForm, boolean answers, String nonce, int port, String fp) {
        return Crypto.b64url(Crypto.hmac(Crypto.utf8(longForm), Crypto.utf8("wf-my-id-near-v1|" + kind(answers) + "|" + nonce + "|" + port + "|" + fp)));
    }
}
