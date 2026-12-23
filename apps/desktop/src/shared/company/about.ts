// What a phone that pairs says about itself (22.12.2026, one device is one entry): the companies it holds already (their
// public keys) and its device mark. It goes along with every wait (remote3 `about`), sealed under the pairing's session key
// with an HKDF label of its own: the meeting server and whoever stands in the middle read neither. Until then one phone came
// in twice: an Accept for the account made a second row in a company the phone already held, under the fresh key of the new
// pairing, and the phone dropped that grant.
// The mark says "the same device as before" across a reinstall or a new pairing: 43 characters, a hash of a value only this
// device has (Android's ANDROID_ID, an iPhone's keychain value, a PC's machine id and data folder). It proves nothing about
// a person – a device that is not listed as the same user's is never the same entry – and a company keeps only a hash of it
// made with its own key (runtime/devices/marks.ts).
// `back` (23.12.2026): a phone that deleted this company itself and has no other one shows its goodbye, signed over to its new
// key, and comes in again without an Accept (runtime/remote/service.ts back).
// Everything here is optional: an app from before sends no `about`, a PC from before does not read it.
// Owns: the text of the mark, the sealing and the check of what comes in. Never: storage, or what follows from it.

import { b64url, concat, fromB64url, fromUtf8, utf8 } from '../bytes.ts';
import { aesKey, hkdf, open, seal, sha256 } from '../link/crypto.ts';
import type { Back } from './proofs.ts';

/** `have`: the companies (public keys) the phone holds or is leaving; `mark`: this device's mark; `back`: unchecked (proofs.ts backOk). */
export interface About { have?: string[]; mark?: string; back?: Back }

/** At most this many companies are named. */
export const HAVE_MAX = 100;
const ABOUT_MAX = 12_000; // 100 keys and a mark, sealed, with room
const MARK = /^[A-Za-z0-9_-]{43}$/;

export const isMark = (value: unknown): value is string => typeof value === 'string' && MARK.test(value);
export const isHave = (value: unknown): value is string[] => Array.isArray(value) && value.length <= HAVE_MAX && value.every((key) => typeof key === 'string' && key.length <= 64);

/** The mark of the device whose own value is `value` ('android', 'ios', 'pc'). */
export async function markOf(platform: string, value: string): Promise<string> {
  return b64url(await sha256(concat(utf8(`autark-mark-v1|${platform}|`), utf8(value))));
}

/** What came in, without what is not as it must be; undefined when nothing of it is left. */
export function readAbout(value: unknown): About | undefined {
  const { have, mark, back } = (value ?? {}) as { have?: unknown; mark?: unknown; back?: unknown };
  const about: About = { ...(isHave(have) ? { have } : {}), ...(isMark(mark) ? { mark } : {}), ...(back && typeof back === 'object' ? { back: back as Back } : {}) };
  return about.have || about.mark || about.back ? about : undefined;
}

const sealKey = async (sessionKey: Uint8Array, t: Uint8Array) => aesKey(await hkdf(sessionKey, t, 'wf-about-v1 seal', 32));

/** Sealed once per pairing (its own key and counter 0) and repeated as it is with every wait: a second text under this key would break it. */
export async function sealAbout(sessionKey: Uint8Array, t: Uint8Array, about: About): Promise<string> {
  return b64url(await seal(await sealKey(sessionKey, t), 0n, utf8(JSON.stringify(about))));
}

/** What the phone said, or undefined when it does not open with this pairing's key. */
export async function openAbout(sessionKey: Uint8Array, t: Uint8Array, sealed: unknown): Promise<About | undefined> {
  if (typeof sealed !== 'string' || sealed.length > ABOUT_MAX) return undefined;
  try {
    const plain = await open(await sealKey(sessionKey, t), 0n, fromB64url(sealed));
    return plain ? readAbout(JSON.parse(fromUtf8(plain))) : undefined;
  } catch { return undefined; }
}
