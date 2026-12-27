// The one spelling of a key and of a signature in a person's device list (My ID, 23.12.2026). Everything in the list comes
// from other devices, and a key is a name there: two spellings of one key would be two devices, one of them never removed.
// So base64url is taken only with its unused last bits at zero, a point only in its shortest form, and never one of the few
// points of small order: with such a "key" anybody can make a signature that fits. A signature that begins with such a point is
// refused too: the owner of any key can make one, OpenSSL 3.5.7 takes it and 3.5.9 does not, and then two devices would keep
// different lists.
// A library's yes is not enough either: on a key or a signature with a small part added they do not agree (main-group.ts). So
// signedBy refuses those by itself, and what is left every correct library answers alike.
// Owns: which text is a key, which is a signature, and what counts beside the answer of the library the caller brings along.
// Never: holds a private key.

import { fromB64url, hex, own } from '../bytes.ts';
import { inMainGroup, numberIn, ORDER } from './main-group.ts';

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
/** Whether `value` is the one spelling of a signature and does not begin with a point of small order. */
export const isSig = (value: unknown): value is string => typeof value === 'string' && SIG.test(value) && isPlain(fromB64url(value).subarray(0, 32));

/** Points found in the main group - keys, and what signatures begin with - so that each is worked out once and not at every check. */
const ordinary = new Set<string>();
const MOST_ORDINARY = 4_000;

function inGroup(point: Uint8Array): boolean {
  const name = hex(point);
  if (ordinary.has(name)) return true;
  if (!inMainGroup(point)) return false;
  if (ordinary.size >= MOST_ORDINARY) ordinary.clear();
  ordinary.add(name);
  return true;
}

/** What counts beside a library's yes: a second half below the group order, and no small part in the signature's point or in the key. */
export const countsBeside = (key: Uint8Array, sig: Uint8Array): boolean =>
  numberIn(sig.subarray(32)) < ORDER && inGroup(sig.subarray(0, 32)) && inGroup(key);

/**
 * Whether `key` signed exactly `text`. Of the rest the library is asked first because it is far faster: only a signature it takes
 * costs the few milliseconds of the main group, once for each point, and the runtime keeps what it has checked.
 */
export function signedBy(verify: Verify, key: string, text: string, sig: string): boolean {
  if (!isKey(key) || !isSig(sig)) return false;
  try {
    const [pub, raw] = [fromB64url(key), fromB64url(sig)];
    return verify(pub, text, raw) && countsBeside(pub, raw);
  } catch { return false; }
}
