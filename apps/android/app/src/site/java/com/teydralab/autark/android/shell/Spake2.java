package com.teydralab.autark.android.shell;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

/**
 * SPAKE2 over edwards25519 the way Android's adbd speaks it: two sides that know the same short password get the same strong key, and
 * whoever listens or guesses learns only whether one guess was right.
 * Written from BoringSSL crypto/curve25519/spake25519.cc (Apache-2.0), which adbd uses: the points M and N, the password scalar cleared of
 * its cofactor, and the order of what goes into the key. The names of the two sides follow AOSP packages/modules/adb
 * pairing_auth/pairing_auth.cpp (Apache-2.0). The curve is RFC 8032.
 * Owns: the one exchange and the arithmetic for it. Never: a second exchange with the same object, or the network.
 * BigInteger is not constant-time. That is enough here: both numbers live for one pairing on the phone's own loopback.
 */
final class Spake2 {
    static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));
    /** The order of the base point. */
    static final BigInteger L = BigInteger.ONE.shiftLeft(252).add(new BigInteger("27742317777372353535851937790883648493"));
    private static final BigInteger D = BigInteger.valueOf(-121665).multiply(BigInteger.valueOf(121666).modInverse(P)).mod(P);
    private static final BigInteger D2 = D.shiftLeft(1).mod(P);
    private static final BigInteger ROOT_OF_MINUS_ONE = BigInteger.valueOf(2).modPow(P.subtract(BigInteger.ONE).shiftRight(2), P);
    static final Point BASE = decode(hex("5866666666666666666666666666666666666666666666666666666666666666"));
    /** The client's mask and the server's; Spake2Test makes both again from their seeds. */
    static final Point M = decode(hex("5ada7e4bf6ddd9adb6626d32131c6b5c51a1e347a3478f53cfcf441b88eed12e"));
    static final Point N = decode(hex("10e3df0ae37d8e7a99b5fe74b44672103dbddcbd06af680d71329a11693bc778"));
    /** Both names go in with their closing zero byte. */
    private static final byte[] CLIENT = "adb pair client\0".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] SERVER = "adb pair server\0".getBytes(StandardCharsets.US_ASCII);

    private final boolean client;
    private final byte[] passwordHash;
    private final BigInteger passwordScalar;
    private final BigInteger secret;
    private final byte[] mine;
    private boolean used;

    private Spake2(boolean client, byte[] password) throws GeneralSecurityException {
        this.client = client;
        passwordHash = MessageDigest.getInstance("SHA-512").digest(password);
        passwordScalar = passwordScalar(passwordHash);
        byte[] random = new byte[64];
        new SecureRandom().nextBytes(random);
        secret = littleEndian(random).mod(L).shiftLeft(3);
        Arrays.fill(random, (byte) 0);
        mine = encode(add(times(BASE, secret), times(client ? M : N, passwordScalar)));
    }

    static Spake2 client(byte[] password) throws GeneralSecurityException { return new Spake2(true, password); }
    static Spake2 server(byte[] password) throws GeneralSecurityException { return new Spake2(false, password); }

    /** What the other side needs, 32 bytes. */
    byte[] message() { return mine.clone(); }

    /** The 64 bytes both sides share when their passwords are the same; with different ones they differ, and nothing here says so. */
    byte[] key(byte[] theirs) throws GeneralSecurityException {
        if (used) throw new IllegalStateException("one exchange per object");
        used = true;
        Point masked = theirs.length == 32 ? decode(theirs) : null;
        if (masked == null) throw new GeneralSecurityException("their message is no point on the curve");
        byte[] shared = encode(times(add(masked, negate(times(client ? N : M, passwordScalar))), secret));
        MessageDigest key = MessageDigest.getInstance("SHA-512");
        for (byte[] part : new byte[][] {CLIENT, SERVER, client ? mine : theirs, client ? theirs : mine, shared, passwordHash}) {
            key.update(littleEndian(BigInteger.valueOf(part.length), 8));
            key.update(part);
        }
        return key.digest();
    }

    /** The hash as a number that is a multiple of eight: BoringSSL adds the group's order until the lowest three bits are clear. */
    static BigInteger passwordScalar(byte[] hash) {
        BigInteger scalar = littleEndian(hash).mod(L);
        for (int bit = 0; bit < 3; bit++) if (scalar.testBit(bit)) scalar = scalar.add(L.shiftLeft(bit));
        return scalar;
    }

    /** A point in extended coordinates: x = X/Z, y = Y/Z, T = XY/Z. */
    static final class Point {
        final BigInteger x, y, z, t;
        Point(BigInteger x, BigInteger y, BigInteger z, BigInteger t) { this.x = x; this.y = y; this.z = z; this.t = t; }
    }

    /** One formula for adding and doubling (RFC 8032, 5.1.4). */
    static Point add(Point p, Point q) {
        BigInteger a = p.y.subtract(p.x).multiply(q.y.subtract(q.x)).mod(P);
        BigInteger b = p.y.add(p.x).multiply(q.y.add(q.x)).mod(P);
        BigInteger c = p.t.multiply(D2).mod(P).multiply(q.t).mod(P);
        BigInteger d = p.z.shiftLeft(1).multiply(q.z).mod(P);
        BigInteger e = b.subtract(a), f = d.subtract(c), g = d.add(c), h = b.add(a);
        return new Point(e.multiply(f).mod(P), g.multiply(h).mod(P), f.multiply(g).mod(P), e.multiply(h).mod(P));
    }

    static Point negate(Point p) { return new Point(P.subtract(p.x).mod(P), p.y, p.z, P.subtract(p.t).mod(P)); }

    static Point times(Point p, BigInteger scalar) {
        Point sum = new Point(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO);
        for (int bit = 255; bit >= 0; bit--) {
            sum = add(sum, sum);
            Point more = add(sum, p);
            if (scalar.testBit(bit)) sum = more;
        }
        return sum;
    }

    static byte[] encode(Point p) {
        BigInteger inverse = p.z.modInverse(P);
        byte[] out = littleEndian(p.y.multiply(inverse).mod(P), 32);
        if (p.x.multiply(inverse).mod(P).testBit(0)) out[31] |= (byte) 0x80;
        return out;
    }

    /** null when the bytes are no point on the curve. */
    static Point decode(byte[] bytes) {
        byte[] plain = bytes.clone();
        boolean odd = (plain[31] & 0x80) != 0;
        plain[31] &= 0x7f;
        BigInteger y = littleEndian(plain).mod(P);
        BigInteger yy = y.multiply(y).mod(P);
        BigInteger xx = yy.subtract(BigInteger.ONE).multiply(D.multiply(yy).add(BigInteger.ONE).modInverse(P)).mod(P);
        BigInteger x = xx.modPow(P.add(BigInteger.valueOf(3)).shiftRight(3), P);
        if (!x.multiply(x).mod(P).equals(xx)) x = x.multiply(ROOT_OF_MINUS_ONE).mod(P);
        if (!x.multiply(x).mod(P).equals(xx)) return null;
        if (x.testBit(0) != odd) x = P.subtract(x).mod(P);
        return new Point(x, y, BigInteger.ONE, x.multiply(y).mod(P));
    }

    private static BigInteger littleEndian(byte[] bytes) {
        byte[] turned = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) turned[i] = bytes[bytes.length - 1 - i];
        return new BigInteger(1, turned);
    }

    static byte[] littleEndian(BigInteger number, int length) {
        byte[] big = number.toByteArray();
        byte[] out = new byte[length];
        for (int i = 0; i < length && i < big.length; i++) out[i] = big[big.length - 1 - i];
        return out;
    }

    static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }
}
