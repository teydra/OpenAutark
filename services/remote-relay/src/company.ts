// Protocol 2 of the meeting server (identity-sync §3.3, P5 30.11.2026): a device registers with its company certificate –
// the company key's signature over {device n, user n, device key} (apps/desktop/src/shared/company/proofs.ts certText) –
// and the server derives the Company ID from it (the Remote ID of the company key's fingerprint), groups presence by
// company (every device of a company sees the others online, with the address it is seen on), and finds a device under
// the Company ID and under the Personal IDs it names (user numbers, ≤ 256: its own user's, on a CEO user's device every
// user's – the server needs no roles). Each device names the fingerprints of removed devices (≤ 256); the server gives
// those no presence and lists them under no ID. The derivations are the desktop's (shared/company/codes.ts), byte for byte.
// Owns: parsing and checking the protocol-2 fields, the Personal ID derivation. Never: sockets, state or logging.

import { createHash } from 'node:crypto';
import { b64url, fingerprintOf, isFingerprint, key32, remoteIdOf, signed } from './protocol.ts';

/** User numbers a device may answer for, and removed fingerprints it may name. */
export const MAX_USERS = 256;
export const MAX_REMOVED = 256;

export interface CompanyCert { company: string; device: number; user: number; key: string; sig: string }
/** What a protocol-2 registration proves: its company (key and ID), its certificate, the Personal IDs it answers for (id → user). */
export interface Membership { company: string; companyId: string; cert: CompanyCert; answers: Map<string, number> }

const isN = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) < 1e9;

/** The Luhn-checked 9 digits of a text (the desktop's codeOf). */
export function codeOf(text: string): string {
  const digest = createHash('sha256').update(text, 'utf8').digest();
  const payload = String(digest.readUInt32BE(0) * 4 + (digest.readUInt8(4) & 3)).padStart(10, '0').slice(-8);
  let sum = 0;
  for (let index = 0; index < payload.length; index++) {
    let digit = Number(payload[payload.length - 1 - index]);
    if (index % 2 === 0) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  return payload + String((10 - (sum % 10)) % 10);
}

/** The Personal ID of user `n` in the company with key `company` (base64url). */
export const personalIdOf = (company: string, n: number): string => codeOf(`wf-personal-id-v1|${company}|${n}`);

/**
 * The membership a hello or update proves for the device with key `pub`: a certificate for exactly this key, signed by
 * its company key; the Personal IDs of the user numbers it names. Undefined without a valid certificate.
 */
export function membershipOf(frame: Record<string, unknown>, pub: Buffer): Membership | undefined {
  const c = frame.cert as Partial<CompanyCert> | null | undefined;
  if (!c || typeof c !== 'object' || !isN(c.device) || !isN(c.user) || typeof c.sig !== 'string') return undefined;
  const company = key32(c.company);
  if (!company || c.key !== b64url(pub)) return undefined;
  const companyB64 = b64url(company);
  if (!signed(company, `wf-cert-v1|${companyB64}|${c.device}|${c.user}|${c.key}`, c.sig)) return undefined;
  const users = Array.isArray(frame.users) ? frame.users.filter(isN).slice(0, MAX_USERS) : [];
  const answers = new Map<string, number>();
  for (const n of new Set([c.user, ...users])) answers.set(personalIdOf(companyB64, n), n);
  return { company: companyB64, companyId: remoteIdOf(fingerprintOf(company)), cert: { company: companyB64, device: c.device, user: c.user, key: c.key, sig: c.sig }, answers };
}

/** The removed fingerprints a frame names (≤ MAX_REMOVED, well-formed only). */
export function removedOf(value: unknown): Set<string> {
  return new Set(Array.isArray(value) ? value.filter(isFingerprint).slice(0, MAX_REMOVED) : []);
}
