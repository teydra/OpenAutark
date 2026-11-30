// The 9-digit derivation of a key's fingerprint ("482 913 071"): eight digits from a hash, the ninth a Luhn check digit.
// identity-sync P5 (30.11.2026): no device has a Remote ID of its own any more – the derivation names the Company ID (the
// company key's, runtime/company/keys.ts) and the wake helper's key (devices/wake.ts); the iPhone web app and the meeting
// server derive the same digits (shared/company/codes.ts codeOf is the same rule on WebCrypto).
// Owns: deriving and formatting these digits, the peer listener's default port. Never: network, storage or trust decisions.

import { createHash } from 'node:crypto';
import { luhnDigit } from '../../shared/model/remote.ts';

export const REMOTE_ID_LENGTH = 9;

/** The 9 digits of a key's fingerprint (sha256 hex of its Ed25519 public key). */
export function remoteIdOf(fingerprint: string): string {
  const digest = createHash('sha256').update(`wf-remote-id-v1|${fingerprint.toLowerCase()}`).digest();
  const payload = String(digest.readUInt32BE(0) * 4 + (digest[4] & 3)).padStart(10, '0').slice(-8);
  return payload + luhnDigit(payload);
}

/** "482 913 071". */
export function formatRemoteId(id: string): string {
  return id.length === REMOTE_ID_LENGTH ? `${id.slice(0, 3)} ${id.slice(3, 6)} ${id.slice(6)}` : id;
}

/** Default port of the peer listener other PCs are dialed on (http/peer-server.ts). */
export const PEER_PORT = 47812;
