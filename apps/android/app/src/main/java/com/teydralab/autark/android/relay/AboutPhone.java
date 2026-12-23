// Owns: what this phone says about itself when it pairs (22.12.2026, one device is one entry), byte for byte as
// apps/desktop/src/shared/company/about.ts: the companies it holds already (their public keys), its device mark – a hash
// of the value only this device has (ANDROID_ID), the same after a reinstall – and `back`, its signed way back to a company
// it deleted, which lets it in there without an Accept (Proofs.back, 23.12.2026). It goes along with every wait (remote3
// `about`), sealed under the pairing's session key with a label of its own: the meeting server reads neither. A PC from
// before does not read it. Without it one phone came in twice: an Accept for the account made a second row in a company the
// phone already held.
// Never: the raw value outside mark(), or a second text sealed for one pairing (its key and counter are used once).
package com.teydralab.autark.android.relay;

import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class AboutPhone {
    private AboutPhone() {}

    /** At most this many companies are named (about.ts HAVE_MAX: a longer list is dropped there whole). */
    static final int HAVE_MAX = 100;

    /** The mark of the Android device whose own value is `value`; null without one. */
    public static String mark(String value) {
        if (value == null || value.isEmpty()) return null;
        try { return Crypto.b64url(MessageDigest.getInstance("SHA-256").digest(Crypto.utf8("autark-mark-v1|android|" + value))); }
        catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    /** Sealed once per pairing and repeated as it is with every wait; null when there is nothing to say. */
    static String seal(byte[] sessionKey, byte[] transcript, List<String> have, String mark, Map<String, Object> back) {
        Map<String, Object> about = Json.map();
        if (have != null && !have.isEmpty()) about.put("have", new ArrayList<Object>(have.subList(0, Math.min(have.size(), HAVE_MAX))));
        if (mark != null) about.put("mark", mark);
        if (back != null) about.put("back", back);
        if (about.isEmpty()) return null;
        return Crypto.b64url(Crypto.seal(Crypto.hkdf(sessionKey, transcript, "wf-about-v1 seal", 32), 0, Crypto.utf8(Json.write(about))));
    }
}
