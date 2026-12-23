// The one spelling of a key and of a signature in a person's device list (My ID, 23.12.2026). Everything in the list comes
// from other devices, and a key is a name there: two spellings of one key would be two devices, one of them never removed.
// So base64url is taken only with its unused last bits at zero, a point only in its shortest form, and never one of the few
// points of small order: with such a "key" anybody can make a signature that fits. A signature that begins with such a point is
// refused too: the owner of any key can make one, OpenSSL 3.5.7 takes it and 3.5.9 does not, and then two devices would keep
// different lists.
// Owns: which text is a key, which is a signature, and the shape of the check the caller brings along. Never: checks a
// signature itself, holds a private key.

import { fromB64url, hex, own } from '../bytes.ts';

/** Ed25519 over the UTF-8 bytes of `text`; false for anything it cannot read. The caller has it (the runtime: node:crypto). */
export type Verify = (key: Uint8Array, text: string, sig: Uint8Array) => boolean;

/** 32 bytes: the last character carries two unused bits. */
const KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
/** 64 bytes: the last character carries four unused bits. */
const SIG = /^[A-Za-z0-9_-]{85}[AQgw]$/;

/** The y of every point of small order, as hex of its bytes with the sign bit taken off (a test works them out again). */
const WEAK = new Set([
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000000',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
]);
/** y of 2^255-19 and above: a second spelling of a small y. */
const TOO_BIG = /^(?:e[def]|f[0-9a-f])f{60}7f$/;

/** Whether these 32 bytes are neither a point of small order nor a second spelling of one. */
function isPlain(point: Uint8Array): boolean {
  const y = own(point);
  y[31] &= 0x7f;
  if (y[31] !== 0 && y[31] !== 5 && y[31] !== 0x7a && y[31] !== 0x7f) return true; // none of those below ends so
  const text = hex(y);
  return !WEAK.has(text) && !TOO_BIG.test(text);
}

/** Whether `value` is the one spelling of a key a device can have. */
export const isKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value) && isPlain(fromB64url(value));
/** Whether `value` is a signature every library judges alike: its first half is a point. */
export const isSig = (value: unknown): value is string => typeof value === 'string' && SIG.test(value) && isPlain(fromB64url(value).subarray(0, 32));

/** Whether `key` signed exactly `text`. Both must have passed isKey and isSig. */
export function signedBy(verify: Verify, key: string, text: string, sig: string): boolean {
  try { return verify(fromB64url(key), text, fromB64url(sig)); } catch { return false; }
}
