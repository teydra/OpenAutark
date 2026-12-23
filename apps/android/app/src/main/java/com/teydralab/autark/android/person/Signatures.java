// Owns: the answer to "does this signature fit", the same one the PC's library gives for every key and signature that passes Keys
// ("My ID", 24.12.2026). BouncyCastle does not give it by itself: before it compares the two sides of an Ed25519 signature it
// multiplies them by a number that comes out of the hash. For ordinary points that changes nothing. With a point of small order added
// to the key or to the signature, which the owner of any key can do, it takes some that the PC refuses and refuses some that the PC
// takes, and then the phone and the PC would hold different lists. So BouncyCastle judges ordinary points only, and everything else is
// compared here as the PC does it: s*B - hash*A, written out, is the first half of the signature or it is not.
// Never: private keys, signing (nothing here takes the same time for every input), which text is a key (Keys).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.math.BigInteger;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import org.bouncycastle.math.ec.rfc8032.Ed25519;

public final class Signatures {
    static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));
    /** How many points the base point reaches. */
    private static final BigInteger ORDER = BigInteger.ONE.shiftLeft(252).add(new BigInteger("27742317777372353535851937790883648493"));
    private static final BigInteger D = BigInteger.valueOf(-121665).multiply(BigInteger.valueOf(121666).modInverse(P)).mod(P);
    /** A square root of -1. */
    private static final BigInteger I = BigInteger.valueOf(2).modPow(P.subtract(BigInteger.ONE).shiftRight(2), P);
    private static final Point BASE = pointAt(BigInteger.valueOf(4).multiply(BigInteger.valueOf(5).modInverse(P)).mod(P), false);

    private Signatures() {}

    /** Whether `sig` is the signature of `key` over the UTF-8 bytes of `text`. */
    public static boolean fits(byte[] key, String text, byte[] sig) {
        if (key.length != 32 || sig.length != 64) return false;
        byte[] message = Crypto.utf8(text);
        return isOrdinary(key) && isOrdinary(sig) ? Crypto.verify(key, message, sig) : fitsExactly(key, message, sig);
    }

    /** Whether the first 32 bytes are a multiple of the base point, without a point of small order in it. */
    private static boolean isOrdinary(byte[] point) { return Ed25519.validatePublicKeyFull(point, 0); }

    /** The PC's comparison, step by step. Slower, and right for every point. */
    static boolean fitsExactly(byte[] key, byte[] message, byte[] sig) {
        byte[] start = Arrays.copyOf(sig, 32);
        BigInteger s = numberIn(Arrays.copyOfRange(sig, 32, 64));
        Point a = pointAt(yOf(key), isOdd(key));
        if (s.compareTo(ORDER) >= 0 || a == null) return false;
        BigInteger hash = numberIn(sha512(start, key, message)).mod(ORDER);
        return Arrays.equals(BASE.times(s).plus(a.minus().times(hash)).written(), start);
    }

    // ------------------------------------------------------------------ numbers and bytes: little end first, as Ed25519 writes them

    private static BigInteger numberIn(byte[] raw) {
        byte[] turned = new byte[raw.length];
        for (int i = 0; i < raw.length; i++) turned[i] = raw[raw.length - 1 - i];
        return new BigInteger(1, turned);
    }

    /** The y of a written point; its highest bit says which x is meant. */
    static BigInteger yOf(byte[] point) { return numberIn(point).clearBit(255); }
    private static boolean isOdd(byte[] point) { return (point[31] & 0x80) != 0; }

    private static byte[] sha512(byte[]... parts) {
        try { return MessageDigest.getInstance("SHA-512").digest(Crypto.concat(parts)); }
        catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    // ------------------------------------------------------------------ the curve

    /** The point with this y and an odd or even x; null when the curve has none. */
    private static Point pointAt(BigInteger y, boolean odd) {
        BigInteger square = y.multiply(y);
        BigInteger wanted = square.subtract(BigInteger.ONE).multiply(D.multiply(square).add(BigInteger.ONE).modInverse(P)).mod(P);
        BigInteger x = wanted.modPow(P.add(BigInteger.valueOf(3)).shiftRight(3), P);
        if (!x.multiply(x).mod(P).equals(wanted)) x = x.multiply(I).mod(P);
        if (!x.multiply(x).mod(P).equals(wanted)) return null;
        if (x.testBit(0) != odd) x = P.subtract(x);
        return new Point(x, y, BigInteger.ONE, x.multiply(y).mod(P));
    }

    /** A point as x/z and y/z, with t = x*y/z. The one formula of `plus` is right for any two points of this curve. */
    private static final class Point {
        private static final BigInteger TWICE_D = D.shiftLeft(1);
        private final BigInteger x;
        private final BigInteger y;
        private final BigInteger z;
        private final BigInteger t;

        Point(BigInteger x, BigInteger y, BigInteger z, BigInteger t) { this.x = x; this.y = y; this.z = z; this.t = t; }

        Point minus() { return new Point(P.subtract(x), y, z, P.subtract(t)); }

        Point plus(Point other) {
            BigInteger a = y.subtract(x).multiply(other.y.subtract(other.x)).mod(P);
            BigInteger b = y.add(x).multiply(other.y.add(other.x)).mod(P);
            BigInteger c = t.multiply(TWICE_D).mod(P).multiply(other.t).mod(P);
            BigInteger d = z.multiply(other.z).shiftLeft(1).mod(P);
            BigInteger e = b.subtract(a);
            BigInteger f = d.subtract(c);
            BigInteger g = d.add(c);
            BigInteger h = b.add(a);
            return new Point(e.multiply(f).mod(P), g.multiply(h).mod(P), f.multiply(g).mod(P), e.multiply(h).mod(P));
        }

        Point times(BigInteger count) {
            Point out = new Point(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO);
            for (int i = count.bitLength() - 1; i >= 0; i--) {
                out = out.plus(out);
                if (count.testBit(i)) out = out.plus(this);
            }
            return out;
        }

        byte[] written() {
            BigInteger one = z.modInverse(P);
            byte[] out = new byte[32];
            BigInteger number = y.multiply(one).mod(P);
            if (x.multiply(one).mod(P).testBit(0)) number = number.setBit(255);
            byte[] raw = number.toByteArray(); // big end first, with a zero in front or shorter
            for (int i = 0; i < Math.min(32, raw.length); i++) out[i] = raw[raw.length - 1 - i];
            return out;
        }
    }
}
