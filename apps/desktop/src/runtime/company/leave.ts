// "Leave the company on all my devices" (21.12.2026, owner: "nur auf diesem Gerät oder auf allen Geräten"): the signed
// leave (shared/company/proofs.ts Leave) this device keeps, and the two rules that decide what it does here.
// - Trusted: the leave is well-formed and signed by a device of my list – one of the leaving person's own devices (still in
//   the list, or removed no earlier than the leave: its own goodbye removes it), or a CEO user's live device leaving a member
//   out. A leave a CEO's device made for another CEO is never taken: nobody leaves the owner out. It reached me from a live
//   device of my list ('company.state' at every link-up, or 'company.leave'), or was carried here (22.12.2026,
//   devices/rendezvous/courier.ts): then nothing but the leave itself speaks for it, and the signature is enough.
// - Names a device: its key is one of the keys the leave lists, or it is that person's device and was added before the leave
//   (a person let in again later gets new devices the old leave does not touch). A PC the leave does not list is sure of the
//   second only after a CEO's PC told it whose it is now (leaving.ts): it may have been given to someone while it was off.
// Every device keeps the leaves it trusts and passes them on at every link-up, so a device that was off hears it later.
// 22.12.2026: a leave that went here is done here. Put back from the recycle bin, the company neither goes again nor sends
// that leave to anyone: whoever restores it wants it back. One that went here while its data stays (leaving.ts 'kept', and
// the only company of a PC before 22.12.2026) is no longer acted on either: the person was told that it stays.
// Owns: the leaves in kv ('company'/'leaves', the newest MAX_LEAVES; the done ones in 'left-done', the one whose data stays
// in 'left-told', who has each in 'left-heard'), signing one here, and these rules. Never: deletes, revokes or tells a phone anything (leaving.ts does, from what these rules say).

import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { LEAVE_KEYS_MAX, leaveOk, leaveText, type Leave } from '../../shared/company/index.ts';
import { HeardList } from './heard.ts';
import { isCeo, isCeoDevice, liveDevice } from './rules.ts';

/** A leave offered to a linked PC that answers whether it now keeps it (an older PC does not know the method: no answer). */
export const LEAVE_METHOD = 'company.leave';
const NS = 'company';
const MAX_LEAVES = 64;
const KEY = /^[A-Za-z0-9_-]{43}$/;
/** How far another device's clock may be off: its removal may be dated this much earlier than its leave. */
export const SKEW_MS = 5 * 60_000;

/** One leave, by who left, when and who signed it. */
export const leaveId = (leave: Leave): string => `${leave.user}|${leave.at}|${leave.by}`;

/** A wish a phone kept while no PC answered: when its person asked, and the phone's own key. */
export interface Wish { at: number; key: string }

/** Whether `leave` comes from a device that may make it (see the header); `numbers` is this device's list. */
export function trusted(numbers: Numbers, leave: Leave): boolean {
  const signer = numbers.deviceByKey(leave.by);
  if (!signer) return false;
  const own = numbers.user(signer.user)?.ref === leave.user;
  if (own) return signer.removedAt === undefined || signer.removedAt >= leave.at - SKEW_MS;
  const subject = numbers.userOf(leave.user);
  return isCeoDevice(numbers, leave.by) && subject !== undefined && !isCeo(subject);
}

/** Whether `leave` names the device with this key (see the header). A device my list knows is named only as the leaving
 *  person's own – a leave that lists another person's key (signed by a device gone wrong) never reaches it. */
export function names(numbers: Numbers, leave: Leave, key: string | undefined): boolean {
  if (!key) return false;
  const device = numbers.deviceByKey(key);
  if (!device) return leave.keys.includes(key);
  if (numbers.user(device.user)?.ref !== leave.user) return false;
  return leave.keys.includes(key) || device.addedAt <= leave.at;
}

export interface LeavesDeps {
  db: Db;
  /** This device's own key (base64url). */
  selfKey: string;
  /** This device's signature over a text (base64url). */
  sign(text: string): string;
  now(): number;
}

export class Leaves {
  private readonly deps: LeavesDeps;
  constructor(deps: LeavesDeps) { this.deps = deps; }

  /** The leaves this device keeps, newest first. */
  list(): Leave[] { return new KvRepo(this.deps.db).get<Leave[]>(NS, 'leaves') ?? []; }

  /** Those it passes on: all but the ones the company was put back after. */
  open(): Leave[] {
    const done = new Set(this.doneIds());
    return this.list().filter((leave) => !done.has(leaveId(leave)));
  }

  /** Those that went here although the company runs: it was put back from the recycle bin. */
  gone(): Leave[] {
    const done = new Set(this.doneIds());
    return this.list().filter((leave) => done.has(leaveId(leave)));
  }

  /** Keeps a leave (made here or taken in); false when it was known. */
  keep(leave: Leave): boolean {
    const before = this.list();
    if (before.some((entry) => leaveId(entry) === leaveId(leave))) return false;
    new KvRepo(this.deps.db).set(NS, 'leaves', [leave, ...before].slice(0, MAX_LEAVES), Date.now());
    return true;
  }

  /** The devices known to have this leave (their keys), as far as this device heard: they are not told again. */
  told(leave: Leave): string[] { return new KvRepo(this.deps.db).get<Record<string, string[]>>(NS, 'left-heard')?.[leaveId(leave)] ?? []; }

  /** These devices have it too (`keys` may come from another device: anything else than keys is not read). */
  addTold(leave: Leave, keys: unknown): void {
    const before = this.told(leave);
    const next = [...new Set([...before, ...(Array.isArray(keys) ? keys : []).filter((key): key is string => typeof key === 'string' && KEY.test(key))])].slice(0, LEAVE_KEYS_MAX);
    if (next.length === before.length) return;
    const kept = new Set(this.list().map(leaveId));
    const all = Object.entries(new KvRepo(this.deps.db).get<Record<string, string[]>>(NS, 'left-heard') ?? {}).filter(([id]) => kept.has(id));
    new KvRepo(this.deps.db).set(NS, 'left-heard', { ...Object.fromEntries(all), [leaveId(leave)]: next }, Date.now());
  }

  private doneIds(): string[] { return new KvRepo(this.deps.db).get<string[]>(NS, 'left-done') ?? []; }

  /** This leave went here (`on`), or could not after all. */
  markDone(leave: Leave, on: boolean): void {
    const rest = this.doneIds().filter((id) => id !== leaveId(leave));
    new KvRepo(this.deps.db).set(NS, 'left-done', (on ? [leaveId(leave), ...rest] : rest).slice(0, MAX_LEAVES), Date.now());
  }

  /** This leave went here, but the company's data stays and its person was told so: not acted on again, still passed on. */
  markStayed(leave: Leave): void {
    this.markDone(leave, false);
    new KvRepo(this.deps.db).set(NS, 'left-told', `${leave.user}|${leave.at}`, Date.now());
  }

  private stayed(leave: Leave): boolean { return new KvRepo(this.deps.db).get<string>(NS, 'left-told') === `${leave.user}|${leave.at}`; }

  /**
   * A leave of user `n` (every listed device of theirs, the one it is made on first), signed here; not kept yet. For a wish
   * a phone kept it is dated then, and names that phone and the devices of that time: one added since was added on purpose.
   */
  make(numbers: Numbers, n: number, wish?: Wish): Leave {
    const user = numbers.user(n);
    if (!user) throw new Error('There is no such person in the devices list.');
    const theirs = numbers.devices().filter((device) => device.user === n && device.key && (!wish || device.addedAt <= wish.at || device.key === wish.key));
    const own = theirs.filter((device) => device.key === this.deps.selfKey);
    const keys = [...new Set([...own, ...theirs].map((device) => device.key))].slice(0, LEAVE_KEYS_MAX);
    const body = { user: user.ref, keys, at: wish?.at ?? this.deps.now(), by: this.deps.selfKey };
    return { ...body, sig: this.deps.sign(leaveText(body)) };
  }

  /** A leave from the live device with key `from`: kept when trusted (`fresh`: it is new here); undefined when not taken. */
  async take(numbers: Numbers, value: unknown, from: string): Promise<{ leave: Leave; fresh: boolean } | undefined> {
    return liveDevice(numbers, from) ? this.carried(numbers, value) : undefined; // only a device of my list is heard
  }

  /**
   * A leave that was carried here, whoever carried it: kept when trusted (see the header); undefined when not taken. One of a
   * device that somebody took out is not taken any more, whatever time it has; one kept before that stays. A device that only
   * said goodbye itself is still believed.
   */
  async carried(numbers: Numbers, value: unknown): Promise<{ leave: Leave; fresh: boolean } | undefined> {
    const leave = await leaveOk(value);
    if (!leave || !trusted(numbers, leave)) return undefined;
    if (new HeardList(this.deps.db, numbers).out(leave.by) && !this.list().some((entry) => leaveId(entry) === leaveId(leave))) return undefined;
    return { leave, fresh: this.keep(leave) };
  }

  /** The open leaves that name this device and are still to be acted on, newest first. */
  mine(numbers: Numbers): Leave[] {
    return this.open().filter((leave) => !this.stayed(leave) && names(numbers, leave, this.deps.selfKey) && trusted(numbers, leave));
  }

  /** The open leave that names the device with this key, if one does (a phone that links here hears it, devices/rendezvous/phone.ts). */
  naming(numbers: Numbers | undefined, key: string | undefined): Leave | undefined {
    return numbers && this.open().find((leave) => names(numbers, leave, key) && trusted(numbers, leave));
  }
}
