// CPace, the published way for two sides to turn a short secret into a strong key without giving it away: one try is one
// guess, and what goes over the line is no help to anybody who guesses at home. This is draft-irtf-cfrg-cpace-21 (23 April
// 2026, the newest one on 23 December 2026, not yet an RFC) in the suite CPACE-X25519-SHA512, with a first and a second
// side ("initiator" and "responder") and the key confirmation of its section 10.4. The names are the draft's. The digits
// of a joining device are proven on top of it (digit-proof.ts). Bytes: test/link-vectors/proof-v1.json, with the draft's vectors.
// Owns: the draft's functions. Never: messages, order, randomness or who may use a key; only digit-proof.ts and typed/proof.ts call it.

import { concat, utf8, type Bytes } from '../bytes.ts';
import { hmac, sha512, x25519, type Key } from './crypto.ts';
import { elligator2 } from './elligator.ts';

const DSI = utf8('CPace255');
const DSI_ISK = utf8('CPace255_ISK');
/** SHA-512 reads blocks of 128 bytes: the secret fills the first one alone. */
const BLOCK = 128;

/** Length first (LEB128), then the bytes: two different lists never give the same text. */
export function lvCat(...parts: Uint8Array[]): Bytes {
  return concat(...parts.flatMap((part) => {
    const length: number[] = [];
    let rest = part.length;
    do { length.push((rest & 0x7f) | (rest > 0x7f ? 0x80 : 0)); rest >>= 7; } while (rest > 0);
    return [Uint8Array.from(length), part];
  }));
}

/** generator_string of the draft: the secret `prs`, what both sides know (`ci`) and the session `sid`. */
export function generatorString(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): Bytes {
  const pad = Math.max(0, BLOCK - 1 - lvCat(prs).length - lvCat(DSI).length);
  return lvCat(DSI, prs, new Uint8Array(pad), ci, sid);
}

/** The generator g of one session: only who has the same `prs`, `ci` and `sid` gets the same one. */
export const generator = async (prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): Promise<Bytes> =>
  elligator2((await sha512(generatorString(prs, ci, sid))).slice(0, 32));

/** What a side said: its point Y and its associated data AD. */
export interface Said { y: Uint8Array; ad: Uint8Array }

/**
 * The intermediate session key: from the own scalar, the other side's point and both messages, the first side's before the
 * second's. Throws for a point that would give every scalar the same result (all zero, the draft's abort).
 */
export const sessionKey = async (mine: Key, other: Uint8Array, sid: Uint8Array, first: Said, second: Said): Promise<Bytes> =>
  sha512(concat(lvCat(DSI_ISK, sid, await x25519(mine, other)), lvCat(first.y, first.ad), lvCat(second.y, second.ad)));

/** A side's proof that it has the session key: a MAC over what this side said. */
export const confirmation = async (isk: Uint8Array, sid: Uint8Array, said: Said): Promise<Bytes> =>
  hmac(await sha512(concat(utf8('CPaceMac'), sid, isk)), lvCat(said.y, said.ad));
