// Owns: what the meeting server's answer to a number (My ID, 24.12.2026) is worth, as personIn in the desktop's
// runtime/devices/rendezvous/relay-wire.ts: the key it names gives these very digits, the signatures lead from it to each device, and each
// device signed the box key that asks are sealed for. The server could name anybody; what it cannot do is show another person's device as
// one of this person's. Neither can it say who is still in: only the person's own list does.
// Never: the connection, who may join.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class Found {
    /** So many devices of one person the server names. */
    private static final int MOST = 8;
    /** And so many of them behind one address: an answer with fewer has left nobody out. */
    private static final int MOST_BEHIND_ONE = 4;
    private static final int MAX_BOX = 64;

    public static final class Device {
        public final String fp;
        public final String pub;
        /** The key an ask to it is sealed for. */
        public final String box;
        public final PersonProof proof;
        private Device(String pub, String box, PersonProof proof) { this.fp = Whom.fingerprintOf(pub); this.pub = pub; this.box = box; this.proof = proof; }
    }

    public final String root;
    public final List<Device> devices;
    /** The server had room for more than it named: a device that is not here is not there now. */
    public final boolean whole;

    private Found(String root, List<Device> devices, boolean whole) { this.root = root; this.devices = Collections.unmodifiableList(devices); this.whole = whole; }

    /** The devices in the answer `reply` for the number `digits` that show all three; null: none does. */
    public static Found in(Map<String, Object> reply, String digits, Verify verify) {
        Object root = reply.get("root");
        Object entries = reply.get("entries");
        if (!Keys.isKey(root) || !(entries instanceof List) || !PersonProof.numberOf(PersonProof.longOf((String) root)).equals(digits)) return null;
        List<?> rows = (List<?>) entries;
        List<Device> devices = new ArrayList<>();
        for (Object row : rows.subList(0, Math.min(MOST, rows.size()))) {
            Device device = row instanceof Map ? device((String) root, (Map<?, ?>) row, devices, verify) : null;
            if (device != null) devices.add(device);
        }
        return devices.isEmpty() ? null : new Found((String) root, devices, rows.size() < MOST_BEHIND_ONE);
    }

    private static Device device(String root, Map<?, ?> row, List<Device> before, Verify verify) {
        Object pub = row.get("pub");
        Object box = row.get("box");
        if (!Keys.isKey(pub) || !isBox(box) || !(row.get("boxSig") instanceof String)) return null;
        for (Device other : before) if (other.pub.equals(pub)) return null;
        if (!Keys.signedBy(verify, (String) pub, "wf-relay-v1|box|" + box, (String) row.get("boxSig"))) return null;
        PersonProof proof = PersonProof.ok(Json.map("root", root, "links", row.get("links")), (String) pub, verify);
        return proof == null ? null : new Device((String) pub, (String) box, proof);
    }

    private static boolean isBox(Object box) {
        if (!(box instanceof String) || ((String) box).length() > MAX_BOX) return false;
        try { return Crypto.fromB64url((String) box).length == 32; } catch (IllegalArgumentException error) { return false; }
    }
}
