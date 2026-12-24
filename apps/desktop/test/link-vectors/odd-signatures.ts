// Signatures on which Ed25519 libraries do not all agree (My ID, 24.12.2026), made with a test key: OpenSSL 3.5.7 takes some that
// 3.5.9 and Electron refuse, and a library that multiplies by the cofactor 8 takes others that none of these three takes. A
// person's list has to be the same on every device, so each app refuses them by itself, whatever its library says (person.ts).
// Owns: making them. Never: which of them holds.

import { createHash } from 'node:crypto';
import type { Key } from '../unit/person/people.ts';

const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
/** Little end first, as Ed25519 writes its numbers. */
const numberIn = (raw: Uint8Array): bigint => raw.reduceRight((sum, byte) => (sum << 8n) | BigInt(byte), 0n);
const bytesOf = (value: bigint): Buffer => Buffer.from(Array.from({ length: 32 }, (_, i) => Number((value >> BigInt(8 * i)) & 255n)));
const sha512 = (...parts: Uint8Array[]): Buffer => createHash('sha512').update(Buffer.concat(parts)).digest();

function secretOf({ seed }: Key): bigint {
  const secret = sha512(seed).subarray(0, 32);
  secret[0] &= 248; secret[31] &= 127; secret[31] |= 64;
  return numberIn(secret);
}
const hashOf = (point: Buffer, pub: string, text: string): bigint => numberIn(sha512(point, Buffer.from(pub, 'base64url'), Buffer.from(text, 'utf8'))) % ORDER;
/** The signature that begins with `point` = random * base point (plus, maybe, a point of small order). */
const signature = (by: Key, pub: string, text: string, random: bigint, point: Buffer): string => Buffer.concat([point, bytesOf((random + hashOf(point, pub, text) * secretOf(by)) % ORDER)]).toString('base64url');

/** The same signature with the group order added to its second half. */
export function withOrder(sig: string): string {
  const raw = Buffer.from(sig, 'base64url');
  return Buffer.concat([raw.subarray(0, 32), bytesOf(numberIn(raw.subarray(32)) + ORDER)]).toString('base64url');
}
/** What the owner of `by` can make with the random number 0: the point 1, then hash * private number. */
export const fromPointOne = (by: Key, text: string): string => signature(by, by.pub, text, 0n, bytesOf(1n));

// ------------------------------------------------------------------ the curve, only as much as the next two need

type Point = [x: bigint, y: bigint];
const P = 2n ** 255n - 19n;
const mod = (value: bigint): bigint => ((value % P) + P) % P;
function power(base: bigint, exponent: bigint): bigint {
  let out = 1n;
  for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = b * b % P) if (e & 1n) out = out * b % P;
  return out;
}
const inverse = (value: bigint): bigint => power(value, P - 2n);
const D = mod(-121665n * inverse(121666n));
function plus([a, b]: Point, [c, d]: Point): Point {
  const both = D * a % P * c % P * b % P * d % P;
  return [mod((a * d + b * c) * inverse(1n + both)), mod((b * d + a * c) * inverse(1n - both))];
}
function times(count: bigint, point: Point): Point {
  let out: Point = [0n, 1n];
  for (let k = count, p = point; k > 0n; k >>= 1n, p = plus(p, p)) if (k & 1n) out = plus(out, p);
  return out;
}
/** The point with this y and an even x. */
function pointAt(y: bigint): Point {
  const square = mod((y * y - 1n) * inverse(D * y * y + 1n));
  let x = power(square, (P + 3n) / 8n);
  if (x * x % P !== square) x = x * power(2n, (P - 1n) / 4n) % P;
  return [x & 1n ? P - x : x, y];
}
function written([x, y]: Point): Buffer {
  const raw = bytesOf(y);
  if (x & 1n) raw[31] |= 0x80;
  return raw;
}
const BASE = pointAt(mod(4n * inverse(5n)));
/** A point of order 8. */
const SMALL = pointAt(numberIn(Buffer.from('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', 'hex')));

export type Small = 2 | 4 | 8;
/** A point of that order. */
const small = (order: Small): Point => times(8n / BigInt(order), SMALL);

/** A signature of `by` whose point has a small one added: the two sides differ by it, and only times 8 they are the same. */
export const besideThePoint = (by: Key, text: string, order: Small = 8): string => signature(by, by.pub, text, 7n, written(plus(times(7n, BASE), small(order))));

/**
 * The key of `by` with a point of small order added, and a signature of it over `text`. It fits exactly when the hash divides
 * by that order (`fits`), for then the small point falls out; otherwise the two sides again are the same only times 8.
 */
export function mixedKey(by: Key, textFor: (pub: string) => string, fits: boolean, order: Small = 8): { key: string; text: string; sig: string } {
  const key = written(plus(times(secretOf(by) % ORDER, BASE), small(order))).toString('base64url');
  const text = textFor(key);
  for (let random = 1n; ; random++) {
    const point = written(times(random, BASE));
    if ((hashOf(point, key, text) % BigInt(order) === 0n) === fits) return { key, text, sig: signature(by, key, text, random, point) };
  }
}
