// What two linked devices of a company tell each other at every link-up and on a change (identity-sync P5, 30.11.2026):
// 'company.state' carries the company key (the private half inside the channel – every device holds it), the receiver's
// own list row signed by the sender (so the receiver can show it to a device that has not heard of it yet), and the signed
// removals the sender keeps. This is also the one-time switch of an installation from before: the CEO device that made
// the key hands it to every device it links with, and each device signs its own certificate with it (index.ts).
// Taking in: a key of a higher generation (a new Company ID) only from a CEO user's device, else the winning key
// (keys.ts wins); rows about this device signed by the sender, at most MAX_ROWS signers kept; removals signed by any
// device of my list (rules.ts mayRemove) – the removed device's links end here and its fingerprint goes to the meeting server.
// identity-sync P6 (merged 01.12.2026): the devices list travels as units of the version-vector sync (lists first); this
// message stays for the key, the rows (per receiver, needed at the handshake before any sync) and the signed removals (any
// device passes one on, each receiver checks its signer – a unit's access checks the sender). Who signed one may be out
// itself by the time it is passed on, or be no CEO's, which an older app does not believe: the sender vouches (index.ts confirmed).
// `vouched` (23.12.2026): where a member's device leaves a CEO's removal as it is, for those older apps, its own signature for
// the same key and time goes beside it: the receiver may not know that CEO's device yet, and would keep the removed one in.
// 23.12.2026: the removal of this very device is heard too (takeOwn) – not beside a row about it, which the sender signs
// only for a device it lists: a device that was added again under its key gets its old removal with every message.
// Owns: the message, its rows and removals in kv ('company'/'rows', 'company'/'removals'), and whether an entry from
// elsewhere is of a device taken out (takenOut: the lists exchange, the sync and the row in a hello ask it). Never: takes a
// key, row or removal from a device outside my list.

import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { heldPairing } from '../numbers/pairing.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { removalOk, rowOk, type Removal, type SignedRow } from '../../shared/company/index.ts';
import type { CompanyKeys } from './keys.ts';
import { bringsBack, isBack, isCeoDevice, liveDevice, mayRemove } from './rules.ts';

export const STATE_METHOD = 'company.state';
const NS = 'company';
export const MAX_ROWS = 4;
const MAX_REMOVALS = 256;

export interface StateMessage { key?: unknown; rows?: unknown[]; removed?: unknown[]; vouched?: unknown[] }

/** A kept removal the way others hear it from here (index.ts passedOn). */
export interface PassedOn { removed: Removal; vouched?: Removal }

export interface StateDeps {
  db: Db;
  log: Logger;
  keys: CompanyKeys;
  numbers(): Numbers | undefined;
  /** This device's own key (base64url). */
  selfKey: string;
  /** A removal taken: the removed device's links end here (devices/connect.ts wires mesh.revoke / the phone's tokens). */
  removeHere(key: string, at: number): void;
  /** This very device was removed (removed.ts here). */
  removedHere?(removal: Removal): void;
  /** What the link to the device with this key carries today (index.ts linkKindOf). */
  linkKind(key: string): 'ceo' | 'employee' | 'employer' | 'colleague' | undefined;
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

const removalsOf = (db: Db): Removal[] => new KvRepo(db).get<Removal[]>(NS, 'removals') ?? [];

/**
 * Whether an entry in use, brought from elsewhere, is of a key that was taken out (signed) and does not bring it back
 * (rules.ts bringsBack). A pairing held here already speaks for itself: one that ended stays ended.
 */
export function takenOut(db: Db, numbers: Numbers, entry: DeviceEntry): boolean {
  if (!entry.key || entry.removedAt !== undefined) return false;
  const removal = removalsOf(db).find((one) => one.key === entry.key);
  return removal !== undefined && !bringsBack(entry, removal.at) && !heldPairing(numbers, entry) && !isBack(numbers, entry.key, removal.at);
}

export class CompanyState {
  private readonly deps: StateDeps;
  constructor(deps: StateDeps) { this.deps = deps; }

  /**
   * Rows about this device, signed by other devices (shown in the hello to a device that does not know this one). One that
   * names another user than my list does, or that user with another role, was signed before this device went to another
   * person (give.ts) or their role changed: not shown, a device that does not know them would take it as it stands.
   */
  rows(): SignedRow[] {
    const numbers = this.deps.numbers();
    const device = numbers?.deviceByKey(this.deps.selfKey);
    const role = device && numbers?.user(device.user)?.role;
    return this.kept().filter((row) => !device || (row.device.user === device.user && (!row.user || row.user.role === role)));
  }

  private kept(): SignedRow[] { return new KvRepo(this.deps.db).get<SignedRow[]>(NS, 'rows') ?? []; }

  /** The signed removals this device keeps (and passes on). */
  removals(): Removal[] { return removalsOf(this.deps.db); }

  /** Keeps a row about this device (from the pairing grant or a linked device); the newest per signer, at most MAX_ROWS. */
  keepRow(row: SignedRow): boolean {
    if (row.device.key !== this.deps.selfKey) return false;
    const before = this.kept();
    const next = [row, ...before.filter((entry) => entry.by !== row.by)].slice(0, MAX_ROWS);
    if (JSON.stringify(next) === JSON.stringify(before)) return false;
    new KvRepo(this.deps.db).set(NS, 'rows', next, Date.now());
    return true;
  }

  /**
   * Keeps a removal (made here or taken in): of a key the latest, and in all the latest MAX_REMOVALS, the same ones on every PC
   * whatever came first – two PCs that kept different ones would tell each other for good. 'full': too old to be among them.
   */
  keepRemoval(removal: Removal): 'kept' | 'known' | 'full' {
    const before = this.removals();
    if (before.some((entry) => entry.key === removal.key && entry.at >= removal.at)) return 'known';
    const next = [removal, ...before.filter((entry) => entry.key !== removal.key)]
      .sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1)).slice(0, MAX_REMOVALS);
    if (!next.includes(removal)) return 'full';
    new KvRepo(this.deps.db).set(NS, 'removals', next, Date.now());
    return 'kept';
  }

  /** The earliest time a removal of `key` can have to be among those kept here: an older one no other PC would hear of. */
  from(key: string): number {
    const others = this.removals().filter((entry) => entry.key !== key);
    return others.length < MAX_REMOVALS ? 0 : Math.min(...others.map((entry) => entry.at)) + 1;
  }

  /** The message for a linked device: the key, a row about it signed here (`row`), and my removals as `passedOn` says them. */
  message(row: SignedRow | undefined, passedOn: (removal: Removal) => PassedOn): StateMessage {
    const key = this.deps.keys.grant();
    const said = this.removals().map(passedOn);
    const vouched = said.flatMap((one) => one.vouched ?? []);
    return { ...(key ? { key } : {}), ...(row ? { rows: [row] } : {}), removed: said.map((one) => one.removed), ...(vouched.length ? { vouched } : {}) };
  }

  /** 'company.state' from the linked device with key `from`; returns what changed here. */
  async receive(params: unknown, from: string): Promise<{ key: boolean; rows: number; removed: number }> {
    const numbers = this.deps.numbers();
    const message = (params ?? {}) as StateMessage;
    const out = { key: false, rows: 0, removed: 0 };
    if (!numbers || !liveDevice(numbers, from)) return out; // only a device of my list is heard
    out.key = await this.takeKey(numbers, message.key, from);
    let listed = false; // the sender lists this device
    for (const value of (Array.isArray(message.rows) ? message.rows : []).slice(0, MAX_ROWS)) {
      const row = await rowOk(value);
      if (row?.by === from && row.device.key === this.deps.selfKey) listed = true;
      if (row && row.by === from && this.keepRow(row)) out.rows++;
    }
    const said = [message.removed, message.vouched].flatMap((list) => (Array.isArray(list) ? list.slice(0, MAX_REMOVALS) : []));
    for (const value of said) {
      if (await this.takeRemoval(numbers, value) || (!listed && await this.takeOwn(numbers, value))) out.removed++;
    }
    return out;
  }

  /** A removal from elsewhere: kept and applied when a device of my list signed it. True: kept, so it is news for my other links. */
  async takeRemoval(numbers: Numbers, value: unknown): Promise<boolean> {
    const removal = await removalOk(value);
    if (!removal || removal.key === this.deps.selfKey || mayRemove(numbers, removal.by)) return false;
    const kept = this.keepRemoval(removal);
    if (kept === 'known' || (kept === 'full' && !liveDevice(numbers, removal.key))) return false;
    if (isBack(numbers, removal.key, removal.at)) return kept === 'kept'; // that phone was paired again after it
    try { this.deps.removeHere(removal.key, removal.at); } catch (error) { this.deps.log.warn('a removal was not applied here', { error: errorText(error) }); }
    return kept === 'kept';
  }

  /** The removal of this very device: believed from a signer my list allows, unless this device was added again since. */
  async takeOwn(numbers: Numbers, value: unknown): Promise<boolean> {
    const removal = await removalOk(value);
    if (!removal || removal.key !== this.deps.selfKey || mayRemove(numbers, removal.by)) return false;
    if (removal.at <= (numbers.deviceByKey(this.deps.selfKey)?.addedAt ?? 0)) return false;
    this.deps.removedHere?.(removal);
    return true;
  }

  /**
   * The sender's key: on an employee's PC from before, its employer's key always (the company's); from a device that is no
   * CEO user's – an employee's PC, or (one company, 02.12.2026) a member's own PC that has not switched yet and still holds
   * its old company's key – only while I have none; a new Company ID (a higher generation than mine) only from a CEO user's
   * device; else the rule.
   */
  private async takeKey(numbers: Numbers, value: unknown, from: string): Promise<boolean> {
    const grant = value as { gen?: unknown } | undefined;
    if (!grant) return false;
    const gen = Number.isSafeInteger(grant.gen) ? grant.gen as number : 0;
    const kind = this.deps.linkKind(from);
    const has = this.deps.keys.has() || this.deps.keys.hasStoredRow();
    if (kind === 'colleague' || (has && kind !== 'employer' && !isCeoDevice(numbers, from))) return false;
    if (has && kind !== 'employer' && gen > this.deps.keys.gen() && !isCeoDevice(numbers, from)) return false;
    try { return await this.deps.keys.take(value, kind === 'employer'); } catch (error) {
      this.deps.log.warn('company key from a linked device not kept', { error: errorText(error) });
      return false;
    }
  }
}
