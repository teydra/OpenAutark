// What proves membership in a company (identity-sync §3.2, P5 30.11.2026), checked the same by the runtime
// and (its own copy) the meeting server:
// - the certificate: the company key's signature over {device n, user n, device key}. Every device holds the company key
//   and signs its own; it proves membership to strangers – the meeting server groups presence by company with it, and a
//   device that types a code checks that the device answering really belongs to that company;
// - a signed list row: a device's row in the devices list (and its user's row, for a user that came with it), signed by a
//   device that is in the list – the one that accepted it. Link trust is the devices list: a device I have not heard of
//   shows its row in the hello, and I take it when its signer is in my list and not removed (runtime/company);
// - a signed removal: "device key K removed at T", signed by the device that removed it – taken only from a device of a
//   CEO user, so a removed device's copy of the company key buys it nothing;
// - a signed goodbye: "I, the device of row R with key K, left at T", signed by that device itself – it ends that one row;
// - a signed word about a role: "person P is a CEO, or is one no longer, by decision L", signed by the device that decided it;
// - the sealed grant: what the accepting device hands a new device (the company key, its certificate and row, the lists),
//   encrypted under the pairing's session key, so it never travels readable – not over the LAN, not through the server.
// Owns: these shapes, their signed texts and checks. Never: signing (the runtime holds the keys), storage or trust decisions.

import { stable } from '../text/stable-json.ts';
import { b64url, fromB64url, fromUtf8, utf8 } from '../bytes.ts';
import { aesKey, hkdf, open, seal, verify } from '../link/crypto.ts';
import { countsBeside, isKey as isOneKey, isSig as isOneSig } from '../person/keys.ts';

const KEY = /^[A-Za-z0-9_-]{43}$/;
const SIG = /^[A-Za-z0-9_-]{86}$/;
const isKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value);
const isSig = (value: unknown): value is string => typeof value === 'string' && SIG.test(value);
const isN = (value: unknown, min = 1): value is number => Number.isSafeInteger(value) && (value as number) >= min && (value as number) < 1e9;
/** A time in ms since 1970 (0 allowed). */
const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const plain = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/**
 * Whether `key` signed exactly `text`, answered alike by every app: the one spelling of both, and beside the library's yes the
 * same rule as for My ID (person/keys.ts says why). So one company list reads the same on every device.
 */
async function signedBy(key: string, text: string, sig: string): Promise<boolean> {
  if (!isOneKey(key) || !isOneSig(sig)) return false;
  try {
    const [pub, raw] = [fromB64url(key), fromB64url(sig)];
    return (await verify(pub, utf8(text), raw)) && countsBeside(pub, raw);
  } catch { return false; }
}

// ------------------------------------------------------------------ the certificate

export interface Cert { company: string; device: number; user: number; key: string; sig: string }
export type CertBody = Omit<Cert, 'sig'>;

export const certText = (c: CertBody): string => `wf-cert-v1|${c.company}|${c.device}|${c.user}|${c.key}`;

/** The certificate when it is well-formed and the company key signed it (and, given, it is for `key`); else undefined. */
export async function certOk(value: unknown, key?: string): Promise<Cert | undefined> {
  const c = value as Partial<Cert> | null;
  if (!c || typeof c !== 'object' || !isKey(c.company) || !isKey(c.key) || !isN(c.device) || !isN(c.user) || !isSig(c.sig)) return undefined;
  if (key !== undefined && c.key !== key) return undefined;
  const cert: Cert = { company: c.company, device: c.device, user: c.user, key: c.key, sig: c.sig };
  return (await signedBy(cert.company, certText(cert), cert.sig)) ? cert : undefined;
}

// ------------------------------------------------------------------ signed list rows

/** A device's row as it travels (runtime/numbers DeviceEntry plus its link id `ref`). */
export interface RowDevice {
  n: number; user: number; kind: 'pc' | 'phone' | 'web'; name: string; key: string; ref: string; addedAt: number;
  addedBy?: number; commOnly?: true;
  /** A row signed before identity-sync P8 may carry a phone's token hash (still verified as signed); new rows never do – a phone holds no token. */
  token?: string;
}
/** A user's row as it travels with the device it came with. */
export interface RowUser { n: number; kind: 'human' | 'ai'; name: string; role: 'ceo' | 'member'; ref: string; manager?: number; title?: string; addedAt?: number }
export interface RowBody { device: RowDevice; user?: RowUser }
/** `by`: the signing device's key (stable across renumbering). */
export interface SignedRow extends RowBody { by: string; sig: string }

export const rowText = (body: RowBody, by: string): string => `wf-row-v1|${stable({ device: body.device, user: body.user ?? null })}|${by}`;

const DEVICE_REF = /^dev_[0-9a-z]{10,40}$/;

function rowDevice(value: unknown): RowDevice | undefined {
  const d = value as Partial<RowDevice> | null;
  if (!d || typeof d !== 'object' || !isN(d.n) || !isN(d.user) || !['pc', 'phone', 'web'].includes(d.kind as string) || !plain(d.name, 60) || !isKey(d.key)) return undefined;
  if (typeof d.ref !== 'string' || !DEVICE_REF.test(d.ref) || !isTime(d.addedAt)) return undefined;
  if (d.addedBy !== undefined && !isN(d.addedBy)) return undefined;
  if (d.token !== undefined && !(typeof d.token === 'string' && /^[0-9a-f]{64}$/.test(d.token))) return undefined;
  return {
    n: d.n, user: d.user, kind: d.kind as RowDevice['kind'], name: d.name, key: d.key, ref: d.ref, addedAt: d.addedAt as number,
    ...(d.addedBy !== undefined ? { addedBy: d.addedBy } : {}), ...(d.commOnly === true ? { commOnly: true as const } : {}), ...(d.token ? { token: d.token } : {}),
  };
}

function rowUser(value: unknown): RowUser | undefined {
  const u = value as Partial<RowUser> | null;
  if (!u || typeof u !== 'object' || !isN(u.n) || (u.kind !== 'human' && u.kind !== 'ai') || !plain(u.name, 80) || (u.role !== 'ceo' && u.role !== 'member') || !plain(u.ref, 128)) return undefined;
  if (u.manager !== undefined && !isN(u.manager)) return undefined;
  if (u.title !== undefined && typeof u.title !== 'string') return undefined;
  return {
    n: u.n, kind: u.kind, name: u.name, role: u.role, ref: u.ref, ...(u.manager !== undefined ? { manager: u.manager } : {}),
    ...(u.title ? { title: u.title.slice(0, 80) } : {}), ...(isTime(u.addedAt) ? { addedAt: u.addedAt } : {}),
  };
}

/** The row when it is well-formed and `by` signed exactly it; else undefined (whether `by` is trusted is the caller's). */
export async function rowOk(value: unknown): Promise<SignedRow | undefined> {
  const r = value as Partial<SignedRow> | null;
  if (!r || typeof r !== 'object' || !isKey(r.by) || !isSig(r.sig)) return undefined;
  const device = rowDevice(r.device);
  const user = r.user === undefined || r.user === null ? undefined : rowUser(r.user);
  if (!device || (r.user !== undefined && r.user !== null && !user) || (user && user.n !== device.user)) return undefined;
  const body: RowBody = { device, ...(user ? { user } : {}) }; // a field this parse drops changes the signed text: refused
  return (await signedBy(r.by, rowText(body, r.by), r.sig)) ? { ...body, by: r.by, sig: r.sig } : undefined;
}

// ------------------------------------------------------------------ signed removals

export interface Removal { key: string; at: number; by: string; sig: string }
export const removalText = (r: Omit<Removal, 'sig'>): string => `wf-removed-v1|${r.key}|${r.at}|${r.by}`;

/** The removal when it is well-formed and `by` signed it; else undefined. */
export async function removalOk(value: unknown): Promise<Removal | undefined> {
  const r = value as Partial<Removal> | null;
  if (!r || typeof r !== 'object' || !isKey(r.key) || !isKey(r.by) || !isTime(r.at) || !isSig(r.sig)) return undefined;
  const removal: Removal = { key: r.key, at: r.at, by: r.by, sig: r.sig };
  return (await signedBy(removal.by, removalText(removal), removal.sig)) ? removal : undefined;
}

// ------------------------------------------------------------------ signed leaves

/**
 * 21.12.2026: "person `user` (their user's record id – stable across renumbering) left the company on all their devices
 * at T", with the keys of their devices then, signed by the device that made it (one of theirs, or a CEO's). Whether
 * that signer is trusted, and which device it names, is the runtime's (runtime/company/leave.ts).
 */
export interface Leave { user: string; keys: string[]; at: number; by: string; sig: string }
/** The most device keys one leave names. */
export const LEAVE_KEYS_MAX = 64;
export const leaveText = (l: Omit<Leave, 'sig'>): string => `wf-left-v1|${l.user}|${l.keys.join(',')}|${l.at}|${l.by}`;
const LEAVE_USER = /^[^|,]{1,128}$/; // no separator of the signed text: one text reads one way

/** The leave when it is well-formed and `by` signed it; else undefined. */
export async function leaveOk(value: unknown): Promise<Leave | undefined> {
  const l = value as Partial<Leave> | null;
  if (!l || typeof l !== 'object' || typeof l.user !== 'string' || !LEAVE_USER.test(l.user) || !isKey(l.by) || !isTime(l.at) || !isSig(l.sig)) return undefined;
  if (!Array.isArray(l.keys) || l.keys.length === 0 || l.keys.length > LEAVE_KEYS_MAX || !l.keys.every(isKey)) return undefined;
  const leave: Leave = { user: l.user, keys: [...l.keys], at: l.at, by: l.by, sig: l.sig };
  return (await signedBy(leave.by, leaveText(leave), leave.sig)) ? leave : undefined;
}

// ------------------------------------------------------------------ signed goodbyes of one device

/**
 * 23.12.2026 ("Delete from this device"): the device with key `key` left the company at T, signed by that device itself.
 * `ref` is its row in the company's devices list: a phone may carry one key in several companies, so the goodbye names the
 * one it left. Which row it ends, and when it ends none, is the runtime's (runtime/company/gone.ts).
 */
export interface Gone { ref: string; key: string; at: number; sig: string }
export const goneText = (g: Omit<Gone, 'sig'>): string => `wf-gone-v1|${g.ref}|${g.key}|${g.at}`;
/** A phone's own yes to "Add to this device": the company and the new key it made for it, signed with the key it is linked with. */
export const addText = (company: string, pub: string): string => `wf-add-v1|${company}|${pub}`;
export const addOk = (key: string, company: string, pub: string, sig: unknown): Promise<boolean> =>
  typeof sig === 'string' ? signedBy(key, addText(company, pub), sig) : Promise.resolve(false);

/** The goodbye when it is well-formed and its own device signed it; else undefined. */
export async function goneOk(value: unknown): Promise<Gone | undefined> {
  const g = value as Partial<Gone> | null;
  if (!g || typeof g !== 'object' || typeof g.ref !== 'string' || !DEVICE_REF.test(g.ref) || !isKey(g.key) || !isTime(g.at) || !isSig(g.sig)) return undefined;
  const gone: Gone = { ref: g.ref, key: g.key, at: g.at, sig: g.sig };
  return (await signedBy(gone.key, goneText(gone), gone.sig)) ? gone : undefined;
}

/**
 * A phone that deleted its only company asks to come back: its own goodbye, and `sig` – the key it had there says yes to the
 * new key `pub` of this pairing. So a goodbye somebody else saw brings nobody in.
 */
export interface Back { gone: Gone; sig: string }
export const backText = (g: Pick<Gone, 'ref' | 'key' | 'at'>, pub: string): string => `wf-back-v1|${g.ref}|${g.key}|${g.at}|${pub}`;
export async function backOk(value: unknown, pub: string): Promise<Gone | undefined> {
  const { gone: said, sig } = (value ?? {}) as { gone?: unknown; sig?: unknown };
  const gone = await goneOk(said);
  return gone && typeof sig === 'string' && await signedBy(gone.key, backText(gone, pub), sig) ? gone : undefined;
}

// ------------------------------------------------------------------ signed words about a role

/**
 * Person `user` (their user's record id) is a CEO from decision `l` on, or is one no longer, signed by the device that decided
 * it. Whose word counts, and which of two, is the runtime's (runtime/company/role-words.ts).
 */
export interface RoleWord { user: string; role: 'ceo' | 'member'; l: number; by: string; sig: string }
/** The highest count a word can have. */
export const ROLE_COUNT_MAX = 2 ** 41 - 1;
export const roleWordText = (w: Omit<RoleWord, 'sig'>): string => `wf-role-v1|${w.user}|${w.role}|${w.l}|${w.by}`;

/** The word when it is well-formed and `by` signed it; else undefined. */
export async function roleWordOk(value: unknown): Promise<RoleWord | undefined> {
  const w = value as Partial<RoleWord> | null;
  if (!w || typeof w !== 'object' || typeof w.user !== 'string' || !LEAVE_USER.test(w.user) || (w.role !== 'ceo' && w.role !== 'member') || !isKey(w.by) || !isSig(w.sig)) return undefined;
  if (!isTime(w.l) || w.l < 1 || w.l > ROLE_COUNT_MAX) return undefined;
  const word: RoleWord = { user: w.user, role: w.role, l: w.l, by: w.by, sig: w.sig };
  return (await signedBy(word.by, roleWordText(word), word.sig)) ? word : undefined;
}

// ------------------------------------------------------------------ the sealed grant

const grantKey = async (sessionKey: Uint8Array, t: Uint8Array) => aesKey(await hkdf(sessionKey, t, 'wf-pair-v2 grant', 32));

/** The longest sealed grant any device opens (the phones' apps have the same limit). */
export const GRANT_MAX = 400_000;
/** How many characters `grant` has once sealed (16 bytes of tag, base64url). */
export const sealedLength = (grant: unknown): number => Math.ceil((utf8(JSON.stringify(grant)).length + 16) * 4 / 3);

/** The grant sealed under the pairing's session key (one message per key: counter 0). */
export async function sealGrant(sessionKey: Uint8Array, t: Uint8Array, grant: unknown): Promise<string> {
  return b64url(await seal(await grantKey(sessionKey, t), 0n, utf8(JSON.stringify(grant))));
}

/** The opened grant, or undefined when it does not open with this session. */
export async function openGrant(sessionKey: Uint8Array, t: Uint8Array, sealed: unknown): Promise<unknown> {
  if (typeof sealed !== 'string' || sealed.length > GRANT_MAX) return undefined;
  let bytes: Uint8Array;
  try { bytes = fromB64url(sealed); } catch { return undefined; }
  const plainBytes = await open(await grantKey(sessionKey, t), 0n, bytes);
  if (!plainBytes) return undefined;
  try { return JSON.parse(fromUtf8(plainBytes)); } catch { return undefined; }
}
