// Owns: what the app's library, BouncyCastle, says about a signature and about a point ("My ID", 24.12.2026). Its yes to a signature
// is not enough for a person's list: before it compares the two sides it multiplies them by 8, and then a small part added to a key or
// to a signature, which the owner of any key can do, is gone. The PC compares the sides as they are. So Keys.signedBy asks for the
// points too, as the desktop's apps/desktop/src/shared/person/main-group.ts, where the why stands.
// Never: decides what counts (Keys), private keys, signing.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import org.bouncycastle.math.ec.rfc8032.Ed25519;

public final class Signatures {
    private Signatures() {}

    /** Whether the library takes `sig` as the signature of `key` over the UTF-8 bytes of `text`. */
    public static boolean fits(byte[] key, String text, byte[] sig) { return Crypto.verify(key, Crypto.utf8(text), sig); }

    /**
     * Whether these bytes are a point of the main group, the one all ordinary keys and signatures lie in, 32 of them. The library would read
     * the beginning of a longer value, and it asks for a key, so it leaves out the neutral point; that this one is no key, Keys says.
     */
    static boolean inMainGroup(byte[] point) { return point.length == 32 && (isNeutral(point) || Ed25519.validatePublicKeyFull(point, 0)); }

    /** y = 1, with either sign. */
    private static boolean isNeutral(byte[] point) {
        if (point[0] != 1 || (point[31] & 0x7f) != 0) return false;
        for (int i = 1; i < 31; i++) if (point[i] != 0) return false;
        return true;
    }
}
