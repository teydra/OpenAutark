// The short code behind the # of a guest link (openautark.com/meet/#…): 23 letters and digits, none of them easily taken
// for another (no 0, O, I or l). It holds three things, written as one number:
//   where   – 8 of the 9 digits the meeting server lists the host's key under (the ninth is their check digit),
//   who     – the first 60 bits of a hash of that key. The server only passes on what it is asked for; whether the key it
//             answers with is the host's, the guest checks here. To stand in for the host somebody would need a key of
//             their own with the same 60 bits and the same digits, some 2^86 keys to try, for a link that lives as long as
//             one meeting,
//   may     – 48 random bits, the word that opens the door. It travels only sealed to the host's key, so it can be tried
//             out nowhere but at the host itself, which lets few tries through (guest-link.ts).
// The browser sends nothing behind a # to any server: neither the website nor the meeting server learns the code.
// Owns: writing and reading the code, and whether a key is the one it names. Never: network, who is let in.

import { b64url, fromB64url, hex, random, utf8 } from '../../shared/bytes.ts';
import { fingerprint, sha256 } from '../../shared/link/crypto.ts';
import { codeOf, numberOfKey } from '../../shared/link/number.ts';
import { boxSigned } from '../../shared/link/seal.ts';
import { luhnDigit } from '../../shared/model/remote.ts';

const LETTERS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const LENGTH = 23;
const WHO_BITS = 60n;
const MAY_BITS = 48n;

export interface GuestCode { /** The host's 9 digits. */ number: string; /** The start of its key's hash, hex. */ who: string; /** What the host lets somebody in for. */ token: string }

const whoOf = async (pub: Uint8Array): Promise<string> => hex(await sha256(utf8(`autark-meet-v3|${b64url(pub)}`))).slice(0, Number(WHO_BITS) / 4);

/** What one code opens; 6 random bytes. */
export const newToken = (): string => b64url(random(Number(MAY_BITS) / 8));

/** The code for the host with this key (raw, public). */
export async function guestCode(pub: Uint8Array, token: string): Promise<string> {
  const where = BigInt((await numberOfKey(pub)).slice(0, 8));
  let rest = (((where << WHO_BITS) | BigInt(`0x${await whoOf(pub)}`)) << MAY_BITS) | BigInt(`0x${hex(fromB64url(token))}`);
  let code = '';
  for (let at = 0; at < LENGTH; at++) { code = LETTERS[Number(rest % 58n)] + code; rest /= 58n; }
  return code;
}

/** Undefined when it is none: too short, too long, a letter that is never used. */
export function readGuestCode(code: string): GuestCode | undefined {
  if (code.length !== LENGTH) return undefined;
  let value = 0n;
  for (const letter of code) {
    const digit = LETTERS.indexOf(letter);
    if (digit < 0) return undefined;
    value = value * 58n + BigInt(digit);
  }
  const bits = (count: bigint) => { const part = value & ((1n << count) - 1n); value >>= count; return part.toString(16).padStart(Number(count) / 4, '0'); };
  const may = bits(MAY_BITS);
  const who = bits(WHO_BITS);
  if (value >= 100_000_000n) return undefined;
  const where = String(value).padStart(8, '0');
  return { number: where + luhnDigit(where), who, token: b64url(Uint8Array.from(may.match(/../g)!, (byte) => parseInt(byte, 16))) };
}

const DIRECT = '2-';

/** The address a guest opens. The mark before the code tells openautark.com/meet that this host connects directly only; a link
 *  without it, from an older host, opens the older page there. */
export const guestLink = (code: string): string => `https://openautark.com/meet/#${DIRECT}${code}`;

type Invitation = GuestCode | { host: string; boxKey: string; token: string };

/** Older fragments pin both the full fingerprint and the box. Never shorten either pin. */
export function guestInvitation(fragment: string): Invitation | undefined {
  if (!fragment.includes('.')) return readGuestCode(fragment.startsWith(DIRECT) ? fragment.slice(DIRECT.length) : fragment);
  const match = /^([a-f0-9]{64})\.([\w-]{43})\.([\w-]{43})$/.exec(fragment);
  if (!match) return undefined;
  const [, host, boxKey, token] = match;
  if (b64url(fromB64url(boxKey)) !== boxKey || b64url(fromB64url(token)) !== token) return undefined;
  return { host, boxKey, token };
}

/** Same lookup as numberOfKey, but the long form already carries the fingerprint. */
export async function guestNumber(code: Invitation): Promise<string> {
  return 'number' in code ? code.number : codeOf('wf-remote-id-v1|' + code.host);
}

/** The host among what the meeting server found: check the whole invitation, then the box signature. */
export async function hostOf(code: Invitation, entries: unknown): Promise<{ pub: Uint8Array; box: string } | undefined> {
  for (const entry of Array.isArray(entries) ? entries as Array<{ pub?: unknown; box?: unknown; boxSig?: unknown } | null> : []) {
    if (typeof entry?.pub !== 'string' || typeof entry.box !== 'string') continue;
    try {
      const pub = fromB64url(entry.pub);
      const matches = 'host' in code
        ? entry.box === code.boxKey && await fingerprint(pub) === code.host
        : await whoOf(pub) === code.who && await numberOfKey(pub) === code.number;
      if (matches && await boxSigned(pub, entry.box, entry.boxSig)) return { pub, box: entry.box };
    } catch { /* not a key */ }
  }
  return undefined;
}
