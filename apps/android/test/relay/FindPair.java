// Owns: the one pairing ceremony without a server, for each `want`, written a second time from the design's text for FindVectorsTest
// ("Autark without our server", PR 0, 29.12.2026; vectors: apps/desktop/test/link-vectors/proof-v2.json): the numbers of CPace, both
// proofs, the join, the texts under the signatures, and the checks of `who`, `mine` and `done` in the design's order. The parts the app
// has already (Cpace, person/Entry, DeviceList, Proofs) are used as they are. Never: messages and roots (FindBytes). Test code.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.person.DeviceList;
import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.person.Keys;
import com.teydralab.autark.android.person.PersonProof;
import com.teydralab.autark.android.person.Signatures;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

final class FindPair {
    static final byte[] BASE = Arrays.copyOf(new byte[] {9}, 32);

    /** `want`, the public place (9 digits, `qr` or `code`) and the request as it stands in the messages. */
    final String want, place, q, rk, ak;
    final byte[] sid, channel;

    FindPair(String want, String kind, String place, String q, String rk, String ak) {
        this.want = want;
        this.place = place;
        this.q = q;
        this.rk = rk;
        this.ak = ak;
        sid = FindBytes.unhex(q);
        channel = Cpace.lvCat(Crypto.utf8("wf-proof-v2"), Crypto.utf8(want), Crypto.utf8(kind), Crypto.utf8(place), FindBytes.b64u(rk), FindBytes.b64u(ak));
    }

    byte[] generator(byte[] secret) { return Cpace.generator(secret, channel, sid); }

    static byte[] takerData(String id, String key) { return Cpace.lvCat(FindBytes.b64u(id), FindBytes.b64u(key)); }

    /** The 64 bytes both sides get; null for a point that gives zeros. */
    byte[] session(byte[] scalar, byte[] other, byte[] askerY, byte[] takerY, byte[] takerData) {
        try {
            return Cpace.sessionKey(scalar, other, sid, new Cpace.Said(askerY, FindBytes.NONE), new Cpace.Said(takerY, takerData));
        } catch (RuntimeException zeros) { return null; }
    }

    byte[] proof(byte[] session, byte[] y, byte[] data) { return Cpace.confirmation(session, sid, new Cpace.Said(y, data)); }

    static String join(byte[] session) { return Crypto.b64url(Crypto.hkdf(session, FindBytes.NONE, "wf-proof-v2 join", 16)); }

    String whoText(String takerY) { return String.join("|", "wf-who-v2", q, rk, ak, takerY); }

    String mineText(String askerY) { return String.join("|", "wf-mine-v2", q, rk, ak, askerY); }

    static String noteText(Object me, Object them, Object by) { return "wf-friend-v1|" + me + "|" + them + "|" + by; }

    static boolean signed(Object key, String text, Object sig) {
        return Keys.isKey(key) && Keys.isSig(sig) && Keys.signedBy(Signatures::fits, (String) key, text, (String) sig);
    }

    /** True when the My ID entries lead from the person `id` to the device `key`, each step signed by the device before it. */
    static boolean leads(List<?> chain, Object id, Object key) {
        String last = null;
        for (Object value : chain) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null || !entry.root.equals(id) || entry.kind != (last == null ? Entry.Kind.OPEN : Entry.Kind.ADD)) return false;
            if (last != null && !entry.by.equals(last)) return false;
            last = entry.key;
        }
        return last != null && last.equals(key);
    }

    /** The first 16 bytes of a join code: which company, and which of its devices made it. */
    static byte[] bindOf(byte[] company, byte[] device) {
        return Arrays.copyOf(Crypto.sha256(Crypto.concat(Crypto.utf8("wf-invite-v1|bind|"), company, Crypto.utf8("|"), device)), 16);
    }

    private boolean isSought(Map<String, Object> sought, String id, String key) {
        byte[] company = want.equals("company") ? FindBytes.b64u(id) : null;
        if (place.equals("qr")) return Crypto.fingerprint(FindBytes.b64u(key)).equals(sought.get("fingerprint"));
        if (place.equals("code")) return Crypto.hex(bindOf(company, FindBytes.b64u(key))).equals(sought.get("bind"));
        return company == null ? PersonProof.numberOf(PersonProof.longOf(id)).equals(sought.get("number")) : Crypto.companyMatches(id, (String) sought.get("number"));
    }

    /** The asker's look at `who`: null, or what refuses it. `secret` is what the asker showed, scanned or got. */
    String refusedWho(Map<String, Object> who, Map<String, Object> sought, byte[] scalar, byte[] secret) {
        String id = (String) who.get("id"), key = (String) who.get("key"), y = (String) who.get("y");
        List<Object> chain = FindJson.list(who.get("chain"));
        if (want.equals("company")) {
            Proofs.Cert cert = chain.size() == 1 ? Proofs.cert(chain.get(0), key) : null;
            if (cert == null || !cert.company.equals(id)) return "chain";
        } else if (!leads(chain, id, key)) return "chain";
        if (!signed(key, whoText(y), who.get("sig"))) return "sig";
        if (!isSought(sought, id, key)) return "id";
        byte[] mine = Crypto.x25519(scalar, generator(secret)), theirs = FindBytes.b64u(y), data = takerData(id, key);
        byte[] session = session(scalar, theirs, mine, theirs, data);
        if (session == null) return "point";
        return Arrays.equals(proof(session, theirs, data), FindBytes.b64u(who.get("proof"))) ? null : "proof";
    }

    /** The taker's look at `mine`; `id` and `key` are the taker's own. */
    String refusedMine(Map<String, Object> mine, byte[] session, String askerY, String id, String key) {
        if (!Arrays.equals(proof(session, FindBytes.b64u(askerY), FindBytes.NONE), FindBytes.b64u(mine.get("proof")))) return "proof";
        Object theirs = mine.get("key");
        if (!signed(theirs, mineText(askerY), mine.get("sig"))) return "sig";
        Map<String, Object> dev = FindJson.object(mine.get("dev"));
        if (want.equals("person")) return mine.get("chain") != null && leads(FindJson.list(mine.get("chain")), mine.get("id"), theirs) ? null : "chain";
        if (dev == null || (want.equals("company") && !theirs.equals(dev.get("pub")))) return "dev";
        return want.equals("company") || signed(theirs, Entry.joinText(id, key, (String) theirs, join(session)), mine.get("joinSig")) ? null : "joinSig";
    }

    /** One side's look at `done`: `id` and `key` are the other side's, `own` is the reader's own person or device key. */
    String refusedDone(Map<String, Object> done, byte[] session, String id, String key, String own) {
        if (!want.equals("person") && FindJson.object(done.get("dev")) == null) return "dev";
        if (want.equals("company")) return Proofs.openGrant(session, sid, done.get("grant")) == null ? "grant" : null;
        if (want.equals("person")) {
            Map<String, Object> note = FindJson.object(done.get("note"));
            boolean right = note != null && id.equals(note.get("me")) && own.equals(note.get("them")) && key.equals(note.get("by"));
            return right && signed(key, noteText(id, own, key), note.get("signed")) ? null : "note";
        }
        DeviceList list = done.get("list") == null ? null : listOf(FindJson.list(done.get("list")));
        if (list == null || !list.standing().root.equals(id) || !list.standing().in.containsAll(Arrays.asList(own, key))) return "list";
        String join = join(session);
        boolean mine = list.entries.stream().anyMatch(entry -> entry.kind == Entry.Kind.ADD && entry.key.equals(own) && entry.by.equals(key) && entry.join.equals(join));
        return mine ? null : "list";
    }

    /** A My ID list as it travels, every entry well signed; else null. */
    static DeviceList listOf(List<?> values) {
        List<Entry> entries = new ArrayList<>();
        for (Object value : values) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null) return null;
            entries.add(entry);
        }
        return entries.isEmpty() ? null : DeviceList.restored(entries);
    }
}
