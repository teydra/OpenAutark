package com.teydralab.autark.android.phonepc;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.RemotePair;
import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * This phone's place in the company that its own runtime holds: the line that asks for it, and the finished pairing from the answer –
 * the same PhoneConnection.Paired that a typed Company ID ends in (relay/PhonePairing), so everything after it is one way. Asked again
 * with the same seed, the runtime gives the same place again (remote/service.ts linkPhone).
 * Owns: those two lines (apps/desktop src/runtime/remote/attended.ts is the other end). Never: keeps the grant, or lets a word of it
 * into a message: it holds the company's private key.
 */
final class OwnCompany {
    static final class Seat {
        final PhoneConnection.Paired paired;
        /** The runtime's own key among the company's PCs: the one that is on this phone. */
        final String pc;
        private Seat(PhoneConnection.Paired paired, String pc) { this.paired = paired; this.pc = pc; }
    }

    /** What the phone asks with, kept until the pairing is stored: an app that ended in between asks as the same phone. */
    final String seed, device;
    private final String name, pub, mark;

    /** `seed` and `device` null: a new phone. `mark`: what this device is known by (pair/DeviceMark), or null. */
    OwnCompany(String seed, String device, String name, String mark) {
        this.seed = seed != null ? seed : Crypto.b64url(Crypto.newSeed());
        this.device = device != null ? device : RemotePair.newDeviceId();
        this.name = name;
        this.mark = mark;
        this.pub = Crypto.b64url(Crypto.ed25519Public(Crypto.fromB64url(this.seed)));
    }

    /** The line PcRun.phone() sends. */
    String asks() {
        Map<String, Object> phone = Json.map("id", device, "name", name, "pub", pub);
        if (mark != null) phone.put("mark", mark); // so an app that forgot its key stays one entry
        return Json.write(Json.map("phone", phone));
    }

    /** The answer. `known`: the runtime's key from an earlier one, or null. Throws what the person reads. */
    Seat answer(String line, String known) throws IOException {
        Map<String, Object> said;
        try { said = Json.object(line); } catch (RuntimeException broken) { throw new IOException(UNREADABLE); } // without its cause: it may quote the line
        Map<String, Object> grant = map(said.get("grant"));
        if (grant == null) {
            String why = Json.str(said, "why");
            throw new IOException(why == null || why.trim().isEmpty() ? UNREADABLE : why.trim());
        }
        Map<String, Object> phone = map(grant.get("phone"));
        String id = phone == null ? null : Json.str(phone, "deviceId");
        Membership company = Membership.of(grant, pub);
        List<PhoneConnection.Pc> pcs = Membership.pcs(grant);
        String pc = here(company, pcs, known);
        if (id == null || id.isEmpty() || pc == null) throw new IOException(UNREADABLE);
        return new Seat(new PhoneConnection.Paired(ConnectionAddress.DEFAULT_RELAY, seed, id, pcs, company), pc);
    }

    static final String UNREADABLE = "The company on this phone gave an answer this app cannot read. Update Autark, then try again.";

    /** The runtime signed this phone's row itself; one that was listed before may bear another PC's name, then `known` says it. */
    private static String here(Membership company, List<PhoneConnection.Pc> pcs, String known) {
        if (company == null) return null;
        for (PhoneConnection.Pc pc : pcs) if (pc.fingerprint.equals(known)) return known;
        for (PhoneConnection.Pc pc : pcs) if (pc.publicKey.equals(Json.str(company.row, "by"))) return pc.fingerprint;
        return pcs.size() == 1 ? pcs.get(0).fingerprint : null;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return value instanceof Map ? (Map<String, Object>) value : null; }
}
