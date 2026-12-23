// How a device shows that it was let in by a person's devices (My ID, 23.12.2026): R and the signatures from R down to its own
// key. The meeting server checks it before the device may answer for the number (services/remote-relay/src/numbers.ts), and a
// new device checks what the ones that answer show it. It proves that the device was in once, never that it still is: only
// the list says that. The check here takes and refuses exactly what the server does, down to the spelling of a key; the list
// itself is stricter (keys.ts).
// Owns: the proof, its check, the long form and the nine digits of R. Never: who is in, the server's commands.

import { b64url, fromB64url, hex } from '../bytes.ts';
import { codeOf } from '../link/number.ts';
import { sha256 } from '../link/crypto.ts';
import { luhnDigit } from '../model/remote.ts';
import { addText, openText } from './entries.ts';
import type { Verify } from './keys.ts';
import { chainOf, type Entries } from './list.ts';

/** Devices in a row the server takes. */
export const MAX_LINKS = 32;
/** Added to the check digit, so that a person's number never equals an older kind of ID. */
const SHIFT = 5;
const shifted = (digit: string): string => String((Number(digit) + SHIFT) % 10);

export interface PersonLink { pub: string; sig: string; join?: string }
export interface PersonProof { root: string; links: PersonLink[] }

/** The proof for `key` out of a list; undefined: it was never in, or its chain is too long. */
export function proofOf(entries: Entries, key: string): PersonProof | undefined {
  const chain = chainOf(entries, key);
  if (!chain || chain.length > MAX_LINKS) return undefined;
  return { root: chain[0].root, links: chain.map((entry) => ({ pub: entry.key, sig: entry.yes, ...(entry.t === 'add' ? { join: entry.join } : {}) })) };
}

const TEXT = /^[A-Za-z0-9_-]+$/;
function key32(value: unknown): Uint8Array | undefined {
  if (typeof value !== 'string' || value.length > 64 || !TEXT.test(value) || value.length % 4 === 1) return undefined;
  const raw = fromB64url(value);
  return raw.length === 32 ? raw : undefined;
}
function signed(verify: Verify, key: Uint8Array, text: string, sig: unknown): sig is string {
  if (typeof sig !== 'string' || sig.length > 128 || !TEXT.test(sig)) return false;
  try { return verify(key, text, fromB64url(sig)); } catch { return false; }
}

/** The proof in `value` for the device `key`, checked signature by signature; else undefined. */
export function proofOk(value: unknown, key: string, verify: Verify): PersonProof | undefined {
  const given = value as { root?: unknown; links?: unknown } | null | undefined;
  if (!given || typeof given !== 'object' || !Array.isArray(given.links) || given.links.length < 1 || given.links.length > MAX_LINKS) return undefined;
  const steps = given.links as Array<{ pub?: unknown; sig?: unknown; join?: unknown } | null | undefined>;
  const rootKey = key32(given.root);
  const last = key32(steps.at(-1)?.pub);
  if (!rootKey || !last || b64url(last) !== key) return undefined; // cheap, before any signature
  const root = b64url(rootKey);
  const links: PersonLink[] = [];
  let by = rootKey;
  for (const step of steps) {
    const raw = key32(step?.pub);
    if (!raw) return undefined;
    const pub = b64url(raw);
    const { sig, join } = step!;
    if (!links.length) {
      if (!signed(verify, by, openText(root, pub), sig)) return undefined;
      links.push({ pub, sig });
    } else {
      if (typeof join !== 'string' || join.length > 64 || !TEXT.test(join) || !signed(verify, by, addText(root, b64url(by), pub, join), sig)) return undefined;
      links.push({ pub, sig, join });
    }
    by = raw;
  }
  return { root, links };
}

/** The long form of a person: the fingerprint of R, which the server keeps with the number. */
export const longOf = async (root: string): Promise<string> => hex(await sha256(fromB64url(root)));

/** The nine digits of a long form, so whoever got one can check that it fits the digits that were typed. */
export async function personNumberOf(long: string): Promise<string> {
  const code = await codeOf(`wf-person-id-v2|${long}`);
  return code.slice(0, 8) + shifted(code[8]);
}

/** Nine digits with the check digit of a person's number, so a typo or an older kind of ID shows before anything is asked. */
export const isPersonNumber = (digits: string): boolean => /^\d{9}$/.test(digits) && shifted(luhnDigit(digits.slice(0, 8))) === digits[8];
