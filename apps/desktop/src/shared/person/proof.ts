// How a device shows that it was let in by a person's devices (My ID, 23.12.2026): R and the signatures from R down to its own
// key. The meeting server checks it before the device may answer for the number (services/remote-relay/src/numbers.ts), and a
// new device checks what the ones that answer show it. It proves that the device was in once, never that it still is: only
// the list says that. Keys and signatures are judged as in the list (keys.ts), so that the answer never hangs on the library of the one who asks;
// only a join value may be shorter than the list takes, as on the server. The server takes all that this check takes. It does not
// look for a small part in a point (main-group.ts): that costs milliseconds each, and it decides about a number, never who is in.
// Owns: the proof, its check, the long form and the nine digits of R. Never: who is in, the server's commands.

import { fromB64url, hex } from '../bytes.ts';
import { codeOf } from '../link/number.ts';
import { sha256 } from '../link/crypto.ts';
import { luhnDigit } from '../model/remote.ts';
import { addText, openText } from './entries.ts';
import { isKey, isSig, signedBy, type Verify } from './keys.ts';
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

const JOIN = /^[A-Za-z0-9_-]{1,64}$/;

/** The proof in `value` for the device `key`, checked signature by signature; else undefined. */
export function proofOk(value: unknown, key: string, verify: Verify): PersonProof | undefined {
  const given = value as { root?: unknown; links?: unknown } | null | undefined;
  if (!given || typeof given !== 'object' || !Array.isArray(given.links) || given.links.length < 1 || given.links.length > MAX_LINKS) return undefined;
  const steps = given.links as Array<{ pub?: unknown; sig?: unknown; join?: unknown } | null | undefined>;
  const { root } = given;
  if (!isKey(root) || steps.at(-1)?.pub !== key) return undefined; // cheap, before any signature; key itself is looked at as the last pub
  const links: PersonLink[] = [];
  let by = root;
  for (const step of steps) {
    const { pub, sig, join } = step ?? {};
    if (!isKey(pub) || !isSig(sig)) return undefined;
    if (!links.length) {
      if (!signedBy(verify, by, openText(root, pub), sig)) return undefined;
      links.push({ pub, sig });
    } else {
      if (typeof join !== 'string' || !JOIN.test(join) || !signedBy(verify, by, addText(root, by, pub, join), sig)) return undefined;
      links.push({ pub, sig, join });
    }
    by = pub;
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
