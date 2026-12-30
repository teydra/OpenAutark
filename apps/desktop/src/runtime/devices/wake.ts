// Sicher-Runde 19.11.2026 (owner: "Geräte wecken (Gerät, dessen App zu ist …) ist wichtig"): waking a PC whose app is
// closed, without the broker (its exe cannot be rebuilt: unsigned, Smart App Control). The pieces on this side:
// - wakeKey: this PC's wake helper key, made once and kept in kv (ns 'device', not synced); its public half goes out in
//   this PC's caps (`wakeKey`, mesh.ts start), so my other PCs can reach the helper.
// - wakeFileFor / writeWakeFile: on the person's quit (devices.bye, handlers/devices.ts) <data>/wake.json is written for
//   the helper (sleeper.ts), and kept current while the app runs (wake-keeper.ts). 12.1.21 (24.12.2026): also without a meeting
//   server or a linked device – the helper then connects to nothing and only starts what is open or due.
//   W (19.11.2026, owner: "vom Handy … auch erwachen lassen. Auch wenn die App komplett zu ist"): my own paired phones are
//   pinned too, so a phone wakes this PC itself over a direct channel when none of my PCs is online.
// - sendWake: the Start button (devices.wake → mesh.ts wake): the meeting server finds the helper by its key's Remote ID,
//   and a direct channel carries the sealed, signed wake (wake-sign.ts). Over the public relays: relay-wake.ts, at the same time.
// - helperWaits (23.12.2026, devices.waiting): the same find without the wake. A helper that waits proves that the PC is on
//   and only its Autark is closed – what the views may then say (ui/settings/device-start.ts). It starts nothing.
// - startResting (24.12.2026, 12.1.3): the start this PC asks for by itself (rest-wake.ts). Its wake is marked, so the helper there
//   decides by its own run-state.json: a resting company starts, one a person closed stays closed and says so.
// Owns: the helper key, its file and the sending side of a wake. Never: logs or returns a private key, wakes another
// person's PC (only my own linked PCs, CEO links), or starts anything on this PC.

import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { remoteIdOf } from '../remote/id.ts';
import { b64url, exportPrivate, generateEd25519, rawPublic } from './keys.ts';
import type { DeviceCaps } from '../../shared/model/devices.ts';
import { WAKE_CLOSED } from '../../shared/model/wake.ts';
import type { DeviceRecord } from './repo.ts';
import { MAX_PINS, WAKE_FILE, signWake, wakeFpOf, type WakeFile } from './wake-sign.ts';

const NS = 'device';
const KEY = 'wake';
/** How long a wake waits for the direct connection and the helper's answer. */
export const WAKE_REPLY_MS = 20_000;
/** How long the question "is only its Autark closed?" waits for the meeting server: a view shows the answer, so it is short. */
export const WAITING_MS = 4_000;

/** Device capabilities for an output that must not identify the wake helper. */
export function wakeSafeCaps(caps: DeviceCaps): Omit<DeviceCaps, 'wakeKey'> & { wakeable?: true } {
  const { wakeKey, ...rest } = caps;
  return { ...rest, ...(wakeKey ? { wakeable: true as const } : {}) };
}

/** What this PC tells a linked PC about itself: what wakes it only to `mine`, a PC of its own person. */
export function capsTold(caps: DeviceCaps, mine: DeviceRecord | undefined): DeviceCaps {
  const { wakeKey: _key, macs: _macs, ...rest } = caps;
  return mine ? caps : rest;
}

/** Read just the private half for output redaction, without creating or changing any key. */
export function readWakePrivateKey(db: Db): string | undefined {
  const value = new KvRepo(db).get<{ pkcs8?: unknown }>(NS, KEY)?.pkcs8;
  return typeof value === 'string' ? value : undefined;
}

/** This PC's wake helper key (made on first use). The private half goes only into wake.json for the helper. */
export function wakeKey(db: Db, now = Date.now()): { pub: string; pkcs8: string } {
  const kv = new KvRepo(db);
  const stored = kv.get<{ pub?: unknown; pkcs8?: unknown }>(NS, KEY);
  if (stored && typeof stored.pub === 'string' && typeof stored.pkcs8 === 'string') return { pub: stored.pub, pkcs8: stored.pkcs8 };
  const pair = generateEd25519();
  const key = { pub: b64url(rawPublic(pair.publicKey)), pkcs8: exportPrivate(pair.privateKey) };
  kv.set(NS, KEY, key, now);
  return key;
}

/** My own linked PC (no employee's PC, none whose company I joined as an employee), with its device key. Another CEO's is left out before (mesh.ts, wake-keeper.ts: sync/home.ts ownRow). */
export const ownPc = (record: DeviceRecord): boolean =>
  record.kind === 'pc' && !record.self && !record.revokedAt && record.status !== 'revoked' && record.status !== 'pairing'
  && !record.personId && record.joinedAs !== 'employee' && Boolean(record.publicKey);

/** My own paired phone (no employee's phone) with the device key it registers with at the meeting server. */
const ownPhone = (record: DeviceRecord): boolean =>
  record.kind === 'phone' && !record.self && !record.revokedAt && record.status !== 'revoked' && !record.personId && Boolean(record.publicKey);

/** The helper's file: the meeting server when one is set, and my own linked PCs and phones as its pins (none: nobody could wake this one). */
export function wakeFileFor(input: { relay: string | undefined; find?: boolean; stun?: string[]; key: WakeFile['key']; devices: readonly DeviceRecord[] }): WakeFile {
  const pinned = [...input.devices.filter(ownPc), ...input.devices.filter(ownPhone)];
  const pins = pinned.map((record) => ({ fp: record.fingerprint, pub: record.publicKey! })).slice(0, MAX_PINS);
  return { v: 1, ...(input.relay ? { relay: input.relay } : {}), ...(input.find ? { find: true as const } : {}), ...(input.stun ? { stun: input.stun } : {}), key: input.key, pins };
}

/** Writes (owner-only file mode where the system has one) or removes <dir>/wake.json; true when written. Never throws. */
export function writeWakeFile(dir: string, file: WakeFile | undefined): boolean {
  return applyWakeFile(dir, file) && Boolean(file);
}

/** For the keeper, removing the file (or finding it already gone) is a success too. */
export function applyWakeFile(dir: string, file: WakeFile | undefined): boolean {
  const target = path.join(dir, WAKE_FILE);
  try {
    if (!file) { rmSync(target, { force: true }); return true; }
    const temp = `${target}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(file)}\n`, { encoding: 'utf8', mode: 0o600 });
    try { chmodSync(temp, 0o600); } catch { /* Windows: the profile folder's own rights */ }
    renameSync(temp, target);
    return true;
  } catch {
    return false;
  }
}

/** What sendWake needs of the meeting server connection (rendezvous/relay-client.ts RelayClient has both). */
export interface Waker {
  state?(): { status: string }; // a file visit waits for the connection on a cold start
  find(remoteId: string, signal?: AbortSignal, by?: { fp: string }): Promise<Array<{ fp: string; pub: string; box: string }>>;
  request(fp: string, box: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown>;
}

/** `more`: `silent` – no helper waits there; `answered` – its helper did, so that PC is on (wol.ts wakeOwn, sync/wake-near.ts). */
const unavailable = (message: string, deviceId: string, more: { silent?: true; answered?: true } = {}) => new WorkforceError('unavailable', message, { details: { deviceId, ...more } });

export const silent = (record: DeviceRecord) => unavailable(`${record.name} does not answer: it is off, asleep or offline, or Autark was not closed normally there.`, record.id, { silent: true });
export const notAccepted = (record: DeviceRecord) => unavailable(`${record.name} did not accept the start.`, record.id, { answered: true });
export const wakeClosed = (record: DeviceRecord) => new WorkforceError('unavailable', `Autark was closed on ${record.name}.`, { details: { deviceId: record.id, closed: true, answered: true } });

/** An own PC and the key of its helper. */
export function wakeKeyOf(record: DeviceRecord | undefined): { record: DeviceRecord; pub: string } {
  if (!record || !ownPc(record)) throw new WorkforceError('not_found', 'That PC is not one of your linked PCs.');
  const pub = record.caps.wakeKey;
  if (!pub) throw unavailable(`${record.name} runs an Autark that cannot be started from here yet – start it there once.`, record.id);
  return { record, pub };
}

/** The helper of a linked own PC at the meeting server, found under its key; `entry` is undefined when none waits there. */
async function findHelper(waker: Waker | undefined, device: DeviceRecord | undefined, signal?: AbortSignal) {
  const { record, pub } = wakeKeyOf(device);
  if (!waker) throw unavailable('Finding the wake helper needs a meeting server, and this PC is not connected to one.', record.id);
  const fp = wakeFpOf(pub);
  return { record, fp, entry: (await waker.find(remoteIdOf(fp), signal, { fp })).find((found) => found.fp === fp && found.pub === pub) };
}

/** Is that PC on, with only its Autark closed? True while its helper waits; it starts nothing. Rejects when nobody can tell. */
export async function helperWaits(waker: Waker | undefined, device: DeviceRecord | undefined, timeoutMs = WAITING_MS): Promise<boolean> {
  return Boolean((await findHelper(waker, device, AbortSignal.timeout(timeoutMs))).entry);
}

/**
 * What came of a start this PC asked for by itself: 'taken' – the helper there starts the app; 'left' – nothing to start: a person closed
 * it there, it is here already or it is no own PC; 'unreached' – no helper answered (that PC is off, asleep or offline, or on its way).
 */
export type Asked = 'taken' | 'left' | 'unreached';

/** The start of an own PC whose company may rest, when this PC has something for it (rest-wake.ts); `markedWake` sends the wake (sendWake, `auto`). */
export async function startResting(record: DeviceRecord | undefined, online: boolean, markedWake: () => Promise<void>): Promise<Asked> {
  if (!record || !ownPc(record) || online) return 'left';
  try { await markedWake(); return 'taken'; } catch (error) { return error instanceof WorkforceError && error.details?.closed === true ? 'left' : 'unreached'; }
}

/** One wake to a linked own PC's helper: found at the meeting server under its key, then the signed wake, sealed; `auto`: this PC asks by itself. */
export async function sendWake(waker: Waker | undefined, device: DeviceRecord | undefined, sign: (data: Uint8Array) => Uint8Array, now: number, auto = false, nonce = b64url(randomBytes(18))): Promise<void> {
  const { record, fp, entry } = await findHelper(waker, device);
  if (!entry) throw silent(record);
  const reply = await waker!.request(fp, entry.box, signWake(sign, fp, entry.box, now, nonce, auto), { timeoutMs: WAKE_REPLY_MS }) as { ok?: unknown; error?: { code?: unknown } } | undefined;
  if (reply?.ok === true) return;
  throw reply?.error?.code === WAKE_CLOSED ? wakeClosed(record) : notAccepted(record);
}
