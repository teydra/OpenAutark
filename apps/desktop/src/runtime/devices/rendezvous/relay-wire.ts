// What the meeting server's frames may hold, as relay-client.ts reads them: a PC's fingerprint, a pairing source tag, a
// device of my company with its certificate, the devices found by a code, the answer about a person's number (My ID), the port told with this PC's address, the server's day for its budgets, the
// plain line for a socket that did not connect, and the limits it keeps.
// Split out of relay-client.ts (0.3.25, its hard line limit) without a change in behaviour.
// Owns: these shapes and lines. Never: opens a connection, logs, or trusts a value it did not check.

import { boxSigned } from '../../../shared/link/index.ts';
import { b64url, fingerprintOf, fromB64url, verifyEd25519 } from '../keys.ts';
import { overIpv6 } from '../net-change.ts';
import { isKey, longOf, personNumberOf, proofOk, type Verify } from '../../../shared/person/index.ts';
import { bindOf, certOk, newCompanyIdOf } from '../../../shared/company/index.ts';
import type { FindBy, NumberReply, RelayCompany, RelayEntry, RelayPerson } from './relay-shapes.ts';
import type { RingOutcome } from '../../contracts/phone-ring.ts';

export const FINGERPRINT = /^[0-9a-f]{64}$/;
export const SOURCE_TAG = /^[0-9a-f]{16}$/;

/** `of`, the company a device's certificate names, is this PC's own `company`, and nobody removed that device from it. */
export const isMate = (company: RelayCompany | undefined, of: string | undefined, fp: string): boolean =>
  of !== undefined && company?.cert?.company === of && !company.removed.includes(fp);

/** The company of a device the server shows as one of mine: its certificate is genuine, for the key of this very fingerprint, and names
 * my own company; else undefined. */
export async function mateIn(entry: Record<string, unknown>, fp: string, company: RelayCompany | undefined): Promise<string | undefined> {
  const { pub } = entry;
  if (!company?.cert || !isKey(pub) || fingerprintOf(fromB64url(pub)) !== fp) return undefined;
  const of = (await certOk(entry.cert, pub))?.company;
  return isMate(company, of, fp) ? of : undefined;
}

/** The port told with the address the server sees `ws` come from: the router's opening over IPv4, over IPv6 this PC's own. */
export function portTold(ws: unknown, own?: number, outside?: number): { port?: number } {
  const port = overIpv6(ws) ? own : outside ?? own;
  return port ? { port } : {};
}

/** The devices of a `found` answer whose box key their own key signed, at most 4. */
export async function entriesIn(reply: Record<string, unknown>, reserved?: { id: string; by?: FindBy }): Promise<RelayEntry[]> {
  if (reserved && (reply.kind !== 'company' || reply.root !== undefined || !Array.isArray(reply.entries) || reply.entries.length > 4)) return [];
  const entries = Array.isArray(reply.entries) ? reply.entries.slice(0, 4) as Array<Record<string, unknown>> : [];
  const out: RelayEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry.pub !== 'string' || !(await boxSigned(entry.pub, entry.box, entry.boxSig))) continue;
    const fp = fingerprintOf(fromB64url(entry.pub));
    if (reserved) {
      // Only the digits and optional fingerprint went to the server. Check every local pin before even asking the peer who it is.
      const { by, id } = reserved;
      if (entry.as !== undefined || entry.chain !== undefined || entry.links !== undefined || (by?.fp && by.fp !== fp)) continue;
      const cert = await certOk(entry.cert, entry.pub);
      if (!cert || (by?.company && by.company !== cert.company) || await newCompanyIdOf(cert.company) !== id) continue;
      if (by?.bind && by.bind !== b64url(await bindOf(cert.company, entry.pub))) continue;
      out.push({ fp, pub: entry.pub, box: entry.box as string, cert });
      continue;
    }
    const as = Number.isSafeInteger(entry.as) ? { as: entry.as as number } : {};
    out.push({ fp, pub: entry.pub, box: entry.box as string, ...(entry.cert ? { cert: entry.cert } : {}), ...as });
  }
  return out;
}

/** So many devices of one person the server names (services/remote-relay). */
const MAX_OWN = 8;
/** And of these so many behind one address. An answer with fewer in all left nobody out, whatever addresses they have. */
const MAX_BEHIND_ONE = 4;
const verify: Verify = (key, text, sig) => verifyEd25519(key, Buffer.from(text, 'utf8'), sig);

/** The devices in a `found` answer for the person's number `digits`, at most 8: their key gives these very digits, the signatures lead
 * from it to the device, and the device signed its box key. Undefined: none did. The server could name anybody; what it cannot do is
 * show another person's device as one of this person's. Neither can it say who is still in: that only the person's own list does. */
export async function personIn(reply: Record<string, unknown>, digits: string): Promise<RelayPerson | undefined> {
  const { root } = reply;
  if (!isKey(root) || !Array.isArray(reply.entries) || await personNumberOf(await longOf(root)) !== digits) return undefined;
  const devices: RelayPerson['devices'] = [];
  for (const entry of reply.entries.slice(0, MAX_OWN) as Array<Record<string, unknown> | null>) {
    const { pub, box, boxSig, links } = entry ?? {};
    if (!isKey(pub) || devices.some((other) => other.pub === pub) || !(await boxSigned(pub, box, boxSig))) continue;
    const proof = proofOk({ root, links }, pub, verify);
    if (proof) devices.push({ fp: fingerprintOf(fromB64url(pub)), pub, box: box as string, links: proof.links });
  }
  return devices.length ? { root, ...(reply.entries.length < MAX_BEHIND_ONE ? { whole: true as const } : {}), devices } : undefined;
}

/** The answer to `take` and `have`. Without `yes` it is neither yes nor no: why, and the seconds the server asks to wait. */
export function numberIn(reply: Record<string, unknown>): NumberReply {
  if (reply.t === 'number' && typeof reply.yes === 'boolean') return { yes: reply.yes };
  return { code: typeof reply.code === 'string' ? reply.code.slice(0, 20) : 'unreadable', ...(Number.isFinite(reply.wait) ? { wait: reply.wait as number } : {}) };
}

/** The server's UTC day (its budgets start at 0 each day). */
export const today = (at: number) => new Date(at).toISOString().slice(0, 10);

export function socketError(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  // 2.1.87: a proxy from the environment (http/env-proxy.ts) refused the tunnel or did not answer – its own words, and what helps
  const message = String((error as { message?: unknown })?.message ?? '');
  if (code === 'EPROXY' && /^proxy refused \S+: 403\b/.test(message)) return `The meeting server is not reachable: ${message.slice(0, 200)} – allow this host in the network settings of the cloud environment or proxy`;
  if (message.startsWith('proxy ')) return `The meeting server is not reachable: ${message.slice(0, 200)}`;
  return typeof code === 'string' && /^E[A-Z]+$/.test(code) ? `The meeting server is not reachable (${code})` : 'The meeting server is not reachable';
}

export const PROBE_MS = 5_000;
export const OPEN_TIMEOUT_MS = 10_000;
/** `take` and `have` wait for the server's database; a lost answer is asked again (My ID). */
export const NUMBER_TIMEOUT_MS = 20_000;
export const RING_REPLY_MS = 15_000; // the server asks Apple first

/** The server's answer to a ring: a code this PC does not know is 'failed'. */
export const ringOutcome = ({ ok, code }: Record<string, unknown>): RingOutcome => ok === true ? 'ok' : code === 'off' || code === 'gone' || code === 'busy' ? code : 'failed';
export const MAX_INCOMING_PER_PEER = 2;
export const MAX_INCOMING = 32;
/** A relay that does not take tunnel data this fast loses the tunnel (memory stays bounded). */
export const MAX_SEND_BUFFER = 16 * 1024 * 1024;
/** The server drops a longer control frame without naming its ref (services/remote-relay/src/protocol.ts MAX_CONTROL_BYTES). */
const MAX_CONTROL_BYTES = 16 * 1024;
const TOO_LONG = { ok: false, error: { code: 'unavailable', message: 'The answer is too long for the meeting server. Update Autark on both devices, then try again.' } };

/** `reply`, or a short refusal when its frame would be too long for the server: the asking device hears it at once. */
export function fitting(ref: unknown, reply: unknown, tooLong: (bytes: number) => void): unknown {
  const bytes = JSON.stringify({ t: 'pairReply', ref, c: '' }).length + Math.ceil((Buffer.byteLength(JSON.stringify(reply)) + 16) * 4 / 3);
  if (bytes <= MAX_CONTROL_BYTES) return reply;
  tooLong(bytes);
  return TOO_LONG;
}

/** True when `pub` (base64url Ed25519) is the key with fingerprint `fp`. */
export function keyOf(pub: unknown, fp: string): boolean {
  if (typeof pub !== 'string' || pub.length > 64) return false;
  const raw = fromB64url(pub);
  return raw.length === 32 && fingerprintOf(raw) === fp;
}
