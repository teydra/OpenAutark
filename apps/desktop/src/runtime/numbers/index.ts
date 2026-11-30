// The numbers island's door (identity-sync §3.1, P4 30.11.2026): users and devices by number, this device's stamps
// (`u.d.c`, shared/stamp.ts) and the legend. One list each, every entry the next free number for ever; a device's counter
// per user is written before a stamp leaves. Numbers come in at the doors where a user or device comes in today – a hire,
// a person added, a device row stored (devices/repo.ts upsert: pairing, accepting a phone, a browser, the roster) – through
// giveUser / giveDevice; the start numbers what still has none (ensure.ts, the converter of §4 as built). New synced things
// take a stamp as their id through syncedId once the sync takes the lists first (`stampIds`, below); old ids stay valid for
// ever. Fallback: while stamps are off or this device has no number (a database before migration 121, a fake), syncedId
// hands out an old-shape id and nothing waits. Two devices' lists meet through take (merge.ts, then restamp.ts; an agent
// whose stamp id moved takes its folders along).
// Owns: the door and its wiring of the island's files. Never: renumbers an id other than a stamp (restamp.ts), or links.

import { createHash } from 'node:crypto';
import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/database.ts';
import type { Clock, Logger } from '../contracts.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { newId, type IdPrefix } from '../../shared/ids.ts';
import { parseStamp, stampOf, type Stamp } from '../../shared/stamp.ts';
import { deviceEntries, deviceEntry, userEntries } from './entries.ts';
import { numberMissing } from './ensure.ts';
import { legendText } from './legend.ts';
import { mergeNumbers } from './merge.ts';
import { restamp } from './restamp.ts';
import {
  OWNER_REF, addUser, bumpCounter, counterOf, deviceRow, numberDevice, raiseCounter, selfNumbers, userByRef, userRows,
  type DeviceRow,
} from './store.ts';
import type { DeviceEntry, Numbers, Renumbered, UserEntry } from './types.ts';

export type { DeviceEntry, Numbers, Renumbered, UserEntry } from './types.ts';
export { numberMissing } from './ensure.ts';
export { mergeNumbers } from './merge.ts';
export { LEGEND_DEVICES, LEGEND_USERS } from './legend.ts';

/** The user number of a person or agent that comes in now (idempotent: one that has a number keeps it). */
export function giveUser(db: Db, ref: string, kind: 'human' | 'ai', at: number): number {
  return db.tx(() => addUser(db, { ref, kind, addedAt: at, addedBy: selfNumbers(db)?.device }));
}

/**
 * The number of a device row that was just stored (devices/repo.ts upsert): the next free one when it has none and is not
 * removed; its user is the person it belongs to (`personId`), else the owner; this device accepted it.
 */
export function giveDevice(db: Db, id: string, fields: { personId?: string; at: number }): number | undefined {
  return db.tx(() => {
    const owner = addUser(db, { ref: OWNER_REF, kind: 'human', addedAt: fields.at });
    const user = (fields.personId && userByRef(db, fields.personId)?.n) || owner;
    const self = selfNumbers(db)?.device;
    return numberDevice(db, id, { user, addedAt: fields.at, ...(self !== undefined && self !== deviceRow(db, 'id', id)?.n ? { addedBy: self } : {}) });
  });
}

/**
 * Whether new synced things take stamps as ids, per database (so runtimes in one process never share it). Off until the
 * sync takes the other side's lists (Numbers.take) before any other unit at every link – P6 turns it on (createNumbers
 * `stampIds`). Before that two linked devices can hold the same number for a while (a PC that joins numbers itself 1 at its
 * first start; an employee's PC numbers its own company) and today's sync would meet two different chats both called
 * `1.1.1` – merged by id into one. With the lists taken first, the later device moves and re-stamps before anything else.
 */
const stampIdsOn = new WeakMap<Db, boolean>();

/**
 * The id of a new synced thing (identity-sync §3.1): this device's next stamp – of `by`'s user when `by` (a person's or an
 * agent's id) has a number, else of this device's user. With stamps off or without numbers here, an old-shape id.
 */
export function syncedId(db: Db, prefix: IdPrefix, now: number, by?: string): string {
  if (!stampIdsOn.get(db)) return newId(prefix, now);
  try {
    const self = selfNumbers(db);
    if (!self) return newId(prefix, now);
    const user = (by && userByRef(db, by)?.n) || self.user;
    return stampOf({ user, device: self.device, counter: bumpCounter(db, user) });
  } catch {
    return newId(prefix, now); // no numbers table (an older schema in a test) – the old shape still works
  }
}

export interface NumbersDeps {
  db: Db; clock: Clock; log?: Logger; ownerName?: () => string | undefined;
  /** Where an agent's folders lie (<root>/agents/<id>): they move with a re-stamped agent id. */
  paths?: { data?: string; workspace?: string };
  /** New synced things take stamps as ids (see stampIdsOn): true only where the sync takes the lists first (P6). */
  stampIds?: boolean;
}

/** RuntimeServices.numbers: numbers what still has none (the converter's second half), then answers from the tables. */
export function createNumbers(deps: NumbersDeps): Numbers {
  const { db } = deps;
  stampIdsOn.set(db, deps.stampIds === true);
  try {
    const given = numberMissing(db, deps.clock.now());
    if (given.users || given.devices) deps.log?.info('numbers given', given);
  } catch (error) {
    deps.log?.warn('numbers: giving numbers failed – new things keep old-shape ids', { error: String((error as Error)?.message ?? error) });
  }
  const ownerN = () => userByRef(db, OWNER_REF)?.n ?? 1;
  // A person or agent that arrived as a plain row (the sync before P6) is numbered at the next read, not only at the next start.
  const UNNUMBERED = `SELECT 1 FROM agents a WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.ref = a.id)
    UNION ALL SELECT 1 FROM people p WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.ref = p.id) LIMIT 1`;
  const users = () => {
    try { if (db.get(UNNUMBERED)) numberMissing(db, deps.clock.now()); } catch { /* the lists answer as they are */ }
    return userEntries(db, deps.ownerName?.());
  };
  const fromRow = (row: DeviceRow | undefined): DeviceEntry | undefined => (row?.n !== undefined ? deviceEntry(row as DeviceRow & { n: number }, ownerN()) : undefined);
  const self = () => selfNumbers(db);
  const numbers: Numbers = {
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
    devices: (options) => deviceEntries(db, ownerN(), options?.withRemoved),
    device: (n) => fromRow(deviceRow(db, 'n', n)),
    deviceByKey: (key) => (key ? fromRow(deviceRow(db, 'public_key', key)) : undefined),
    deviceByRef: (ref) => fromRow(deviceRow(db, 'id', ref)),
    atLeast(stamp: Stamp) {
      const parts = parseStamp(stamp);
      const mine = self();
      if (parts && mine && parts.device === mine.device) raiseCounter(db, parts.user, parts.counter);
    },
    take: (theirs) => {
      const result = take(db, theirs, ownerN);
      if (result.ids.length) moveFolders([deps.paths?.data, deps.paths?.workspace].filter((root): root is string => Boolean(root)), result.ids, deps.log);
      if (result.users.length || result.devices.length || result.restamped) deps.log?.info('numbers taken', { users: result.users, devices: result.devices, restamped: result.restamped });
      return result;
    },
    legend: () => legendText(users(), deviceEntries(db, ownerN()), self()),
  };
  return numbers;
}

const deviceIdentity = (entry: Pick<DeviceEntry, 'key' | 'ref'>): string => (entry.key ? `key:${entry.key}` : `ref:${entry.ref ?? ''}`);

/** Numbers.take (see types.ts): merge both lists, move my numbers, add what I lacked, re-stamp – one transaction. */
function take(db: Db, theirs: { users: UserEntry[]; devices: DeviceEntry[] }, ownerN: () => number): Renumbered {
  return db.tx(() => {
    const myUsers = userRows(db);
    const users = mergeNumbers(myUsers.map((row) => ({ id: row.ref, n: row.n, at: row.addedAt })), theirs.users.map((entry) => ({ id: entry.ref, n: entry.n, at: entry.addedAt ?? 0 })));
    const myDevices = deviceEntries(db, ownerN(), true);
    const devices = mergeNumbers(myDevices.map((entry) => ({ id: deviceIdentity(entry), n: entry.n, at: entry.addedAt })), theirs.devices.filter((entry) => entry.key || entry.ref).map((entry) => ({ id: deviceIdentity(entry), n: entry.n, at: entry.addedAt })));
    // Every column that holds a user or device number moves in two steps (to the negative new number, then back), so two
    // numbers that swap never meet in a unique index.
    const move = (moved: Map<number, number>, columns: Array<[table: string, column: string]>) => {
      for (const [table, column] of columns) {
        for (const [from, to] of moved) db.run(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, [-to, from]);
        db.run(`UPDATE ${table} SET ${column} = -${column} WHERE ${column} < 0`);
      }
    };
    move(users.mine, [['users', 'n'], ['devices', 'user_n'], ['stamp_counters', 'user']]);
    move(devices.mine, [['devices', 'n'], ['devices', 'added_by'], ['users', 'added_by']]);
    // Their numbers → the merged ones, for the user and the acceptor of a device I did not have.
    const map = { user: (n: number) => users.numbers.get(theirs.users.find((user) => user.n === n)?.ref ?? '') ?? n,
      device: (n: number) => devices.numbers.get(deviceIdentity(theirs.devices.find((device) => device.n === n) ?? { key: '' })) ?? n };
    for (const ref of users.added) {
      const entry = theirs.users.find((user) => user.ref === ref)!;
      db.run('INSERT INTO users (n, ref, kind, added_at) VALUES (?, ?, ?, ?)', [users.numbers.get(ref)!, ref, entry.kind, entry.addedAt ?? 0]);
    }
    let addedDevices = 0;
    for (const id of devices.added) {
      const entry = theirs.devices.find((device) => deviceIdentity(device) === id)!;
      if (addDevice(db, entry, devices.numbers.get(id)!, map)) addedDevices++;
    }
    // Phones and browsers make no stamps of their own yet (their lines are made by a PC, P8 changes that): their moves
    // re-stamp nothing, so a version-like "2.4.1" in some text is never touched for them.
    const pcMoves = new Map([...devices.mine].filter(([from]) => myDevices.find((entry) => entry.n === from)?.kind === 'pc'));
    const restamped = restamp(db, users.mine, pcMoves);
    return { users: [...users.mine], devices: [...devices.mine], added: { users: users.added.length, devices: addedDevices }, restamped: restamped.changed, ids: [...restamped.moved] };
  });
}

/**
 * An agent whose stamp id moved takes its folders along: <data>/agents/<id> (SYSTEM.md, agent.json, its skills) and
 * <workspace>/agents/<id> (agent-core/layout.ts, skills/service.ts). Best effort after the commit; a failure is logged.
 */
function moveFolders(roots: string[], ids: Array<[string, string]>, log?: Logger): void {
  for (const root of roots) {
    for (const [from, to] of ids) {
      const source = path.join(root, 'agents', from);
      const target = path.join(root, 'agents', to);
      try { if (existsSync(source) && !existsSync(target)) renameSync(source, target); } catch (error) {
        log?.warn('numbers: an agent folder did not move with its id', { from, to, error: String((error as Error)?.message ?? error) });
      }
    }
  }
}

/**
 * A device of the other side's list that this device had no number for: a row I keep without one (removed before it got
 * one) takes the merged number; else it is stored as that list says (status offline). Until P5 a device row needs its
 * link id (`ref`): an entry without one is left to the next exchange that names it. True when a row was added.
 */
function addDevice(db: Db, entry: DeviceEntry, n: number, map: { user(n: number): number; device(n: number): number }): boolean {
  const fields = [n, map.user(entry.user), entry.addedBy === undefined ? null : map.device(entry.addedBy), entry.addedAt] as const;
  const kept = (entry.key ? deviceRow(db, 'public_key', entry.key) : undefined) ?? (entry.ref ? deviceRow(db, 'id', entry.ref) : undefined);
  if (kept) {
    db.run('UPDATE devices SET n = ?, user_n = ?, added_by = ?, added_at = ? WHERE id = ? AND n IS NULL', [...fields, kept.id]);
    return false;
  }
  const id = entry.ref;
  if (!id) return false;
  const kind = entry.kind === 'web' ? 'browser' : entry.kind;
  const fingerprint = entry.key ? fingerprintOf(fromB64url(entry.key)) : createHash('sha256').update(id).digest('hex');
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, paired_at, revoked_at, n, user_n, added_by, added_at, comm_only)
          VALUES (?, ?, ?, ?, ?, ?, 'offline', 0, ?, ?, ?, ?, ?, ?, ?)`,
  [id, entry.name, kind, kind === 'pc' ? 'home' : 'client', fingerprint, entry.key || null, entry.addedAt, entry.removedAt ?? null, ...fields, entry.commOnly ? 1 : 0]);
  return true;
}
