// The text feed's signature (19.12.2026, after Felix #404): feed.json is one file that carries the manifest's bytes and an
// Ed25519 signature over them, so manifest and signature can never be read from two different moments of GitHub's cache.
// The signature covers CONTEXT + the bytes, so a signature made for anything else never counts here. The app opens it with
// the public keys built into it (texts/feed-keys.ts); nothing inside is parsed before a signature holds.
// Owns: the file's format, signing (scripts/texts-feed.mjs) and opening. Never: holds, logs or returns a private key.

import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export const SIGNED_FILE = 'feed.json';
const SIGNED_FORMAT = 1;
const CONTEXT = Buffer.from('autark-text-feed-v1\n', 'utf8');
const SIGNATURES_MAX = 4;

/** A key's short name in feed.json and in the feed state: the first 16 hex digits of its SPKI DER's sha256. */
export const keyId = (key: string): string => createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 16);

function publicKey(key: string) {
  const parsed = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
  if (parsed.asymmetricKeyType !== 'ed25519') throw new Error('the text feed\'s key is not an Ed25519 key');
  return parsed;
}

/** The public key (base64 SPKI DER) that belongs to a private key in PEM. */
export const publicOf = (privatePem: string): string => createPublicKey(privatePem).export({ format: 'der', type: 'spki' }).toString('base64');

/** feed.json for a manifest's bytes, signed with a private key in PEM (PKCS8). */
export function signFeed(payload: Uint8Array, privatePem: string): string {
  const key = createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('the text feed is signed with an Ed25519 key');
  const signature = sign(null, Buffer.concat([CONTEXT, payload]), key);
  return `${JSON.stringify({
    format: SIGNED_FORMAT, payload: Buffer.from(payload).toString('base64'), signatures: [{ key: keyId(publicOf(privatePem)), sig: signature.toString('base64') }],
  }, null, 1)}\n`;
}

/** The manifest's bytes in feed.json and the id of the trusted key that signed them. Throws when no trusted key did. */
export function openFeed(bytes: Uint8Array, keys: readonly string[]): { payload: Buffer; key: string } {
  let raw: { format?: unknown; payload?: unknown; signatures?: unknown } | undefined;
  try { raw = JSON.parse(Buffer.from(bytes).toString('utf8')) as typeof raw; } catch { raw = undefined; }
  if (!raw || raw.format !== SIGNED_FORMAT || typeof raw.payload !== 'string' || !Array.isArray(raw.signatures)) throw new Error('the text feed is not a signed file of format 1');
  const payload = Buffer.from(raw.payload, 'base64');
  const signed = Buffer.concat([CONTEXT, payload]);
  for (const item of raw.signatures.slice(0, SIGNATURES_MAX) as Array<{ key?: unknown; sig?: unknown } | null>) {
    const key = keys.find((known) => keyId(known) === item?.key);
    if (!key || typeof item?.sig !== 'string') continue;
    if (verify(null, signed, publicKey(key), Buffer.from(item.sig, 'base64'))) return { payload, key: keyId(key) };
  }
  throw new Error('the text feed carries no signature of a key this app trusts');
}
