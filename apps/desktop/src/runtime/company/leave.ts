// "Leave the company on all my devices" (21.12.2026, owner: "nur auf diesem Gerät oder auf allen Geräten"): the signed
// leave (shared/company/proofs.ts Leave) this device keeps, and the two rules that decide what it does here.
// - Trusted: the leave is well-formed, signed by a device of my list – one of the leaving person's own devices (still in the
//   list, or removed no earlier than the leave: its own goodbye removes it), or a CEO user's live device leaving a member
//   out – and it reached me from a live device of my list ('company.state' at every link-up, or 'company.leave'). A leave a
//   CEO's device made for another CEO is never taken: nobody leaves the owner out.
// - Names a device: its key is one of the keys the leave lists, or it is that person's device and was added before the leave
//   (a person let in again later gets new devices the old leave does not touch).
// Every device keeps the leaves it trusts and passes them on at every link-up, so a device that was off hears it later.
// Owns: the leaves in kv ('company'/'leaves', the newest MAX_LEAVES), signing one here, and these rules. Never: deletes,
// revokes or tells a phone anything (leaving.ts does, from what these rules say).

import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { LEAVE_KEYS_MAX, leaveOk, leaveText, type Leave } from '../../shared/company/index.ts';
import { isCeo, isCeoDevice, liveDevice } from './rules.ts';

/** A leave offered to a linked PC that answers whether it now keeps it (an older PC does not know the method: no answer). */
export const LEAVE_METHOD = 'company.leave';
const NS = 'company';
const MAX_LEAVES = 64;
/** How much earlier than the leave its signer's removal may be dated (another device's clock wrote that). */
const SKEW_MS = 5 * 60_000;

const same = (a: Leave, b: Leave): boolean => a.user === b.user && a.at === b.at && a.by === b.by;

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

  /** The leaves this device keeps and passes on, newest first. */
  list(): Leave[] { return new KvRepo(this.deps.db).get<Leave[]>(NS, 'leaves') ?? []; }

  /** Keeps a leave (made here or taken in); false when it was known. */
  keep(leave: Leave): boolean {
    const before = this.list();
    if (before.some((entry) => same(entry, leave))) return false;
    new KvRepo(this.deps.db).set(NS, 'leaves', [leave, ...before].slice(0, MAX_LEAVES), Date.now());
    return true;
  }

  /** A leave of user `n` (every listed device of theirs, the ones on this PC first), signed here; not kept yet. */
  make(numbers: Numbers, n: number): Leave {
    const user = numbers.user(n);
    if (!user) throw new Error('There is no such person in the devices list.');
    const theirs = numbers.devices().filter((device) => device.user === n && device.key);
    const keys = [...new Set([this.deps.selfKey, ...theirs.map((device) => device.key)])].filter((key) => theirs.some((device) => device.key === key)).slice(0, LEAVE_KEYS_MAX);
    const body = { user: user.ref, keys, at: this.deps.now(), by: this.deps.selfKey };
    return { ...body, sig: this.deps.sign(leaveText(body)) };
  }

  /** A leave from the live device with key `from`: kept when trusted (`fresh`: it is new here); undefined when not taken. */
  async take(numbers: Numbers, value: unknown, from: string): Promise<{ leave: Leave; fresh: boolean } | undefined> {
    if (!liveDevice(numbers, from)) return undefined; // only a device of my list is heard
    const leave = await leaveOk(value);
    if (!leave || !trusted(numbers, leave)) return undefined;
    return { leave, fresh: this.keep(leave) };
  }

  /** A kept leave that names this device, if one does. */
  mine(numbers: Numbers): Leave | undefined { return this.list().find((leave) => names(numbers, leave, this.deps.selfKey) && trusted(numbers, leave)); }

  /** Whether a kept leave names the device with this key (a phone that links here hears it, devices/rendezvous/phone.ts). */
  namesKey(numbers: Numbers | undefined, key: string | undefined): boolean {
    return numbers !== undefined && this.list().some((leave) => names(numbers, leave, key) && trusted(numbers, leave));
  }
}
