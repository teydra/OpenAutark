// Owns: the arithmetic of a pairing without a server (29.12.2026), one for "my new device", "a friend", "join a company", the QR and the
// join code, byte for byte as apps/desktop/src/shared/link/typed/proof.ts, where the why of every rule stands:
//   asker -> taker  ask   { q, rk, kind, want }       taker -> asker  take { q, ak }
//   asker -> taker  point { y }                       taker -> asker  who  { y, proof, id, key, sig, chain }
//   asker -> taker  mine  { proof, key, sig, … }      taker -> asker  done { … }
// The secret (four digits, the QR's value or the code's last 16 bytes) goes into CPace (Cpace), so a wrong one is one guess and tells
// nothing more. Each check answers with the first thing that is wrong; null: it holds. The words come in as relay/find/Messages read them.
// Vectors: apps/desktop/test/link-vectors/proof-v2.json (test/relay/PairingVectorsTest).
// Never: messages, time, how many tries there are, which key was removed (the caller asks between `who` and the proof), or storage.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.person.DeviceList;
import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.person.Keys;
import com.teydralab.autark.android.person.PersonProof;
import com.teydralab.autark.android.person.Signatures;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

public final class ProofV2 {
    /** What is wanted: `want` of the `ask`. */
    public static final String DEVICE = "device", PERSON = "person", COMPANY = "company";
    private static final byte[] NONE = new byte[0];

    private ProofV2() {}

    /** What both sides know from `ask` and `take`. `place`: the nine digits, `qr` or `code`. */
    public static final class Talk {
        final byte[] q, rk, ak;
        final String kind, want, place;
        public Talk(byte[] q, byte[] rk, byte[] ak, String kind, String want, String place) {
            if (q.length != 16 || rk.length != 32 || ak.length != 32 || !place.matches("[0-9]{9}|qr|code")) throw new IllegalArgumentException("not a talk");
            this.q = q; this.rk = rk; this.ak = ak; this.kind = kind; this.want = want; this.place = place;
        }
    }

    /** What a side has worked out: the 64 bytes `grant` is sealed under, both proofs, and the value of the `add` this pairing gives. */
    public static final class Session {
        public final byte[] session, askerProof, takerProof;
        public final String join;
        Session(byte[] session, byte[] askerProof, byte[] takerProof, String join) { this.session = session; this.askerProof = askerProof; this.takerProof = takerProof; this.join = join; }
    }

    /** What the asker holds about the taker it looks for: the number it typed, the fingerprint in the QR, or the bind in the join code. */
    public static final class Sought {
        private final String number;
        private final byte[] fingerprint, bind;
        private Sought(String number, byte[] fingerprint, byte[] bind) { this.number = number; this.fingerprint = fingerprint; this.bind = bind; }
        public static Sought number(String number) { return new Sought(number, null, null); }
        public static Sought fingerprint(byte[] fingerprint) { return new Sought(null, fingerprint.clone(), null); }
        public static Sought bind(byte[] bind) { return new Sought(null, null, bind.clone()); }
    }

    // ------------------------------------------------------------------ the secret and the proofs

    public static boolean isDigits(String digits) { return digits != null && digits.matches("[0-9]{4}"); }

    /** The digits as they go into CPace; the other two secrets are bytes already. */
    public static byte[] secret(String digits) {
        if (!isDigits(digits)) throw new IllegalArgumentException("not the digits of a request");
        return Crypto.utf8(digits);
    }

    /** The last 43 characters of a join code: 16 bytes that name its maker (`bind`) and the 16 secret ones; null: no code. */
    public static byte[][] codeParts(String last43) {
        byte[] bytes = bytes32(last43);
        return bytes == null ? null : new byte[][] {Arrays.copyOf(bytes, 16), Arrays.copyOfRange(bytes, 16, 32)};
    }

    /** CPace's channel identifier: what this pairing is about. */
    static byte[] channel(Talk on) {
        return Cpace.lvCat(Crypto.utf8("wf-proof-v2"), Crypto.utf8(on.want), Crypto.utf8(on.kind), Crypto.utf8(on.place), on.rk, on.ak);
    }

    /** A side's point `y`. `scalar`: new for each take, never used again. */
    public static byte[] point(byte[] secret, Talk on, byte[] scalar) { return Crypto.x25519(scalar, Cpace.generator(secret, channel(on), on.q)); }

    /** What a side works out from its scalar and the other's point. A bad point throws, which counts like a wrong proof. */
    public static Session conclude(Talk on, byte[] scalar, byte[] askerY, byte[] takerY, boolean asker, String takerId, String takerKey) {
        byte[] id = bytes32(takerId), key = bytes32(takerKey);
        if (id == null || key == null) throw new IllegalArgumentException("bad key");
        Cpace.Said first = new Cpace.Said(askerY, NONE), second = new Cpace.Said(takerY, Cpace.lvCat(id, key));
        byte[] session = Cpace.sessionKey(scalar, asker ? takerY : askerY, on.q, first, second);
        return new Session(session, Cpace.confirmation(session, on.q, first), Cpace.confirmation(session, on.q, second),
            Crypto.b64url(Crypto.hkdf(session, NONE, "wf-proof-v2 join", 16)));
    }

    /** Whether `proof` of a word is this one, in constant time. */
    public static boolean proofHolds(byte[] expected, Object proof) {
        byte[] given = bytes32(proof);
        return given != null && MessageDigest.isEqual(expected, given);
    }

    /** 32 bytes in their one spelling (base64url without padding); null: anything else. */
    static byte[] bytes32(Object value) {
        if (!(value instanceof String) || !((String) value).matches(Proofs.KEY)) return null;
        byte[] out = Crypto.fromB64url((String) value);
        return out.length == 32 && Crypto.b64url(out).equals(value) ? out : null;
    }

    // ------------------------------------------------------------------ what is signed

    /** What `sig` in `who` and `mine` signs; each value as it stands in the messages, `y` the signer's own. */
    public static String signedText(String word, String q, String rk, String ak, String y) { return "wf-" + word + "-v2|" + q + "|" + rk + "|" + ak + "|" + y; }

    /** What device `by` signs: the person `me` is friends with the person `them`. */
    public static String friendText(String me, String them, String by) { return "wf-friend-v1|" + me + "|" + them + "|" + by; }

    /** A note exactly for these two persons, signed by this device. */
    public static boolean noteHolds(Object note, String me, String them, String by) {
        if (!(note instanceof Map) || !Keys.isKey(them) || me.equals(them)) return false;
        Map<?, ?> is = (Map<?, ?>) note;
        return me.equals(is.get("me")) && them.equals(is.get("them")) && by.equals(is.get("by")) && signed(by, friendText(me, them, by), is.get("signed"));
    }

    private static boolean signed(String key, String text, Object sig) { return sig instanceof String && Keys.signedBy(Signatures::fits, key, text, (String) sig); }

    /**
     * Whether `chain` leads from the person's root key `id` to the device key `key`: `open`, then each `add` signed by the device
     * before it. That a device on the way was removed later does not show here: only a list says that.
     */
    static boolean personChainHolds(Object chain, String id, String key) {
        if (!(chain instanceof List)) return false;
        String last = null;
        for (Object value : (List<?>) chain) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null || !entry.root.equals(id)) return false;
            if (last == null ? entry.kind != Entry.Kind.OPEN : entry.kind != Entry.Kind.ADD || !entry.by.equals(last)) return false;
            last = entry.key;
        }
        return last != null && last.equals(key);
    }

    /** For a company the one certificate of `key`, signed by the company key `id`. */
    static boolean companyChainHolds(Object chain, String id, String key) {
        if (!(chain instanceof List) || ((List<?>) chain).size() != 1) return false;
        Proofs.Cert cert = Proofs.cert(((List<?>) chain).get(0), key);
        return cert != null && cert.company.equals(id);
    }

    /** The 16 bytes a join code carries: the company key and the key of the device that made it. */
    static byte[] bind(String company, String device) {
        return Arrays.copyOf(Crypto.sha256(Crypto.concat(Crypto.utf8("wf-invite-v1|bind|"), Crypto.fromB64url(company), Crypto.utf8("|"), Crypto.fromB64url(device))), 16);
    }

    // ------------------------------------------------------------------ the checks, in their order

    private static boolean isSought(Sought sought, String id, String key, String want) {
        if (sought.fingerprint != null) return Arrays.equals(Crypto.sha256(bytes32(key)), sought.fingerprint);
        if (sought.bind != null) return Arrays.equals(bind(id, key), sought.bind);
        return want.equals(COMPANY) ? Crypto.companyMatches(id, sought.number) : PersonProof.numberOf(PersonProof.longOf(id)).equals(sought.number);
    }

    /** The asker, before it looks at the proof: chain, signature, whether it is the one sought. `q`, `rk`, `ak`: as in the messages. */
    public static String checkWho(Map<String, Object> who, String q, String rk, String ak, String want, Sought sought) {
        String id = Json.str(who, "id"), key = Json.str(who, "key");
        if (bytes32(id) == null || bytes32(key) == null) return "chain";
        if (!(want.equals(COMPANY) ? companyChainHolds(who.get("chain"), id, key) : personChainHolds(who.get("chain"), id, key))) return "chain";
        if (!signed(key, signedText("who", q, rk, ak, Json.str(who, "y")), who.get("sig"))) return "sig";
        return isSought(sought, id, key, want) ? null : "id";
    }

    /** The taker: the proof first, then who it is that proved it. `y`: the asker's point, as in `point`. */
    public static String checkMine(Map<String, Object> mine, String q, String rk, String ak, String want, String y, String takerId, String takerKey, Session session) {
        if (!proofHolds(session.askerProof, mine.get("proof"))) return "proof";
        String key = Json.str(mine, "key");
        if (key == null || !signed(key, signedText("mine", q, rk, ak, y), mine.get("sig"))) return "sig";
        if (want.equals(PERSON)) return personChainHolds(mine.get("chain"), Json.str(mine, "id"), key) ? null : "chain";
        Object dev = mine.get("dev");
        if (!(dev instanceof Map) || want.equals(COMPANY) && !key.equals(((Map<?, ?>) dev).get("pub"))) return "dev";
        return !want.equals(DEVICE) || signed(key, Entry.joinText(takerId, takerKey, key, session.join), mine.get("joinSig")) ? null : "joinSig";
    }

    /** The entry that takes a new device in: `yes` is the taker's signature over Entry.addText, `sig` the asker's `joinSig`. */
    public static Map<String, Object> add(String takerId, String takerKey, String key, String join, String yes, String joinSig) {
        return Json.map("t", "add", "root", takerId, "by", takerKey, "key", key, "join", join, "yes", yes, "sig", joinSig);
    }

    /** Whether `list` is the taker's My ID with the new device `me` in it, by exactly this pairing, and neither of the two is out. */
    static boolean listHolds(Object list, String takerId, String takerKey, String me, String join) {
        if (!(list instanceof List) || ((List<?>) list).isEmpty() || !Entry.isJoin(join)) return false;
        List<Entry> entries = new ArrayList<>();
        for (Object value : (List<?>) list) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null) return false;
            entries.add(entry);
        }
        Entry open = entries.get(0);
        if (open.kind != Entry.Kind.OPEN || !open.root.equals(takerId)) return false;
        DeviceList whole = DeviceList.begun(open).joined(entries.subList(1, entries.size()));
        boolean own = false;
        for (Entry entry : whole.entries) own |= entry.kind == Entry.Kind.ADD && entry.by.equals(takerKey) && entry.key.equals(me) && entry.join.equals(join);
        DeviceList.Standing now = whole.standing();
        return whole.entries.size() == entries.size() && own && now.finished == null && now.in.contains(me) && now.in.contains(takerKey);
    }

    /** The asker, before it stores anything. `me`: its device key; `myId`: its R when it wants a friend. A `grant` is only seen to be there: who opens it checks it. */
    public static String checkDone(Map<String, Object> done, String want, String takerId, String takerKey, String me, String myId, String join) {
        if (want.equals(PERSON)) return myId != null && noteHolds(done.get("note"), takerId, myId, takerKey) ? null : "note";
        if (!(done.get("dev") instanceof Map)) return "dev";
        if (want.equals(COMPANY)) return done.get("grant") != null ? null : "grant";
        return listHolds(done.get("list"), takerId, takerKey, me, join) ? null : "list";
    }
}
