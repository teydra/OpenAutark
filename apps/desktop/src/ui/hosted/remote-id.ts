// The iPhone web app's Remote ID (remote/id.ts) and person code chain check (B-084, remote/code.ts), on the link core's
// WebCrypto primitives (identity-sync P3, 30.11.2026: the rest of the old hosted crypto.ts – keys, X25519, HKDF, the
// counter cipher – is shared/link now). P5 replaces both with the Company ID and Personal IDs.
// Owns: these two checks. Never: stores keys, sockets, or logs key material.

import { fromB64url, utf8 } from '../../shared/bytes.ts';
import { luhnDigit } from '../../shared/model/remote.ts';
import { fingerprint, verify } from '../../shared/link/index.ts';

/** The 9-digit Remote ID of a fingerprint (remote/id.ts): 8 digits from a hash plus a Luhn check digit. */
export async function remoteIdOf(fp: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`wf-remote-id-v1|${fp.toLowerCase()}`)));
  const high = new DataView(digest.buffer).getUint32(0);
  const payload = String(high * 4 + (digest[4] & 3)).padStart(10, '0').slice(-8);
  return payload + luhnDigit(payload);
}

/**
 * B-084: true when the key `fp` may answer for `remoteId` – its own Remote ID, or a person code chain {root, links:[{pub,
 * sig}]} from the code's root to it (≤ 8 links, each signed by the previous key over "wf-code-v1|<member fingerprint>";
 * runtime/remote/code.ts belongs).
 */
export async function belongs(remoteId: string, fp: string, chain: unknown): Promise<boolean> {
  if ((await remoteIdOf(fp)) === remoteId) return true;
  const c = chain as { root?: unknown; links?: unknown } | null;
  if (!c || typeof c !== 'object' || typeof c.root !== 'string' || !Array.isArray(c.links) || c.links.length > 8) return false;
  try {
    let prev = fromB64url(c.root);
    if (prev.length !== 32 || (await remoteIdOf(await fingerprint(prev))) !== remoteId) return false;
    for (const link of c.links as Array<{ pub?: unknown; sig?: unknown }>) {
      if (typeof link?.pub !== 'string' || typeof link.sig !== 'string') return false;
      const pub = fromB64url(link.pub);
      if (pub.length !== 32 || !(await verify(prev, utf8(`wf-code-v1|${await fingerprint(pub)}`), fromB64url(link.sig)))) return false;
      prev = pub;
    }
    return (await fingerprint(prev)) === fp.toLowerCase();
  } catch {
    return false;
  }
}
