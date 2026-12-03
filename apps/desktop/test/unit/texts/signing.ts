// Test helper for the signed text feed: throw-away Ed25519 keys made in memory for each test file – never a real key, never written to
// the repository – and a fetch wrapper that plays the signing server (answers texts.json.sig for the manifest it last served).
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { keyIdOf, SIGNATURE_FILE, type FeedKey } from '../../../src/runtime/texts/trust.ts';
import type { FeedFetch, FeedResponse } from '../../../src/runtime/texts/feed.ts';

export interface TestSigner {
  /** The pinned-key list to hand to the feed (the public half). */
  keys: FeedKey[];
  keyId: string;
  privateKey: KeyObject;
  /** The raw 32-byte public key. */
  raw: Buffer;
  /** The bytes of a signature file for `bytes`, made with this signer's key (or `key`, for a stranger's signature). */
  signatureFile(bytes: Uint8Array, key?: KeyObject, keyId?: string): Buffer;
}

/** A fresh synthetic key pair, alive for this process only. */
export function makeSigner(): TestSigner {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const id = keyIdOf(raw);
  return {
    keys: [{ publicKey: raw.toString('base64') }],
    keyId: id,
    privateKey,
    raw,
    signatureFile: (bytes, key = privateKey, keyId = id) => Buffer.from(JSON.stringify({ format: 1, alg: 'ed25519', keyId, sig: sign(null, bytes, key).toString('base64') })),
  };
}

/** The size of one signature file this signer makes (they all have the same length). */
export const signatureSize = (signer: TestSigner): number => signer.signatureFile(new Uint8Array(1)).length;

let sequence = 0;
/** The next manifest sequence (a fresh one for every manifest a test makes, as every real change of the manifest has one). */
export const nextSequence = (): number => ++sequence;

/**
 * Wraps a fetch: a request for `<base>texts.json.sig` is answered with a valid signature of the bytes the inner fetch served last for
 * `<base>texts.json`; everything else passes through unchanged (and the signature request never reaches the inner fetch).
 */
export function withSignature(inner: FeedFetch, base: string, signer: TestSigner): FeedFetch {
  let served: Promise<Uint8Array | undefined> | undefined;
  return async (url, init) => {
    if (url === `${base}${SIGNATURE_FILE}`) {
      const bytes = await served?.catch(() => undefined);
      if (!bytes) return new Response('missing', { status: 404 }) as FeedResponse;
      return new Response(new Uint8Array(signer.signatureFile(bytes)), { status: 200 }) as FeedResponse;
    }
    const response = await inner(url, init);
    if (url === `${base}texts.json` && response.status === 200 && response.body) {
      const copy = (response as unknown as Response).clone();
      served = copy.arrayBuffer().then((buffer) => new Uint8Array(buffer));
      served.catch(() => undefined);
    }
    return response;
  };
}
