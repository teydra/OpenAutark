// The numbers island's door (identity-sync §3.1, P4 30.11.2026): users and devices by number, this device's stamps
// (`u.d.c`, shared/stamp.ts); the prompt names them (context/environment.ts). One list each, every entry the next free number for ever; a device's counter
// per user is written before a stamp leaves. Numbers come in at the doors where a user or device comes in today – a hire,
// a person added, a device row stored (devices/repo.ts upsert: pairing, accepting a phone, a browser, the devices list) – through
// giveUser / giveDevice; the start numbers what still has none (ensure.ts, the converter of §4 as built). Every number given
// or moved here is announced on the bus as 'numbers.changed' (the sync stamps it). New synced things take a stamp as their
// id through syncedId once the sync takes the lists first (`stampIds`, below); old ids stay valid for ever. Fallback: while
// stamps are off or this device has no number (a database before migration 121, a fake), syncedId hands out an old-shape
// id and nothing waits. Another device's lists come in through take or put (lists.ts), and a company's lists at a pairing
// through join (P5: this device is device n of user u there); communication only is a device's flag (setCommOnly).
// Owns: the door and its wiring of the island's files. Never: renumbers an id other than a stamp (restamp.ts), or links.

import type { Bus } from '../bus.ts';
import type { Db } from '../db/database.ts';
import type { Clock, Logger } from '../contracts.ts';
import { newId, type IdPrefix } from '../../shared/ids.ts';
import { parseStamp, stampOf, type Stamp } from '../../shared/stamp.ts';
import { deviceEntries, deviceEntry, memberHere, userEntries } from './entries.ts';
import { numberMissing, type Given } from './ensure.ts';
import { join, moveFolders, put, take } from './lists.ts';
import { standsFor } from './merged.ts';
import { OWNER_REF, addUser, bumpCounter, counterOf, deviceRow, numberDevice, raiseCounter, selfNumbers, userByNumber, userByRef, writeCommOnly, writeSecurity, type DeviceRow } from './store.ts';
import type { DeviceEntry, Numbers, Renumbered } from './types.ts';

export type { DeviceEntry, Numbers, Renumbered, UserEntry } from './types.ts';
export { numberMissing } from './ensure.ts';
export { selfNumbers } from './store.ts';
export { mergeNumbers } from './merge.ts';

type Announce = (list: 'users' | 'devices', n: number) => void;

/**
 * Per database (runtimes in one process never share them): whether new synced things take stamps as ids, and who hears a
 * number given or moved. Stamps need the sync to take the other side's lists before any other unit at every link: two
 * linked devices can hold the same number for a while (a PC that joins numbers itself 1 at its first start; an employee's
 * PC from before numbered its own company) and two different chats both called `1.1.1` would merge by id. With the lists
 * first the later device moves and re-stamps, and an employee's PC from before joins the company's lists and re-stamps
 * before any other unit travels (devices/sync/switch.ts) – so the runtime turns them on everywhere (compose `stampIds`).
 */
const wired = new WeakMap<Db, { stampIds: boolean; announce: Announce }>();
/** The ids that moved with a number, old → new. */
type MovedIds = ReadonlyArray<readonly [from: string, to: string]>;
/** Per database too, and not in `wired`, which createNumbers sets anew: who hears that a number moved (the sync). */
const movers = new WeakMap<Db, Set<(ids: MovedIds) => void>>();

/**
 * `hear` is told of every number that moved here, whichever way it came in – the lists of another device, a pairing, one
 * entry –, with the ids that moved along (none: nothing here had one, but an answer on its way can still name one). It hears
 * it as soon as they moved, before anybody else learns of the new numbers. Returns the off switch.
 */
export function onMoved(db: Db, hear: (ids: MovedIds) => void): () => void {
  const all = movers.get(db) ?? new Set<(ids: MovedIds) => void>();
  movers.set(db, all.add(hear));
  return () => { all.delete(hear); };
}
export function tellMoved(db: Db, ids: MovedIds): void { for (const hear of [...(movers.get(db) ?? [])]) hear(ids); }

const announceIn = (db: Db, list: 'users' | 'devices', n: number | undefined): void => { if (n !== undefined) wired.get(db)?.announce(list, n); };

/** The user number of a person or agent that comes in now (idempotent: one that has a number keeps it). */
export function giveUser(db: Db, ref: string, kind: 'human' | 'ai', at: number): number {
  const known = userByRef(db, ref);
  if (known) return known.n;
  const n = db.tx(() => addUser(db, { ref, kind, addedAt: at, addedBy: selfNumbers(db)?.device }));
  announceIn(db, 'users', n);
  return n;
}

/**
 * The number of a device row that was just stored (devices/repo.ts upsert): the next free one when it has none and is not
 * removed; this device accepted it. Its user is the one the Accept named (`user` – remote/accept.ts: on a member's device a
 * new member's device is that member's, and its row carries no person), else the person it belongs to (`personId`), else
 * this device's user (a device of my own – P5: on a member's device that member, not the company's CEO), else the owner.
 * A colleague's row (`colleague`: another member's device on a member's device) is never taken for mine: without `user` it
 * stays without a number until the lists bring its entry.
 */
export function giveDevice(db: Db, id: string, fields: { user?: number; personId?: string; colleague?: boolean; at: number }): number | undefined {
  const before = deviceRow(db, 'id', id)?.n;
  const n = db.tx(() => {
    const owner = addUser(db, { ref: OWNER_REF, kind: 'human', addedAt: fields.at });
    const mine = selfNumbers(db);
    const named = (fields.user !== undefined ? userByNumber(db, fields.user)?.n : undefined) ?? (fields.personId ? userByRef(db, fields.personId)?.n : undefined);
    if (named === undefined && fields.colleague) return before;
    const user = named ?? (mine?.user || owner);
    const self = mine?.device;
    return numberDevice(db, id, { user, addedAt: fields.at, ...(self !== undefined && self !== before ? { addedBy: self } : {}) });
  });
  if (n !== before) announceIn(db, 'devices', n);
  return n;
}

/**
 * The id of a new synced thing (identity-sync §3.1): this device's next stamp – of `by`'s user when `by` (a person's or an
 * agent's id) has a number, else of this device's user. On a member's device `human` in a row is that member (its rows
 * are in its person's terms, though the list's `human` is the CEO): its stamps are this device's user's. With stamps off
 * or without numbers here, an old-shape id.
 */
export function syncedId(db: Db, prefix: IdPrefix, now: number, by?: string): string {
  if (!wired.get(db)?.stampIds) return newId(prefix, now);
  try {
    const self = selfNumbers(db);
    if (!self) return newId(prefix, now);
    const user = (by && !(by === OWNER_REF && memberHere(db)) && userByRef(db, by)?.n) || self.user;
    return stampOf({ user, device: self.device, counter: bumpCounter(db, user) });
  } catch {
    return newId(prefix, now); // no numbers table (an older schema in a test) – the old shape still works
  }
}

export interface NumbersDeps {
  db: Db; clock: Clock; log?: Logger; ownerName?: () => string | undefined;
  /** 'numbers.changed' goes out on it for every number given or moved here. */
  bus?: Pick<Bus, 'emit'>;
  /** Where an agent's folders lie (<root>/agents/<id>): they move with a re-stamped agent id. */
  paths?: { data?: string; workspace?: string };
  /** New synced things take stamps as ids (see `wired`): true only where the sync takes the lists first (P6). */
  stampIds?: boolean;
}

/** RuntimeServices.numbers: numbers what still has none (the converter's second half), then answers from the tables. */
export function createNumbers(deps: NumbersDeps): Numbers {
  const { db } = deps;
  const announce: Announce = (list, n) => { try { deps.bus?.emit('numbers.changed', { list, n }); } catch (error) { deps.log?.warn('numbers: an announcement failed', { error: String(error) }); } };
  wired.set(db, { stampIds: deps.stampIds === true, announce });
  const fill = (): void => {
    let given: Given | undefined;
    try { given = numberMissing(db, deps.clock.now()); } catch (error) {
      deps.log?.warn('numbers: giving numbers failed – new things keep old-shape ids', { error: String((error as Error)?.message ?? error) });
    }
    for (const entry of given?.given ?? []) announce(entry.list, entry.n);
    if (given?.given.length) deps.log?.info('numbers given', { users: given.users, devices: given.devices });
  };
  fill();
  const ownerN = () => userByRef(db, OWNER_REF)?.n ?? 1;
  // A person or agent that arrived as a plain row (the sync before P6) is numbered at the next read, not only at the next start.
  const UNNUMBERED = `SELECT 1 FROM agents a WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.ref = a.id)
    UNION ALL SELECT 1 FROM people p WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.ref = p.id) LIMIT 1`;
  const users = () => {
    try { if (db.get(UNNUMBERED)) fill(); } catch { /* the lists answer as they are */ }
    return userEntries(db, deps.ownerName?.(), selfNumbers(db)?.user);
  };
  const fromRow = (row: DeviceRow | undefined): DeviceEntry | undefined => (row?.n !== undefined ? deviceEntry(row as DeviceRow & { n: number }, ownerN()) : undefined);
  const self = () => selfNumbers(db);
  let holds: ReadonlyMap<string, { ref?: string }> = new Map();
  const heldIn = (map: typeof holds, { key, kind, ref }: Pick<DeviceEntry, 'key' | 'kind' | 'ref'>): boolean => {
    const hold = key ? map.get(key) : undefined;
    return hold !== undefined && (kind !== 'phone' || hold.ref === ref);
  };
  const roots = [deps.paths?.data, deps.paths?.workspace].filter((root): root is string => Boolean(root));
  /** After take or join: an agent's folders follow its moved id, the sync hears of the moved ids, every moved number is announced. */
  const settled = (result: Renumbered, what: string): Renumbered => {
    if (result.ids.length) moveFolders(roots, result.ids, deps.log);
    if (result.ids.length || result.users.length || result.devices.length) tellMoved(db, result.ids);
    for (const [, to] of result.users) announce('users', to);
    for (const [, to] of result.devices) announce('devices', to);
    if (result.users.length || result.devices.length || result.restamped) deps.log?.info(what, { users: result.users, devices: result.devices, restamped: result.restamped });
    return result;
  };
  return {
    self,
    next(user) {
      const mine = self();
      if (!mine) throw new Error('This device has no number yet.');
      const n = user ?? mine.user;
      return stampOf({ user: n, device: mine.device, counter: bumpCounter(db, n) });
    },
    counter: (user) => { const mine = self(); return mine ? counterOf(db, user ?? mine.user) : 0; },
    users,
    user: (n) => users().find((entry) => entry.n === n),
    userOf: (ref) => users().find((entry) => entry.ref === ref),
    devices: (options) => deviceEntries(db, ownerN(), options?.withRemoved).filter((entry) => options?.withRemoved || !heldIn(holds, entry)),
    device: (n) => fromRow(deviceRow(db, 'n', n)),
    deviceByKey: (key) => (key ? fromRow(deviceRow(db, 'public_key', key)) : undefined),
    deviceByRef: (ref) => fromRow(deviceRow(db, 'id', ref)),
    deviceNow: (id) => { const row = id ? deviceRow(db, 'public_key', id) ?? deviceRow(db, 'id', id) : undefined; return row && fromRow(standsFor(db, row)); },
    atLeast(stamp: Stamp) {
      const parts = parseStamp(stamp);
      const mine = self();
      if (parts && mine && parts.device === mine.device) raiseCounter(db, parts.user, parts.counter);
    },
    take: (theirs, kept) => settled(take(db, theirs, ownerN(), kept), 'numbers taken'),
    join(theirs, me, along) {
      const result = settled(join(db, theirs, me, ownerN(), deps.clock.now(), along), 'numbers joined');
      announce('devices', me.device);
      return result;
    },
    setCommOnly(n, on) { if (writeCommOnly(db, n, on)) announce('devices', n); },
    setSecurity(n, security, at) { if (writeSecurity(db, n, security, at)) announce('devices', n); },
    put(input) {
      return put(db, input, announce, (ids) => {
        if (ids.length) moveFolders(roots, ids, deps.log);
        tellMoved(db, ids);
      });
    },
    hold(next) {
      const before = holds;
      holds = next;
      const text = (map: typeof holds, entry: DeviceEntry) => (heldIn(map, entry) ? JSON.stringify(map.get(entry.key!)) : '');
      if (before.size || next.size) for (const entry of deviceEntries(db, ownerN())) if (text(before, entry) !== text(next, entry)) announce('devices', entry.n);
    },
    held: (entry) => heldIn(holds, entry),
  };
}
