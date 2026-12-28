// The 9-digit derivation of a key's fingerprint ("482 913 071"): eight digits from a hash, the ninth a Luhn check digit.
// identity-sync P5 (30.11.2026): no device has a Remote ID of its own any more – the derivation names the Company ID (the
// company key's, runtime/company/keys.ts) and the wake helper's key (devices/wake.ts); the phone apps and the meeting
// server derive the same digits (shared/company/codes.ts codeOf is the same rule on WebCrypto).
// Owns: deriving and formatting these digits. Never: network, storage or trust decisions.

import { createHash } from 'node:crypto';
import { companyNumberInput, shiftCompanyCode } from '../../shared/company/codes.ts';
import { luhnDigit } from '../../shared/model/remote.ts';

/** The 9 digits of a key's fingerprint (sha256 hex of its Ed25519 public key). */
export function remoteIdOf(fingerprint: string): string {
  return codeOf(`wf-remote-id-v1|${fingerprint.toLowerCase()}`);
}

/** Synchronous counterpart of shared/company newCompanyIdOf, given the key's SHA-256 hex. */
export const newCompanyIdOfFingerprint = (fingerprint: string): string => shiftCompanyCode(codeOf(companyNumberInput(fingerprint.toLowerCase())));

function codeOf(text: string): string {
  const digest = createHash('sha256').update(text).digest();
  const payload = String(digest.readUInt32BE(0) * 4 + (digest[4] & 3)).padStart(10, '0').slice(-8);
  return payload + luhnDigit(payload);
}
