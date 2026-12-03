// The text feed's root of trust (KI-Texte 03.12.2026, Stanislaus: "kann da jemand was reinschreiben … das System-Prompt ändern"):
// GitHub main alone is not trusted. A remote manifest counts only when it carries an Ed25519 signature, over its exact bytes, from a
// public key pinned in this app (FEED_KEYS below). The signature is checked BEFORE the manifest is parsed or any text is asked for.
// Replay: the signed manifest names a `sequence` that grows with every change; the app keeps the highest it has accepted (a watermark,
// persisted by texts/standard.ts) and refuses an older one – also after a restart – and a manifest of the same sequence with another
// digest. The same signed manifest (same sequence, same digest) is accepted again, so a look that only got part of its texts done
// (budget, a failed download, a full cache) can be finished by the next one.
// Signature file (texts.json.sig, next to texts.json, at most MAX_SIGNATURE_BYTES): {"format":1,"alg":"ed25519","keyId":"…","sig":"<base64, 64 bytes>"}.
// The key id is "ed25519:" + the first 16 hex digits of the sha256 of the raw 32-byte public key.
// Fail closed: with no key pinned (the state of this build until the owner pins one) nothing remote is ever trusted – the cache and the
// shipped texts stand. There is no private key anywhere in this repository; signing happens offline (scripts/texts-sign.mjs).
// Owns: the pinned keys, the signature file's format, the verification, the replay rule. Never: reads files, the network or the clock.

import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

/** A signature file is tiny; anything larger is not one. */
export const MAX_SIGNATURE_BYTES = 1024;
export const SIGNATURE_FILE = 'texts.json.sig';

/** A trusted public key: the raw 32 bytes of an Ed25519 key, base64. */
export interface FeedKey {
  /** The raw Ed25519 public key (32 bytes) in base64. */
  publicKey: string;
}

/**
 * The public keys this app trusts for the text feed. EMPTY until the owner pins one: no remote text is taken before that.
 * To pin: append { publicKey: '<base64 of the raw 32-byte public key>' } in a reviewed PR (rotation: add the new key first, release,
 * sign with it, remove the old one in a later release; to revoke, release without it).
 */
export const FEED_KEYS: readonly FeedKey[] = [];

/** What the app has accepted so far (or ships): a manifest's sequence and the sha256 of its exact bytes. */
export interface Watermark {
  sequence: number;
  /** sha256 (hex) of the exact manifest bytes. */
  digest: string;
}

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the 32 key bytes follow. */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The sha256 (hex) of the exact bytes. */
export function digestOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The id of a raw public key. */
export function keyIdOf(raw: Uint8Array): string {
  return `ed25519:${createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
}

interface LoadedKey { id: string; key: KeyObject }

/** The usable keys of a list (a malformed entry is left out, never thrown). */
export function loadKeys(keys: readonly FeedKey[]): LoadedKey[] {
  const out: LoadedKey[] = [];
  for (const entry of keys) {
    try {
      if (typeof entry?.publicKey !== 'string' || !B64.test(entry.publicKey)) continue;
      const raw = Buffer.from(entry.publicKey, 'base64');
      if (raw.length !== 32) continue;
      out.push({ id: keyIdOf(raw), key: createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' }) });
    } catch { /* not a key */ }
  }
  return out;
}

/** The parsed signature file (throws a plain reason when it is not one). */
export function parseSignature(bytes: Uint8Array): { keyId: string; sig: Buffer } {
  if (bytes.byteLength > MAX_SIGNATURE_BYTES) throw new Error('the signature file is too large');
  let json: unknown;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('the signature file is not valid JSON'); }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('the signature file is not an object');
  const raw = json as Record<string, unknown>;
  if (raw.format !== 1 || raw.alg !== 'ed25519') throw new Error('the signature file is not an ed25519 signature of format 1');
  if (typeof raw.keyId !== 'string' || raw.keyId.length > 64) throw new Error('the signature file names no key');
  if (typeof raw.sig !== 'string' || !B64.test(raw.sig)) throw new Error('the signature is not base64');
  const sig = Buffer.from(raw.sig, 'base64');
  if (sig.length !== 64) throw new Error('the signature is not 64 bytes');
  return { keyId: raw.keyId, sig };
}

/**
 * Verifies `manifest` (its exact bytes) against the signature file's bytes and the pinned keys. Returns the key id that signed.
 * Throws a plain reason otherwise – "no trusted key" included: with nothing pinned, nothing is trusted.
 */
export function verifyManifest(manifest: Uint8Array, signature: Uint8Array, keys: readonly FeedKey[] = FEED_KEYS): string {
  const trusted = loadKeys(keys);
  if (!trusted.length) throw new Error('no trusted feed key is pinned in this app');
  const { keyId, sig } = parseSignature(signature);
  const key = trusted.find((candidate) => candidate.id === keyId);
  if (!key) throw new Error('the manifest is signed by a key this app does not trust');
  let good = false;
  try { good = verify(null, manifest, key.key, sig); } catch { good = false; }
  if (!good) throw new Error('the manifest signature does not match its bytes');
  return key.id;
}

/**
 * The replay rule: a manifest is acceptable when its sequence is higher than the watermark's, or equal with the same digest (the
 * same signed manifest looked at again, to finish what an earlier look left). Lower, or equal with another digest, is refused
 * (throws the plain reason). With no watermark anything with a valid sequence is acceptable.
 */
export function checkReplay(candidate: Watermark, watermark: Watermark | undefined): void {
  if (!Number.isSafeInteger(candidate.sequence) || candidate.sequence < 1) throw new Error('the manifest has no valid sequence');
  if (!watermark) return;
  if (candidate.sequence < watermark.sequence) throw new Error(`the manifest is older than one already seen (sequence ${candidate.sequence} < ${watermark.sequence})`);
  if (candidate.sequence === watermark.sequence && candidate.digest !== watermark.digest) throw new Error(`a different manifest under the sequence ${candidate.sequence} already seen`);
}

/** A stored watermark when `value` is a well-formed one (undefined otherwise). */
export function watermarkOf(value: unknown): Watermark | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.sequence !== 'number' || !Number.isSafeInteger(raw.sequence) || raw.sequence < 0) return undefined;
  if (typeof raw.digest !== 'string' || !/^[0-9a-f]{64}$/.test(raw.digest)) return undefined;
  return { sequence: raw.sequence, digest: raw.digest };
}
