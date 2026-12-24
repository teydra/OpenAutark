// Owns: the map from 32 bytes to a point of Curve25519 (Elligator 2, RFC 9380 6.7.1, as draft-irtf-cfrg-cpace-21 A.4 uses it), byte
// for byte as apps/desktop/src/shared/link/elligator.ts (vectors: test/relay/ProofVectorsTest). It turns the two digits of a joining
// device into the generator of Cpace. The input is secret, so there is no branch that depends on it; BouncyCastle's field arithmetic
// takes the same steps for every value (its methods named ...Var do not, so none of them is used here). Never: hashing or a protocol.
package com.teydralab.autark.android.relay;

import org.bouncycastle.math.ec.rfc7748.X25519Field;

final class Elligator {
    /** The curve's constant A. */
    private static final int A = 486662;

    private Elligator() {}

    /** The point (its u coordinate) of 32 bytes; their highest bit does not count (RFC 7748, decodeUCoordinate). */
    static byte[] map(byte[] bytes) {
        if (bytes == null || bytes.length != 32) throw new IllegalArgumentException("bad input");
        int[] r = X25519Field.create();
        X25519Field.decode(bytes, 0, r);
        // v = -A / (1 + 2 r^2). The bottom is never 0, because -1/2 is no square.
        int[] bottom = X25519Field.create();
        X25519Field.sqr(r, bottom);
        X25519Field.add(bottom, bottom, bottom);
        X25519Field.addOne(bottom);
        X25519Field.carry(bottom);
        int[] v = X25519Field.create();
        X25519Field.inv(bottom, v);
        X25519Field.mul(v, A, v);
        X25519Field.negate(v, v);
        X25519Field.carry(v);
        // v is on the curve when v^3 + A v^2 + v = v (v (v + A) + 1) is a square, else -v - A is.
        int[] a = X25519Field.create();
        a[0] = A;
        int[] vA = X25519Field.create();
        X25519Field.add(v, a, vA);
        X25519Field.carry(vA);
        int[] inner = X25519Field.create();
        X25519Field.mul(v, vA, inner);
        X25519Field.addOne(inner);
        X25519Field.carry(inner);
        X25519Field.mul(v, inner, inner);
        int square = encode(squareness(inner))[0] & 1; // 1 is odd, p-1 is even
        int[] u = X25519Field.create();
        X25519Field.negate(vA, u);
        X25519Field.cmov(-square, v, 0, u, 0);
        return encode(u);
    }

    /** x^((p-1)/2), (p-1)/2 = 2^254 - 10 = 250 ones in binary, then 0110: 1 for a square, p-1 for any other number but 0. */
    private static int[] squareness(int[] x) {
        int[] ones2 = join(x, 1, x);
        int[] ones5 = join(join(ones2, 2, ones2), 1, x);
        int[] ones10 = join(ones5, 5, ones5);
        int[] ones20 = join(ones10, 10, ones10);
        int[] ones50 = join(join(ones20, 20, ones20), 10, ones10);
        int[] ones100 = join(ones50, 50, ones50);
        int[] ones250 = join(join(ones100, 100, ones100), 50, ones50);
        int[] out = join(join(ones250, 2, x), 1, x);
        X25519Field.sqr(out, out);
        return out;
    }

    /** a^(2^times) * b: a's exponent moved up by `times` bits, b's put below it. */
    private static int[] join(int[] a, int times, int[] b) {
        int[] out = X25519Field.create();
        X25519Field.sqr(a, times, out);
        X25519Field.mul(out, b, out);
        return out;
    }

    private static byte[] encode(int[] x) {
        byte[] out = new byte[32];
        X25519Field.normalize(x);
        X25519Field.encode(x, out, 0);
        return out;
    }
}
