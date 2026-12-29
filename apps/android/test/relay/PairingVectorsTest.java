// Owns: the proof that the phone's pairing without a server (ProofV2, 29.12.2026) is byte-exact with the desktop's and refuses what the
// desktop refuses. It reads apps/desktop/test/link-vectors/proof-v2.json: a whole ceremony for a new device, a friend and a company, the
// words that must not be taken, each with the check that says so first, and wrong digits. The desktop runs the same file in
// test/unit/link/pairing.test.ts. Never: a network test, messages or tries.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.person.Entry;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class PairingVectorsTest {
    private static int assertions;
    private static final Map<String, Map<String, Object>> KEYS = new LinkedHashMap<>(), CEREMONIES = new LinkedHashMap<>();

    public static void main(String[] args) throws Exception {
        byte[] file = Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", "proof-v2.json"));
        Map<String, Object> v = Json.object(new String(file, StandardCharsets.UTF_8));
        for (Object key : (List<?>) v.get("keys")) KEYS.put(text(key, "name"), cast(key));
        for (Object one : (List<?>) v.get("ceremonies")) CEREMONIES.put(text(one, "want"), cast(one));
        equal("[device, person, company]", CEREMONIES.keySet().toString());
        for (Map<String, Object> one : CEREMONIES.values()) ceremony(one);
        List<?> wrong = (List<?>) v.get("wrong"), digits = (List<?>) v.get("digits");
        equal("25 2", wrong.size() + " " + digits.size());
        for (Object row : wrong) {
            Map<String, Object> in = CEREMONIES.get(text(row, "in")), word = cast(cast(row).get("word"));
            Object sought = cast(row).get("sought");
            equal(text(row, "why") + ": " + text(row, "no"), text(row, "why") + ": " + check(in, word, sought == null ? null : cast(sought)));
        }
        for (Object row : digits) wrongDigits(cast(row));
        secrets();
        System.out.println("PairingVectorsTest: " + assertions + " assertions passed");
    }

    // ------------------------------------------------------------------ a whole ceremony

    private static ProofV2.Talk talk(Map<String, Object> on) {
        Map<String, Object> asks = cast(on.get("asks")), takes = cast(on.get("takes"));
        return new ProofV2.Talk(hex(text(asks, "q")), Crypto.fromB64url(text(asks, "rk")), Crypto.fromB64url(text(takes, "ak")), text(on, "kind"), text(on, "want"), text(on.get("began"), "place"));
    }

    private static Map<String, Object> word(Map<String, Object> on, String from, String w) {
        for (Object row : (List<?>) on.get("words")) if (text(row, "from").equals(from) && text(cast(row).get("word"), "w").equals(w)) return cast(cast(row).get("word"));
        throw new AssertionError("no word " + w);
    }

    private static ProofV2.Session session(Map<String, Object> on, boolean asker) {
        Map<String, Object> s = cast(on.get("steps")), who = word(on, "taker", "who");
        return ProofV2.conclude(talk(on), hex(text(s, asker ? "askerScalar" : "takerScalar")), hex(text(s, "askerY")), hex(text(s, "takerY")), asker, text(who, "id"), text(who, "key"));
    }

    private static void ceremony(Map<String, Object> on) {
        Map<String, Object> s = cast(on.get("steps")), reply = cast(on.get("reply")), signed = cast(on.get("signed"));
        ProofV2.Talk talk = talk(on);
        byte[] secret = hex(text(s, "secret"));
        equal(text(on.get("asks"), "rk"), Crypto.b64url(publicOf(hex(text(reply, "asker")))));
        equal(text(on.get("takes"), "ak"), Crypto.b64url(publicOf(hex(text(reply, "taker")))));
        if (text(on, "want").equals("device")) equal(text(s, "secret"), Crypto.hex(ProofV2.secret(text(on.get("began"), "digits"))));
        if (text(on, "want").equals("company")) {
            byte[][] parts = ProofV2.codeParts(text(on.get("began"), "last43"));
            equal(text(s, "secret"), Crypto.hex(parts[1]));
            equal(text(cast(on.get("began")).get("sought"), "bind"), Crypto.hex(parts[0]));
        }
        equal(text(s, "channel"), Crypto.hex(ProofV2.channel(talk)));
        equal(text(s, "generator"), Crypto.hex(Cpace.generator(secret, ProofV2.channel(talk), talk.q)));
        equal(text(s, "askerY"), Crypto.hex(ProofV2.point(secret, talk, hex(text(s, "askerScalar")))));
        equal(text(s, "takerY"), Crypto.hex(ProofV2.point(secret, talk, hex(text(s, "takerScalar")))));
        for (boolean asker : new boolean[] {true, false}) {
            ProofV2.Session session = session(on, asker);
            equal(text(s, "session"), Crypto.hex(session.session));
            equal(text(s, "askerProof"), Crypto.hex(session.askerProof));
            equal(text(s, "takerProof"), Crypto.hex(session.takerProof));
            equal(text(s, "join"), session.join);
        }
        String q = text(on.get("asks"), "q"), rk = text(on.get("asks"), "rk"), ak = text(on.get("takes"), "ak");
        Map<String, Object> who = word(on, "taker", "who"), mine = word(on, "asker", "mine");
        signs(cast(signed.get("who")), ProofV2.signedText("who", q, rk, ak, text(who, "y")), text(who, "sig"));
        signs(cast(signed.get("mine")), ProofV2.signedText("mine", q, rk, ak, text(word(on, "asker", "point"), "y")), text(mine, "sig"));
        if (signed.containsKey("join")) {
            String id = text(who, "id"), key = text(who, "key"), me = text(mine, "key"), join = text(s, "join");
            signs(cast(signed.get("join")), Entry.joinText(id, key, me, join), text(mine, "joinSig"));
            signs(cast(signed.get("add")), Entry.addText(id, key, me, join), null);
            Map<String, Object> add = ProofV2.add(id, key, me, join, text(signed.get("add"), "signature"), text(mine, "joinSig"));
            yes(((List<?>) word(on, "taker", "done").get("list")).contains(add));
        }
        if (signed.containsKey("note")) {
            Map<String, Object> done = word(on, "taker", "done"), back = word(on, "asker", "done");
            signs(cast(signed.get("note")), ProofV2.friendText(text(who, "id"), text(mine, "id"), text(who, "key")), text(done.get("note"), "signed"));
            signs(cast(signed.get("noteBack")), ProofV2.friendText(text(mine, "id"), text(who, "id"), text(mine, "key")), text(back.get("note"), "signed"));
            yes(ProofV2.noteHolds(back.get("note"), text(mine, "id"), text(who, "id"), text(mine, "key")));
            yes(!ProofV2.noteHolds(back.get("note"), text(who, "id"), text(mine, "id"), text(mine, "key")));
        }
        for (String w : new String[] {"who", "mine", "done"}) equal("null", "" + check(on, word(on, w.equals("mine") ? "asker" : "taker", w), null));
        // the same words read for another purpose, or by a taker with another number, hold nothing
        for (String want : new String[] {"device", "person", "company"}) {
            if (!want.equals(text(on, "want")) && (want.equals("company") || text(on, "want").equals("company"))) equal("chain", ProofV2.checkWho(who, q, rk, ak, want, sought(on, null)));
        }
    }

    private static void signs(Map<String, Object> row, String text, String sent) {
        equal(text(row, "text"), text);
        equal(text(row, "signature"), Crypto.b64url(Crypto.sign(hex(text(KEYS.get(text(row, "by")), "seed")), Crypto.utf8(text))));
        if (sent != null) equal(text(row, "signature"), sent);
    }

    // ------------------------------------------------------------------ the checks

    private static ProofV2.Sought sought(Map<String, Object> on, Map<String, Object> other) {
        Map<String, Object> is = other != null ? other : cast(cast(on.get("began")).get("sought"));
        String place = text(on.get("began"), "place");
        if (other == null && place.equals("qr")) return ProofV2.Sought.fingerprint(hex(text(is, "fingerprint")));
        if (other == null && place.equals("code")) return ProofV2.Sought.bind(hex(text(is, "bind")));
        return ProofV2.Sought.number(text(is, "number"));
    }

    /** What the side that gets `word` says to it. */
    private static String check(Map<String, Object> on, Map<String, Object> word, Map<String, Object> sought) {
        String q = text(on.get("asks"), "q"), rk = text(on.get("asks"), "rk"), ak = text(on.get("takes"), "ak"), want = text(on, "want");
        Map<String, Object> who = word(on, "taker", "who"), mine = word(on, "asker", "mine");
        String id = text(who, "id"), key = text(who, "key");
        switch (text(word, "w")) {
            case "who": return ProofV2.checkWho(word, q, rk, ak, want, sought(on, sought));
            case "mine": return ProofV2.checkMine(word, q, rk, ak, want, text(word(on, "asker", "point"), "y"), id, key, session(on, false));
            default: return ProofV2.checkDone(word, want, id, key, text(mine, "key"), Json.str(mine, "id"), text(on.get("steps"), "join"));
        }
    }

    private static void wrongDigits(Map<String, Object> row) {
        Map<String, Object> on = CEREMONIES.get(text(row, "in")), s = cast(on.get("steps")), who = word(on, "taker", "who");
        byte[] scalar = hex(text(s, "askerScalar")), askerY = ProofV2.point(ProofV2.secret(text(row, "digits")), talk(on), scalar);
        equal(text(row, "askerY"), Crypto.hex(askerY));
        String no;
        try {
            ProofV2.Session mine = ProofV2.conclude(talk(on), scalar, askerY, hex(text(row, "takerY")), true, text(who, "id"), text(who, "key"));
            equal(text(row, "takerProofExpected"), Crypto.hex(mine.takerProof));
            ProofV2.Session theirs = ProofV2.conclude(talk(on), hex(text(s, "takerScalar")), askerY, hex(text(row, "takerY")), false, text(who, "id"), text(who, "key"));
            equal(text(row, "takerProofSent"), Crypto.hex(theirs.takerProof));
            no = ProofV2.proofHolds(mine.takerProof, Crypto.b64url(theirs.takerProof)) ? "" : "proof";
        } catch (RuntimeException bad) { no = "point"; }
        equal(text(row, "no"), no);
    }

    private static void secrets() {
        for (String digits : new String[] {null, "", "123", "12345", "12a4", "１２３４"}) yes(!ProofV2.isDigits(digits));
        yes(ProofV2.isDigits("0000"));
        String code = text(CEREMONIES.get("company").get("began"), "last43");
        yes(ProofV2.codeParts(null) == null && ProofV2.codeParts(code.substring(1)) == null && ProofV2.codeParts(code + "A") == null);
        yes(!ProofV2.proofHolds(new byte[32], null) && ProofV2.proofHolds(new byte[32], Crypto.b64url(new byte[32])));
        yes(!ProofV2.proofHolds(new byte[32], Crypto.b64url(new byte[32]).substring(0, 42) + "B")); // the same bytes in another spelling
    }

    // ------------------------------------------------------------------ helpers

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }
    private static String text(Object map, String name) {
        String is = Json.str(cast(map), name);
        if (is == null) throw new AssertionError("no " + name);
        return is;
    }
    /** The public key of an X25519 secret: the secret times the base point 9. */
    private static byte[] publicOf(byte[] secret) {
        byte[] nine = new byte[32];
        nine[0] = 9;
        return Crypto.x25519(secret, nine);
    }
    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }
    private static void yes(boolean is) { assertions++; if (!is) throw new AssertionError("assertion " + assertions); }
    private static void equal(String expected, String actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
