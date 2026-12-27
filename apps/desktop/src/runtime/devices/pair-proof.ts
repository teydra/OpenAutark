// The identities a pairing request carries (remote/requests.ts, remote/join.ts): the PeerInfo a linked PC is stored with
// (devices/mesh.ts add), and – identity-sync P5 (30.11.2026) – the joining device's info (JoinerInfo: a PC, phone or web
// device, strictly parsed), the `{ ok: false }` reply shape, which addresses count (http(s) base URLs), and the order of a
// linked PC's addresses (the one that answered first). The MACs and the SAS are the link core's (shared/link/sas.ts).
// Owns: these pure helpers. Never: network, storage or secrets kept beyond a call.

import type { Device } from '../../shared/model/devices.ts';
import type { JoinDevice } from '../../shared/model/remote.ts';
import { fromB64url } from './keys.ts';

/** An http(s) base URL without credentials (≤ 200 characters) – what a linked PC is dialed on. */
export function validAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password && value.length <= 200;
  } catch {
    return false;
  }
}

export interface PeerInfo {
  id: string;
  name: string;
  role: Device['role'];
  pub: string; // base64url raw Ed25519
  addresses: string[];
}

/** A device in a pairing request – the one that joins, and the one that answers (always a PC today). */
export interface JoinerInfo { id: string; name: string; kind: JoinDevice; pub: string; addresses: string[] }

export type Reply = { ok: true; [key: string]: unknown } | { ok: false; error: { code: string; message: string } };

/** A device's id as it comes over a wire. */
export const DEVICE_ID = /^dev_[0-9a-z]{10,40}$/;
const addressList = (value: unknown): string[] =>
  (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && validAddress(item)).slice(0, 8) : []);

/** The longest device name another device takes. */
export const DEVICE_NAME_MAX = 60;
/** A name as it is stored and sent: at most DEVICE_NAME_MAX, no space at either end – the other side refuses a longer one, and
 *  trims before both hash the same info – and no half of a two-part character where it was cut. */
export const deviceName = (name: string): string => name.trim().slice(0, DEVICE_NAME_MAX).replace(/[\uD800-\uDBFF]$/, '').trim();

/** A device info from the wire, strictly: a `dev_` id, a name (≤ 60), a kind, a 32-byte key, http(s) addresses. */
export function parseJoiner(value: unknown): JoinerInfo | undefined {
  const info = value as Partial<JoinerInfo>;
  if (!info || typeof info !== 'object' || typeof info.id !== 'string' || !DEVICE_ID.test(info.id)) return undefined;
  if (typeof info.name !== 'string' || !info.name.trim() || info.name.length > DEVICE_NAME_MAX) return undefined;
  if (info.kind !== 'pc' && info.kind !== 'phone' && info.kind !== 'web') return undefined;
  if (typeof info.pub !== 'string' || info.pub.length > 64 || fromB64url(info.pub).length !== 32) return undefined;
  return { id: info.id, name: info.name.trim(), kind: info.kind, pub: info.pub, addresses: info.kind === 'pc' ? addressList(info.addresses) : [] };
}

/** The PeerInfo a joined PC is stored with in the mesh. */
export const peerInfoOf = (info: JoinerInfo): PeerInfo => ({ id: info.id, name: info.name, role: 'home', pub: info.pub, addresses: info.addresses });

/** The address that answered first, then the other PC's own list (no duplicates, at most 8). */
export function workingFirst(address: string, reported: readonly string[]): string[] {
  return [address, ...reported.filter((item) => item !== address)].slice(0, 8);
}

export function fail(code: string, message: string): Reply {
  return { ok: false, error: { code, message } };
}
