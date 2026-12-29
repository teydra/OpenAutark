// A key of this phone while the process runs (My ID, 24.12.2026): made, sealed for the record, and opened again, as the desktop's
// runtime/person/own.ts. The key speaks only where it was made. A PC puts a mark of the machine beside it; a phone needs none: what
// seals it lives in this phone's Keystore, and on a phone the record was copied to, that one says so (Seal.Elsewhere).
// Why a key could not be sealed or opened stays unsaid: such an error could carry a piece of it.
// Owns: those steps. Never: what is signed (Speaker), the file (PersonRecord).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.util.Arrays;

final class Own {
    /** The public half as a list spells it. */
    final String key;
    private final byte[] seed;

    private Own(byte[] seed) { this.seed = seed; this.key = Crypto.b64url(Crypto.ed25519Public(seed)); }

    /** A key that never comes to a disk: the one a My ID begins with (Speaker.begin). */
    static Own fleeting(Chance chance) { return new Own(chance.bytes(32)); }

    String sign(byte[] data) { return Crypto.b64url(Crypto.sign(seed, data)); }
    /** What this key and that one share (find.Roots). */
    byte[] pairRoot(byte[] theirs) { return com.teydralab.autark.android.relay.find.Roots.pair(seed, theirs); }
    String sign(String text) { return sign(Crypto.utf8(text)); }

    static final class Made {
        final Own own;
        final KeyRow row;
        private Made(Own own, KeyRow row) { this.own = own; this.row = row; }
    }

    /** A new key and its row, sealed and opened again once: one that will not open is found out now, not after the next start. */
    static Made made(Seal seal, Chance chance) {
        Own own = fleeting(chance);
        byte[] sealed;
        try {
            sealed = seal.seal(own.seed.clone());
            if (!Arrays.equals(seal.open(sealed), own.seed)) sealed = null;
        } catch (Exception unsaid) { sealed = null; }
        if (sealed == null) throw new PersonError("unavailable", "This phone cannot keep a key safely right now. Try again.");
        return new Made(own, new KeyRow(own.key, sealed, seal.id(), null, null, null));
    }

    /** `own`, or null: it does not open here, now or ever. `elsewhere`: the key store says it has no such key (PersonStore believes it later). */
    static final class Opened {
        final Own own;
        final boolean elsewhere;
        private Opened(Own own, boolean elsewhere) { this.own = own; this.elsewhere = elsewhere; }
    }

    static Opened opened(KeyRow row, Seal seal) {
        if (!row.seal.equals(seal.id())) return new Opened(null, false);
        try {
            byte[] seed = seal.open(row.sealed);
            Own own = seed.length == 32 ? new Own(seed) : null;
            return new Opened(own != null && own.key.equals(row.key) ? own : null, false);
        } catch (Seal.Elsewhere notHere) {
            return new Opened(null, true);
        } catch (Exception unsaid) { return new Opened(null, false); }
    }
}
