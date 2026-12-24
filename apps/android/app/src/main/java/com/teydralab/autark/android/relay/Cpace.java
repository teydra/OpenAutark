// Owns: the functions of CPace (draft-irtf-cfrg-cpace-21, suite CPACE-X25519-SHA512, a first and a second side, key confirmation of its
// section 10.4), byte for byte as apps/desktop/src/shared/link/cpace.ts, where the why stands (vectors: test/relay/ProofVectorsTest, the
// draft's own among them). The names are the draft's. Never: messages, order or randomness; nothing outside DigitProof calls it.
package com.teydralab.autark.android.relay;

import java.io.ByteArrayOutputStream;
import java.util.Arrays;

final class Cpace {
    private static final byte[] DSI = Crypto.utf8("CPace255");
    private static final byte[] DSI_ISK = Crypto.utf8("CPace255_ISK");
    /** SHA-512 reads blocks of 128 bytes: the secret fills the first one alone. */
    private static final int BLOCK = 128;

    private Cpace() {}

    /** Length first (LEB128), then the bytes: two different lists never give the same text. */
    static byte[] lvCat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            int rest = part.length;
            do { out.write((rest & 0x7f) | (rest > 0x7f ? 0x80 : 0)); rest >>= 7; } while (rest > 0);
            out.write(part, 0, part.length);
        }
        return out.toByteArray();
    }

    /** generator_string of the draft: the secret `prs`, what both sides know (`ci`) and the session `sid`. */
    static byte[] generatorString(byte[] prs, byte[] ci, byte[] sid) {
        int pad = Math.max(0, BLOCK - 1 - lvCat(prs).length - lvCat(DSI).length);
        return lvCat(DSI, prs, new byte[pad], ci, sid);
    }

    /** The generator g of one session: only who has the same `prs`, `ci` and `sid` gets the same one. */
    static byte[] generator(byte[] prs, byte[] ci, byte[] sid) {
        return Elligator.map(Arrays.copyOf(Crypto.sha512(generatorString(prs, ci, sid)), 32));
    }

    /** What a side said: its point Y and its associated data AD. */
    static final class Said {
        final byte[] y;
        final byte[] ad;
        Said(byte[] y, byte[] ad) { this.y = y; this.ad = ad; }
        byte[] text() { return lvCat(y, ad); }
    }

    /**
     * The intermediate session key: from the own scalar, the other side's point and both messages, the first side's before the
     * second's. Throws for a point that would give every scalar the same result (all zero, the draft's abort).
     */
    static byte[] sessionKey(byte[] scalar, byte[] other, byte[] sid, Said first, Said second) {
        return Crypto.sha512(Crypto.concat(lvCat(DSI_ISK, sid, Crypto.x25519(scalar, other)), first.text(), second.text()));
    }

    /** A side's proof that it has the session key: a MAC over what this side said. */
    static byte[] confirmation(byte[] isk, byte[] sid, Said said) {
        return Crypto.hmac(Crypto.sha512(Crypto.concat(Crypto.utf8("CPaceMac"), sid, isk)), said.text());
    }
}
