// The math of a connect request (identity-sync P3, 30.11.2026: one implementation for the runtime and the iPhone web
// app, was runtime/remote/sas.ts, devices/pair-proof.ts mac and ui/hosted/sas.ts), a numeric-comparison exchange in the
// style of Bluetooth Secure Simple Pairing / ZRTP (requester B asks target A):
//   B → A  remote1 { device B, ephB }
//   A → B          { device A, ephA, commit = H("commit" ‖ ephA ‖ ephB ‖ Na) }
//   B → A  remote2 { Nb, sigB = Ed25519_B("B" ‖ T) }
//   A → B          { Na, sigA = Ed25519_A("A" ‖ T) }        T = H(device A, device B, ephA, ephB, commit, role)
//   code  = 4 digits of H("code" ‖ T ‖ Na ‖ Nb), shown on both screens
//   key   = HKDF(X25519(eph, eph'), salt T) – MACs the waiting, cancel and acceptance messages.
// A commits to Na before it sees Nb and B reveals Nb before it sees Na, so someone in the middle (two exchanges with
// different ephemeral keys) cannot steer both codes to the same value (at most once in 10 000 tries, and requests are rate
// limited). The signatures bind each device's long-term key – the one that gets pinned – to T. H is SHA-256 over
// length-prefixed parts; device infos are hashed in the one stable JSON (shared/text/stable-json.ts). The bytes:
// test/link-vectors/link-v1.json (Android's RemotePair.java checks the same).
// Owns: these values. Never: sockets, storage or trust decisions.

import { stable } from '../text/stable-json.ts';
import { b64url, concat, fromB64url, same, utf8, type Bytes } from '../bytes.ts';
import { FRESH, hkdf, hmac, newX25519, sha256, verify, x25519, type Key } from './crypto.ts';

export const NONCE_BYTES = 16;
export { newX25519 as newEphemeral };
export const newNonce = (): Bytes => FRESH.bytes(NONCE_BYTES);

/** sha256 over length-prefixed parts ("<length>:" + bytes each): no ambiguous joins. */
export async function lpHash(...parts: Array<string | Uint8Array>): Promise<Bytes> {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    const bytes = typeof part === 'string' ? utf8(part) : part;
    chunks.push(utf8(`${bytes.length}:`), bytes);
  }
  return sha256(concat(...chunks));
}

/** A's commitment to its nonce, sent before B reveals its own. */
export const commitment = async (ephA: Uint8Array, ephB: Uint8Array, na: Uint8Array): Promise<string> =>
  b64url(await lpHash('wf-remote-v1 commit', ephA, ephB, na));

/** T; `role` is how B joins (the CEO, an employee, or 'phone') – part of what both people confirm with the code. */
export const transcript = (a: unknown, b: unknown, ephA: Uint8Array, ephB: Uint8Array, commit: string, role: string): Promise<Bytes> =>
  lpHash('wf-remote-v1 transcript', stable(a), stable(b), ephA, ephB, commit, role);

/** The 4-digit match code both people compare. */
export async function matchCode(t: Uint8Array, na: Uint8Array, nb: Uint8Array): Promise<string> {
  const h = await lpHash('wf-remote-v1 code', t, na, nb);
  return String(new DataView(h.buffer).getUint32(0) % 10_000).padStart(4, '0');
}

/** The signed form for side 'A' (target) or 'B' (requester). */
export const signedBytes = (side: 'A' | 'B', t: Uint8Array): Bytes => concat(utf8(`wf-remote-v1 ${side}|`), t);

/** True when `signature` (base64url) is `publicKey` (base64url) signing side `side` of T. */
export async function verifySide(publicKey: string, side: 'A' | 'B', t: Uint8Array, signature: unknown): Promise<boolean> {
  if (typeof signature !== 'string' || signature.length > 200) return false;
  try { return await verify(fromB64url(publicKey), signedBytes(side, t), fromB64url(signature)); } catch { return false; }
}

/** The key that MACs the request's later messages (X25519 of the two ephemeral keys, salted with T). */
export async function sessionKey(mine: Key, peerEph: Uint8Array, t: Uint8Array): Promise<Bytes> {
  return hkdf(await x25519(mine, peerEph), t, 'wf-remote-v1 key', 32);
}

/** HMAC-SHA256 (base64url) over "wf-pair-v1|label|" and the parts in stable JSON, joined by "|". */
export async function mac(key: Uint8Array, label: string, ...parts: unknown[]): Promise<string> {
  return b64url(await hmac(key, utf8(`wf-pair-v1|${label}|${parts.map(stable).join('|')}`)));
}

/** Constant-time compare of a MAC against what came. */
export const macOk = (expected: string, given: unknown): boolean => typeof given === 'string' && same(utf8(expected), utf8(given));

/** `length` bytes from base64url, else undefined. */
export function bytesOf(value: unknown, length = 32): Bytes | undefined {
  if (typeof value !== 'string' || value.length > 100) return undefined;
  try {
    const out = fromB64url(value);
    return out.length === length ? out : undefined;
  } catch {
    return undefined;
  }
}
