// The map from 32 bytes to a point of Curve25519 (Elligator 2, RFC 9380 6.7.1, as draft-irtf-cfrg-cpace-21 A.4 uses it): it
// turns the two digits of a joining device into the generator of cpace.ts. Every input gives a point on the curve; a hash
// taken as the point itself would lie beside the curve every second time and so give away one bit of the digits.
// The input is secret, so the arithmetic takes the same steps for every value: numbers of 16 limbs of 16 bits (the layout of
// TweetNaCl), no branch and no index that depends on one. BigInt gives no such promise, so it is used only in the test,
// which compares this file with @noble/curves. Java: relay/Elligator.java, Swift: Core/Elligator.swift.
// Owns: this map and its field arithmetic. Never: hashing, keys or anything about a protocol.

import type { Bytes } from '../bytes.ts';

/** A number modulo p = 2^255 - 19: sum of limb[i] * 2^(16 i). Limbs may leave 0..65535 between two `carry`. */
type Field = Float64Array;

/** The curve's constant A = 486662. */
const A = Float64Array.of(0x6d06, 0x7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
const P = Float64Array.of(0xffed, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0x7fff);

/** Brings the limbs back to 16 bits; what leaves the top comes in below, because 2^256 = 38 modulo p. */
function carry(f: Field): void {
  for (let i = 0; i < 16; i++) {
    const up = Math.floor(f[i] / 65_536);
    f[i] -= up * 65_536;
    f[(i + 1) % 16] += (i === 15 ? 38 : 1) * up;
  }
}

function mul(a: Field, b: Field): Field {
  const wide = new Float64Array(32);
  for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) wide[i + j] += a[i] * b[j];
  const out = new Float64Array(16);
  for (let i = 0; i < 16; i++) out[i] = wide[i] + 38 * wide[i + 16];
  carry(out);
  carry(out);
  return out;
}

/** a^(2^times) * b: a's exponent moved up by `times` bits, b's put below it. */
function join(a: Field, times: number, b: Field): Field {
  let out = a;
  for (let i = 0; i < times; i++) out = mul(out, out);
  return mul(out, b);
}
/** x^e for the two exponents needed here: 250 ones in binary, then `tail`. The exponents are no secret, x is. */
function power(x: Field, tail: string): Field {
  const ones2 = join(x, 1, x);
  const ones5 = join(join(ones2, 2, ones2), 1, x);
  const ones10 = join(ones5, 5, ones5);
  const ones20 = join(ones10, 10, ones10);
  const ones50 = join(join(ones20, 20, ones20), 10, ones10);
  const ones100 = join(ones50, 50, ones50);
  let out = join(join(ones100, 100, ones100), 50, ones50);
  for (const bit of tail) out = bit === '1' ? join(out, 1, x) : mul(out, out);
  return out;
}
/** 1/x = x^(p-2), p-2 = 2^255 - 21. */
const inverse = (x: Field): Field => power(x, '01011');
/** x^((p-1)/2), (p-1)/2 = 2^254 - 10: 1 for a square, p-1 for any other number but 0. */
const squareness = (x: Field): Field => power(x, '0110');

/** The 32 bytes (little endian) of the one value below p. */
function pack(f: Field): Bytes {
  const t = f.slice();
  carry(t);
  carry(t);
  carry(t);
  for (let round = 0; round < 2; round++) {
    const less = new Float64Array(16);
    let borrow = 0;
    for (let i = 0; i < 16; i++) {
      const d = t[i] - P[i] - borrow;
      borrow = -Math.floor(d / 65_536);
      less[i] = d + borrow * 65_536;
    }
    for (let i = 0; i < 16; i++) t[i] += (1 - borrow) * (less[i] - t[i]);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 16; i++) { out[2 * i] = t[i] & 0xff; out[2 * i + 1] = t[i] >> 8; }
  return out;
}

/** The point (its u coordinate) of 32 bytes; their highest bit does not count (RFC 7748, decodeUCoordinate). */
export function elligator2(bytes: Uint8Array): Bytes {
  if (bytes.length !== 32) throw new Error('bad input');
  const r = new Float64Array(16);
  for (let i = 0; i < 16; i++) r[i] = bytes[2 * i] + 256 * (i === 15 ? bytes[31] & 0x7f : bytes[2 * i + 1]);
  // v = -A / (1 + 2 r^2). The bottom is never 0, because -1/2 is no square.
  const bottom = mul(r, r).map((limb) => 2 * limb);
  bottom[0] += 1;
  const v = mul(A.map((limb) => -limb), inverse(bottom));
  // v is on the curve when v^3 + A v^2 + v = v (v (v + A) + 1) is a square, else -v - A is.
  const inner = mul(v, v.map((limb, i) => limb + A[i]));
  inner[0] += 1;
  const square = pack(squareness(mul(v, inner)))[0] & 1; // 1 is odd, p-1 is even
  return pack(v.map((limb, i) => (2 * square - 1) * limb - (1 - square) * A[i]));
}
