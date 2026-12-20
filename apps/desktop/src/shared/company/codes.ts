// The two codes a person types to reach a company (identity-sync §3.2, P5 30.11.2026): the Company ID – 9 digits of the
// company key's fingerprint, the same on every device of the company – and the Personal ID of user n – 9 digits of
// H(company key ‖ n), the same on all devices of that person. Eight digits come from a SHA-256, the ninth is a Luhn check
// digit, so a typo is caught before anything is sent (the derivation of the old Remote ID: a Company ID is the Remote ID
// of the company key). A code is an address, not a proof: the device that answers proves it belongs with its certificate
// (proofs.ts), and the 4-digit code both screens show guards against anyone in the middle (shared/link/sas.ts). The
// meeting server (services/remote-relay/src/protocol.ts) derives the same digits; the runtime and the
// Android app (relay/Crypto.java) share these bytes – test/unit/company/codes.test.ts holds the vectors.
// Owns: the derivation, the check digit, reading a typed or scanned code. Never: network, storage or trust decisions.

import { luhnDigit, validRemoteId } from '../model/remote.ts';
import { PHONE_PAIR_LINK } from '../api/methods-phone.ts';
import { fromB64url, hex, readU32, utf8 } from '../bytes.ts';
import { sha256 } from '../link/crypto.ts';

export const CODE_LENGTH = 9;

/** The 9 digits of `text`: 8 from its SHA-256, then the Luhn check digit. */
export async function codeOf(text: string): Promise<string> {
  const digest = await sha256(utf8(text));
  const payload = String(readU32(digest, 0) * 4 + (digest[4] & 3)).padStart(10, '0').slice(-8);
  return payload + luhnDigit(payload);
}

/** The fingerprint (sha256 hex) of a raw public key given in base64url. */
export const fingerprintOfKey = async (pub: string): Promise<string> => hex(await sha256(fromB64url(pub)));

/** The Company ID of a company key (raw Ed25519 public key, base64url): the Remote ID of its fingerprint. */
export const companyIdOf = async (companyPub: string): Promise<string> => codeOf(`wf-remote-id-v1|${await fingerprintOfKey(companyPub)}`);

/** The Personal ID of user `n` in the company with this key. */
export const personalIdOf = (companyPub: string, n: number): Promise<string> => codeOf(`wf-personal-id-v1|${companyPub}|${n}`);

/**
 * The role a pairing's transcript covers (shared/link/sas.ts transcript): what the code meant – a Company ID, or the
 * Personal ID of user n. Both people confirm it with the 4 digits.
 */
export const roleText = (meaning: { kind: 'company' | 'personal'; user?: number }): string => (meaning.kind === 'company' ? 'company' : `personal:${meaning.user}`);

/** The QR's text for a code: the pair link the Android app opens (App Links) and the iPhone app reads. */
export const codeLink = (code: string): string => `${PHONE_PAIR_LINK}${code.replace(/\D/g, '')}`;

/** "Enter a code" may end in "@ <IPv4>": where the device is when this network's search does not reach it (5A15 – another subnet, a VPN). */
const AT_ADDRESS = /\s*@\s*(\d{1,3}(?:\.\d{1,3}){3})\s*$/;

/** The IPv4 address after "@" in what was typed, or undefined. */
export function readAddress(input: string): string | undefined {
  const ip = AT_ADDRESS.exec(input.trim())?.[1];
  return ip && ip.split('.').every((part) => Number(part) <= 255) ? ip : undefined;
}

/**
 * What a person typed or scanned into "Enter a code": 9 digits (spaces and dashes allowed) or the QR's pair link. Throws a
 * plain Error with a short message for anything else or a typo.
 */
export function readCode(input: string): string {
  let text = input.trim().replace(AT_ADDRESS, '');
  const hash = text.lastIndexOf('#');
  if (hash >= 0 && /\/pair\/?#/.test(text)) text = text.slice(hash + 1);
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) throw new Error('Enter the 9-digit Company ID or My ID.');
  if (digits.length !== CODE_LENGTH) throw new Error('A code has 9 digits.');
  if (!validRemoteId(digits)) throw new Error('This code has a typo. Check the digits.');
  return digits;
}
