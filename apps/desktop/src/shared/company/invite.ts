// The join code (2.1.87, 21.12.2026): a single-use code a company device makes ahead (devices.invite), so a device with
// no person at it – a cloud PC – joins without anyone accepting. Its text: `AJ1-<Company ID>-<43 characters>`, the
// characters the base64url of 16 bytes that bind the company key and the key of the device that made the code (a sha256
// of both, cut) and 16 random bytes, the secret. The Company ID finds the company's devices as always (remote/find.ts);
// the bind tells the joining side which company key and which device key the device that answers must prove, so a key
// ground to the same 9-digit Company ID gets nothing, and neither does another device of the company (review of PR 911:
// a member PC with a changed client could otherwise take the code and redeem it at the maker as itself). The
// secret never travels in clear: remote1 names the invite by a hash of it (`inviteIdOf`), and only after both sides
// proved their keys over the transcript (remote2) does it go – sealed under that pairing's session key, with an HKDF
// label of its own (the grant's key serves the grant alone). The device that made the code keeps another hash of the
// secret (`inviteVerifierOf`), never the secret.
// Owns: the code's text and its derivations. Never: storage, expiry or who joins (runtime/remote/invites.ts).

import { b64url, concat, fromB64url, hex, same, utf8, type Bytes } from '../bytes.ts';
import { aesKey, hkdf, open, seal, sha256 } from '../link/crypto.ts';
import { readCode } from './codes.ts';

/** How long a join code works. */
export const INVITE_TTL_MS = 30 * 60_000;
const PREFIX = 'AJ1';
const BIND = 16;
const SECRET = 16;
const TEXT = /^AJ1-(\d{9})-([A-Za-z0-9_-]{43})$/;

/** A join code read: the Company ID it finds, the company key's bind and the secret. */
export interface InviteCode { companyId: string; bind: Bytes; secret: Bytes }

/** Does this look like a join code (and not a Company ID or My ID)? */
export const isInvite = (input: string): boolean => /^\s*aj1-/i.test(input);

/** The code's text. */
export function inviteText(companyId: string, bind: Uint8Array, secret: Uint8Array): string {
  if (bind.length !== BIND || secret.length !== SECRET) throw new Error('A join code has 16 bytes of key bind and 16 of secret.');
  return `${PREFIX}-${companyId}-${b64url(concat(bind, secret))}`;
}

/** A join code typed or pasted (spaces and line breaks dropped). Throws a plain Error with a short message for anything else. */
export function readInvite(input: string): InviteCode {
  const text = input.replace(/\s+/g, '');
  const match = TEXT.exec(text.slice(0, 3).toUpperCase() + text.slice(3));
  if (!match) throw new Error('This join code is not complete. Copy all of it: AJ1-, nine digits, a dash and 43 characters.');
  const companyId = readCode(match[1]);
  const bytes = fromB64url(match[2]);
  if (bytes.length !== BIND + SECRET) throw new Error('This join code is not complete.');
  return { companyId, bind: bytes.slice(0, BIND), secret: bytes.slice(BIND) };
}

/** The 16 bytes a join code carries: the company key and the key of the device that made it (raw Ed25519, base64url). */
export async function bindOf(companyPub: string, devicePub: string): Promise<Bytes> {
  return (await sha256(concat(utf8('wf-invite-v1|bind|'), fromB64url(companyPub), utf8('|'), fromB64url(devicePub)))).slice(0, BIND);
}

/** True when `companyPub` and `devicePub` are the keys this code's bind names. */
export async function bindsTo(code: Pick<InviteCode, 'bind'>, companyPub: string, devicePub: string): Promise<boolean> {
  try { return same(await bindOf(companyPub, devicePub), code.bind); } catch { return false; }
}

const digest = async (label: string, secret: Uint8Array): Promise<Bytes> => sha256(concat(utf8(`wf-invite-v1|${label}|`), secret));

/** The public name of an invite (in remote1; the meeting server sees it): a hash of the secret, 22 characters. */
export async function inviteIdOf(secret: Uint8Array): Promise<string> {
  return `ai_${b64url((await digest('id', secret)).slice(0, 16))}`;
}

/** What the device that made the code keeps to check it (hex): another hash of the secret. */
export async function inviteVerifierOf(secret: Uint8Array): Promise<string> {
  return hex(await digest('verify', secret));
}

const sealKey = async (sessionKey: Uint8Array, t: Uint8Array) => aesKey(await hkdf(sessionKey, t, 'wf-invite-v1 seal', 32));

/** The secret sealed under the pairing's session key (its own key and counter 0: one message per pairing). */
export async function sealInvite(sessionKey: Uint8Array, t: Uint8Array, secret: Uint8Array): Promise<string> {
  return b64url(await seal(await sealKey(sessionKey, t), 0n, secret));
}

/** The secret, or undefined when it does not open with this pairing's key. */
export async function openInvite(sessionKey: Uint8Array, t: Uint8Array, sealed: unknown): Promise<Bytes | undefined> {
  if (typeof sealed !== 'string' || sealed.length > 100) return undefined;
  let bytes: Uint8Array;
  try { bytes = fromB64url(sealed); } catch { return undefined; }
  const secret = await open(await sealKey(sessionKey, t), 0n, bytes);
  return secret?.length === SECRET ? secret : undefined;
}
