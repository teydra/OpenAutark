// Start on a PC that is off (11.1.22, CEO 24.12.2026: can Autark turn a PC on while its owner is far away?): the wake-up packet
// (wol.ts) is heard only in the network that PC is in, and the PC a phone is connected to may stand in another one. So my
// other PCs that are on are asked to send it too, each into its own network.
// - startOn: the Start button (devices.wake). First as ever (mesh.ts wake: its helper, then a packet from here); when no
//   helper answered, all my other PCs that are on are asked, side by side.
// - askNearOnce: an agent's call that could not reach that PC (tools/call-ends.ts), at most once per PC in RESEND_MS. This
//   limit is held here, by the PC that asks: the request says nothing but which PC.
// - serveWake: this PC is asked. The request names the PC by its public key alone; the hardware and network addresses are
//   those this PC learned itself, and nothing else in the request is read.
// A packet that went out proves nothing, only that PC coming online does. `there`: whether it was last in the network of the
// PC that answers, as far as its last addresses tell. A PC that does not know the method, or is late, could not help.
// Owns: who is asked, for how long, and what Start says came of it. Never: asks or serves another person's PC, sends or takes an
// address, is used for a PC that may rest (rest-wake.ts), or writes into the log which PC it was.

import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { plain } from '../basics.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import { inNetworkOf, RESEND_MS, wakeOnLan } from '../wol.ts';
import { isOwnPc, ownPc } from './home.ts';

/** The mesh method a linked own PC answers. */
export const WAKE_NEAR_METHOD = 'system.wake';
/** How long my other PCs may take to answer: sending takes them no time, and a person waits for it. */
export const ANSWER_MS = 5_000;

type NearServices = Pick<RuntimeServices, 'db' | 'devices' | 'clock' | 'log'>;
/** What one PC could do: whether the packet left it, and whether that PC was last in its network (absent: it cannot tell). */
interface Near { sent: boolean; there?: boolean }
/** What devices.wake says. `by`: the PCs that sent the packet; `there` false: none of my PCs that are on is in its network. */
export interface Started { packet?: true; helper?: true; by?: string[]; there?: false }

/** Per runtime (its services object): when my other PCs were last asked for a PC. */
const asked = new WeakMap<object, Map<string, number>>();
function lastAsks(s: NearServices): Map<string, number> {
  let asks = asked.get(s);
  if (!asks) asked.set(s, asks = new Map());
  return asks;
}

const thereOf = (target: DeviceRecord): { there?: boolean } => {
  try { const there = inNetworkOf(target); return there === undefined ? {} : { there }; } catch { return {}; } // a system that does not show its interfaces
};

/** 'system.wake' from a linked PC: only my own PCs ask, and only for another PC of mine (the mesh registers it for them only). */
export async function serveWake(s: NearServices, params: unknown, from: string): Promise<Near> {
  if (!isOwnPc(s.db, from)) throw new WorkforceError('forbidden', 'Only your own PCs ask this PC to wake another one.');
  const key = plain(params) && typeof params.key === 'string' ? params.key : '';
  if (!key) throw new WorkforceError('bad_request', 'The request does not say which PC to wake.');
  const target = new DevicesRepo(s.db).list({ kinds: ['pc'] }).find((one) => one.publicKey === key && ownPc(s.db, one));
  if (!target) return { sent: false };
  const sent = await wakeOnLan(s, target, { now: s.clock.now(), force: true }).catch(() => false);
  s.log.info('another own PC asked for a wake-up packet', { sent });
  return { sent, ...thereOf(target) };
}

/** What one of my PCs answers within the limit; whatever goes wrong there reads as "could not help". The limit is this PC's own: a link that moves something large would wait longer. */
async function answerOf(s: NearServices, id: string, key: string, limitMs: number): Promise<Near> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined); stop.abort(); }, limitMs); });
  try {
    const said = await Promise.race([s.devices.call(id, WAKE_NEAR_METHOD, { key }, stop.signal, limitMs), late]);
    return plain(said) ? { sent: said.sent === true, ...(typeof said.there === 'boolean' ? { there: said.there } : {}) } : { sent: false };
  } catch { return { sent: false }; } finally { clearTimeout(timer); }
}

/** Asks every other PC of mine that is on – also one below the version floor, over its update-only link (floor.ts). */
async function askNear(s: NearServices, target: DeviceRecord, limitMs = ANSWER_MS): Promise<Array<Near & { name: string }>> {
  lastAsks(s).set(target.id, s.clock.now());
  const reached = new Set(s.devices.list().filter((one) => one.outdated || s.devices.online(one.id)).map(({ id }) => id));
  const near = new DevicesRepo(s.db).list({ kinds: ['pc'] }).filter((one) => one.id !== target.id && reached.has(one.id) && ownPc(s.db, one));
  return Promise.all(near.map(async (one) => ({ name: one.name, ...await answerOf(s, one.id, target.publicKey!, limitMs) })));
}

/** An agent's call could not reach `id`: my other PCs send the packet too, at most once per RESEND_MS. Never throws. */
export async function askNearOnce(s: NearServices, id: string): Promise<void> {
  try {
    const target = new DevicesRepo(s.db).get(id), last = lastAsks(s).get(id);
    if (!target || !ownPc(s.db, target) || s.devices.online(id) || (last !== undefined && s.clock.now() - last < RESEND_MS)) return;
    await askNear(s, target);
  } catch { /* this company is closing: nothing is asked */ }
}

const detail = (error: unknown, name: string): unknown => (error instanceof WorkforceError ? error.details?.[name] : undefined);
/** A reason of its own that a person can act on (wake.ts findHelper: an Autark too old, no meeting server) – not "nobody answered" and not the meeting server's own trouble. */
const ownReason = (error: unknown): boolean => detail(error, 'deviceId') !== undefined && detail(error, 'silent') !== true;

/** Start on `id`; `wakeHere` is this PC's own part (mesh.ts wake). Rejects when nothing could be sent, with the one sentence that says so. */
export async function startOn(s: NearServices, id: string, wakeHere: () => Promise<{ packet?: boolean; helper?: boolean } | void>, limitMs?: number): Promise<Started> {
  let here: { packet?: boolean; helper?: boolean } = {}, failed: unknown;
  try { here = await wakeHere() ?? {}; } catch (error) { failed = error; }
  const repo = new DevicesRepo(s.db), target = repo.get(id);
  if (here.helper || (!failed && !here.packet) || detail(failed, 'answered') === true || !target || !ownPc(s.db, target)) {
    if (failed) throw failed;
    return { ...(here.packet ? { packet: true } : {}), ...(here.helper ? { helper: true } : {}) };
  }
  const tried = [{ name: repo.self()?.name ?? 'This PC', sent: here.packet === true, ...thereOf(target) }, ...await askNear(s, target, limitMs)];
  const senders = tried.filter((one) => one.sent);
  s.log.info('Start asked for a wake-up packet', { asked: tried.length, sent: senders.length });
  if (!senders.length) {
    if (ownReason(failed)) throw failed;
    throw new WorkforceError('unavailable', `${target.name} does not answer, and none of your PCs that are on could send it a wake-up signal. Start it there by hand.`, { details: { deviceId: id, tried: true } });
  }
  const near = senders.filter((one) => one.there !== false);
  return { packet: true, by: (near.length ? near : senders).map(({ name }) => name), ...(tried.every((one) => one.there === false) ? { there: false } : {}) };
}
