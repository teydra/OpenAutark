// This installation's key for the public library (DESIGN-2 §4, owner 04.12.2026: no library server – what an Autark sends
// are Firestore rows): one Ed25519 key pair, made at the first rating, use or share and kept in kv library/key. Every row this
// Autark sends (libsig, libshare) carries the public key and a signature over the row's text, so the index's Action knows a
// rater or owner by its key, and a replayed row changes nothing (per entry and key the newest signed `ts` counts). key16 – the
// first 16 hex of sha256 of the raw public key – is how the index names who rated and who owns.
// The two texts below are the one contract with services/library/intake.mjs; the fixture
// services/library/test/fixtures/signal.json pins them for both sides.
// Owns: the key pair, key16 and the signed texts. Never: sends anything, or keeps the private key anywhere but kv.
// 04.12.2026: first version (replaces kv library/voter, the random id the library server hashed).

import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';

/** The stored pair: the raw private and public key bytes, base64url (the JWK's d and x). */
export interface StoredKey {
  d: string;
  x: string;
}

export interface LibraryKey {
  /** base64 of the 32 raw public key bytes (44 characters). */
  pub: string;
  /** The first 16 hex of sha256(raw public key). */
  key16: string;
  /** base64 of the Ed25519 signature over the text's UTF-8 bytes (88 characters). */
  sign(text: string): string;
}

const SIGNED = 'autark-library/1';
const sha256hex = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const raw32 = (value: unknown): boolean => typeof value === 'string' && Buffer.from(value, 'base64url').length === 32;

/** key16 of a public key given as base64 of its raw bytes. */
export const key16Of = (pub: string): string => sha256hex(Buffer.from(pub, 'base64')).slice(0, 16);

/** The key of a stored pair. */
export function keyOf(stored: StoredKey): LibraryKey {
  const key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: stored.d, x: stored.x }, format: 'jwk' });
  const pub = Buffer.from(stored.x, 'base64url').toString('base64');
  return { pub, key16: key16Of(pub), sign: (text) => sign(null, Buffer.from(text, 'utf8'), key).toString('base64') };
}

/** This installation's key: the one in kv library/key, made there at the first call. */
export function libraryKey(db: Db, now: number): LibraryKey {
  const kv = new KvRepo(db);
  const known = kv.get<StoredKey>('library', 'key');
  if (known && raw32(known.d) && raw32(known.x)) return keyOf(known);
  const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const made: StoredKey = { d: String(jwk.d), x: String(jwk.x) };
  kv.set('library', 'key', made, now);
  return keyOf(made);
}

/** The signed text of a rating or a use: `autark-library/1 \n t \n entry \n stars (0 for a use) \n sha256hex(note or '') \n ts`. */
export function signalText(row: { t: 'rate' | 'use'; entry: string; stars?: number; note?: string; ts: number }): string {
  return [SIGNED, row.t, row.entry, String(row.stars ?? 0), sha256hex(row.note ?? ''), String(row.ts)].join('\n');
}

/** The signed text of a share: `autark-library/1 \n share \n kind \n name \n sha256hex(JSON [description, body, files by name]) \n ts`. */
export function shareText(row: { kind: string; name: string; description: string; body: string; files?: Readonly<Record<string, string>>; ts: number }): string {
  const files = Object.entries(row.files ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return [SIGNED, 'share', row.kind, row.name, sha256hex(JSON.stringify([row.description, row.body, files])), String(row.ts)].join('\n');
}
