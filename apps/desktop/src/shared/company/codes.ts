// The two codes a person types to reach a company (identity-sync §3.2, P5 30.11.2026): the Company ID – 9 digits of the
// the company key's fingerprint – and the Personal ID of user n – 9 digits of H(company key ‖ n). Legacy codes use a
// plain Luhn digit. Newly reserved companies have their own domain and check digit, separate from My ID as well.
// A code is an address, not a proof: the device that answers proves it belongs with its certificate
// (proofs.ts). Which company is meant, the pair link says – it names the company's key before the digits, and only its
// devices are asked –, or the person, who types the code the new device shows on their other one (shared/link/sas.ts). The
// meeting server (services/remote-relay/src/protocol.ts) derives the same digits; the runtime and the
// Android app (relay/Crypto.java) share these bytes – test/unit/company/vectors.test.ts holds the vectors.
// Owns: the derivation, the check digit, the pair link, reading a typed or scanned code. Never: network, storage or trust decisions.

import { luhnDigit, validRemoteId } from '../model/remote.ts';
import { PHONE_PAIR_LINK } from '../api/methods-phone.ts';
import { b64url, fromB64url, hex } from '../bytes.ts';
import { sha256 } from '../link/crypto.ts';
import { readQr } from '../link/find/links.ts';
import { codeOf, numberOfKey } from '../link/number.ts';

export const CODE_LENGTH = 9;

export { codeOf };

/** The fingerprint (sha256 hex) of a raw public key given in base64url. */
export const fingerprintOfKey = async (pub: string): Promise<string> => hex(await sha256(fromB64url(pub)));

/** The legacy Company ID of a company key (raw Ed25519 public key, base64url): the Remote ID of its fingerprint. */
export const companyIdOf = async (companyPub: string): Promise<string> => numberOfKey(fromB64url(companyPub));

// Same bytes as services/remote-relay/src/numbers.ts. Only the reservation lifecycle chooses the new format.
export const companyNumberInput = (fingerprint: string): string => `wf-company-id-v2|${fingerprint}`;
const shifted = (digit: string): string => String((Number(digit) + 2) % 10);
export const shiftCompanyCode = (code: string): string => code.slice(0, 8) + shifted(code[8]);
export const isNewCompanyId = (id: string): boolean => /^\d{9}$/.test(id) && shifted(luhnDigit(id.slice(0, 8))) === id[8];

export const newCompanyIdOf = async (companyPub: string): Promise<string> =>
  shiftCompanyCode(await codeOf(companyNumberInput(await fingerprintOfKey(companyPub))));

/** After checking the certificate, verify the digits against its company key in the domain they specify. */
export const companyIdMatches = async (companyPub: string, id: string): Promise<boolean> =>
  id === await (isNewCompanyId(id) ? newCompanyIdOf(companyPub) : companyIdOf(companyPub));

/** The Personal ID of user `n` in the company with this key. */
export const personalIdOf = (companyPub: string, n: number): Promise<string> => codeOf(`wf-personal-id-v1|${companyPub}|${n}`);

/**
 * The role a pairing's transcript covers (shared/link/sas.ts transcript): what the code meant – a Company ID, or the
 * Personal ID of user n. The typed code confirms it.
 */
export const roleText = (meaning: { kind: 'company' | 'personal'; user?: number }): string => (meaning.kind === 'company' ? 'company' : `personal:${meaning.user}`);

/** What a typed or scanned code says: its 9 digits and, in a pair link that names it, the company's key (raw Ed25519, base64url). */
export interface PairCode { digits: string; company?: string }

/**
 * The QR's text for a code: the pair link the Android app opens (App Links) and the iPhone app reads, `…/pair/#<company
 * key>#<9 digits>`. The digits stand last: an app from before the key reads what follows the last "#".
 */
export const codeLink = (code: string, company?: string): string => `${PHONE_PAIR_LINK}${company ? `${company}#` : ''}${code.replace(/\D/g, '')}`;

/** A code read, written again: the link when it names the company, else its digits. */
export const pairText = (code: PairCode): string => (code.company ? codeLink(code.digits, code.company) : code.digits);

/** What follows the "#" of a pair link; some apps hand it on as %23. */
const PAIR_LINK = /\/pair\/?(?:#|%23)(.*)$/is;
export const CUT_LINK = 'This link is not complete. Scan the QR code again.';

/** The text of the QR code a company shows: it names one device and a value of its own, neither the number nor the company's key. */
export const isCompanyQr = (text: unknown): text is string => readQr(text)?.want === 'company';

/** Whether a text is what pairText writes: nine digits, or the whole link that names the company's key with them. The QR code's text stands as it is. */
export function isPairText(text: unknown): text is string {
  if (isCompanyQr(text)) return true;
  try { return typeof text === 'string' && pairText(readPairCode(text)) === text; } catch { return false; }
}

/** "Enter a code" may end in "@ <IPv4>": where the device is when this network's search does not reach it (5A15 – another subnet, a VPN). */
const AT_ADDRESS = /\s*@\s*(\d{1,3}(?:\.\d{1,3}){3})\s*$/;

/** The IPv4 address after "@" in what was typed, or undefined. */
export function readAddress(input: string): string | undefined {
  const ip = AT_ADDRESS.exec(input.trim())?.[1];
  return ip && ip.split('.').every((part) => Number(part) <= 255) ? ip : undefined;
}

/** 32 bytes in base64url, written the one way they are (43 characters). */
function isKey(text: string): boolean {
  if (!/^[\w-]{43}$/.test(text)) return false;
  return b64url(fromB64url(text)) === text;
}

/**
 * What a person typed or scanned into "Enter a code": 9 digits (spaces and dashes allowed) or the QR's pair link, with the
 * company's key or – from an older Autark – without. A link that is cut or damaged is not read as its digits alone. Throws
 * a plain Error with a short message for anything else or a typo.
 */
export function readPairCode(input: string): PairCode {
  const text = input.trim().replace(AT_ADDRESS, '');
  const link = PAIR_LINK.exec(text)?.[1].split(/#|%23/i);
  if (!link) return { digits: readDigits(text) };
  const digits = link.pop()!.replace(/[\s-]/g, '');
  if (link.length > 1 || (link.length && !isKey(link[0])) || !/^\d{9}$/.test(digits)) throw new Error(CUT_LINK);
  return { digits: readDigits(digits), ...(link.length ? { company: link[0] } : {}) };
}

/** The 9 digits of a code, typed or in a link (readPairCode). */
export const readCode = (input: string): string => readPairCode(input).digits;

function readDigits(text: string): string {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) throw new Error('Enter the 9-digit Company ID or My ID.');
  if (digits.length !== CODE_LENGTH) throw new Error('A code has 9 digits.');
  if (!validRemoteId(digits) && !isNewCompanyId(digits)) throw new Error('This code has a typo. Check the digits.');
  return digits;
}
