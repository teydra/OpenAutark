// Owns: the envelope the public relays carry (29.12.2026): a Nostr event (NIP-01) of kind 21059, which they pass on and do not keep,
// with one `p` tag for the topic, signed (BIP-340) by a key made for this one event, so no two of them show the same sender.
// Never: what stands sealed in the content (Roots, Messages), or sending it (Line).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.math.BigInteger;
import org.bouncycastle.asn1.x9.X9ECParameters;
import org.bouncycastle.crypto.ec.CustomNamedCurves;
import org.bouncycastle.math.ec.ECPoint;

final class Event {
    static final int KIND = 21059;
    private static final X9ECParameters CURVE = CustomNamedCurves.getByName("secp256k1");

    /** `text`: the whole line for a relay. `id`: what its OK names. */
    final String id, text;

    private Event(String id, String text) { this.id = id; this.text = text; }

    static Event of(String topic, String content, long at) { return of(topic, content, at, secret(), Crypto.random(32)); }

    static Event of(String topic, String content, long at, byte[] secret, byte[] aux) {
        String pub = Strict.hex(publicKey(secret)), tags = "[[\"p\",\"" + topic + "\"]]";
        byte[] id = Crypto.sha256(Strict.utf8("[0,\"" + pub + "\"," + at + "," + KIND + "," + tags + ",\"" + content + "\"]")); // all ASCII, nothing to escape
        String hex = Strict.hex(id);
        return new Event(hex, "[\"EVENT\",{\"id\":\"" + hex + "\",\"pubkey\":\"" + pub + "\",\"created_at\":" + at + ",\"kind\":" + KIND + ",\"tags\":" + tags
            + ",\"content\":\"" + content + "\",\"sig\":\"" + Strict.hex(sign(id, secret, aux)) + "\"}]");
    }

    private static byte[] secret() {
        while (true) {
            byte[] secret = Crypto.random(32);
            BigInteger value = new BigInteger(1, secret);
            if (value.signum() > 0 && value.compareTo(CURVE.getN()) < 0) return secret;
        }
    }

    static byte[] publicKey(byte[] secret) { return x(times(new BigInteger(1, secret))); }

    /** BIP-340, its test vectors in FindClassesTest. */
    static byte[] sign(byte[] message, byte[] secret, byte[] aux) {
        BigInteger n = CURVE.getN(), d = new BigInteger(1, secret);
        ECPoint point = times(d);
        if (odd(point)) d = n.subtract(d);
        byte[] key = x(point), mask = tagged("BIP0340/aux", aux), hidden = bytes(d);
        for (int i = 0; i < 32; i++) hidden[i] ^= mask[i];
        BigInteger k = new BigInteger(1, tagged("BIP0340/nonce", hidden, key, message)).mod(n);
        ECPoint nonce = times(k);
        if (odd(nonce)) k = n.subtract(k);
        BigInteger e = new BigInteger(1, tagged("BIP0340/challenge", x(nonce), key, message)).mod(n);
        return Crypto.concat(x(nonce), bytes(k.add(e.multiply(d)).mod(n)));
    }

    private static ECPoint times(BigInteger by) { return CURVE.getG().multiply(by).normalize(); }
    private static boolean odd(ECPoint point) { return point.getAffineYCoord().toBigInteger().testBit(0); }
    private static byte[] x(ECPoint point) { return bytes(point.getAffineXCoord().toBigInteger()); }

    private static byte[] bytes(BigInteger value) {
        byte[] big = value.toByteArray(), out = new byte[32];
        int length = Math.min(32, big.length);
        System.arraycopy(big, big.length - length, out, 32 - length, length);
        return out;
    }

    private static byte[] tagged(String tag, byte[]... parts) {
        byte[] name = Crypto.sha256(Strict.utf8(tag));
        return Crypto.sha256(Crypto.concat(name, name, Crypto.concat(parts)));
    }
}
