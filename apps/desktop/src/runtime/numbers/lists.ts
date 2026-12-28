// Lists from another device (identity-sync §3.1 "who gives numbers"): `take` merges a whole list exchange (merge.ts) and
// `put` stores one entry that won by the sync's version order (P6 keeps the lists as units keyed by number). Either way a
// local entry that held the number moves to the next free number above both, an entry known here under another number
// takes the arriving one, and every stamp whose user or PC number moved is rewritten (restamp.ts) – one transaction; an
// agent whose stamp id moved takes its folders along (after the commit). `join` (P5) is the third way in: a device that
// joins a company through the pairing flow takes the company's lists as they are and yields its own numbers.
// Owns: those three ways in and the folder move. Never: decides which entry wins (merge.ts, the sync's version order).

import { createHash } from 'node:crypto';
import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { deviceEntries } from './entries.ts';
import { mergeNumbers } from './merge.ts';
import { pairedLater, samePairing } from './pairing.ts';
import { restamp } from './restamp.ts';
import { pcSecurityOf } from '../../shared/model/security-settings.ts';
import { USER_LIST, deviceRow, deviceRows, moveIn, moveNumbers, nextDeviceNumber, nextUserNumber, raiseCounter, selfNumbers, userByNumber, userByRef, userRows, writeFacts, writeSecurity, type DeviceRow } from './store.ts';
import type { DeviceEntry, Renumbered, UserEntry } from './types.ts';

type Announce = (list: 'users' | 'devices', n: number) => void;

const deviceIdentity = (entry: Pick<DeviceEntry, 'key' | 'ref'>): string => (entry.key ? `key:${entry.key}` : `ref:${entry.ref ?? ''}`);
const isPc = (row: DeviceRow | undefined) => row?.kind === 'pc';

/**
 * 5.1.8: a phone paired again under its key has an entry per pairing, each with its own number. By identity the one of a list
 * that counts: in use before one that left, then the one added last (with one time the higher number; of any other device, which is never paired again, the smaller).
 */
export const current = (entries: readonly DeviceEntry[]): Map<string, DeviceEntry> => new Map(entries.filter((entry) => entry.key || entry.ref)
  .sort((a, b) => Number(a.removedAt === undefined) - Number(b.removedAt === undefined) || a.addedAt - b.addedAt || (a.kind === 'phone' && b.kind === 'phone' ? a.n - b.n : b.n - a.n))
  .map((entry) => [deviceIdentity(entry), entry]));
/**
 * What each entry of `list` is in a merge with `other`: the device – or, for an earlier pairing of it, that pairing alone
 * (by its number). So no number moves for a phone that one side knows as paired again: its new entry comes as a line (put).
 * Only a phone is paired again: any other device named twice is one device, and a list never moves its number up.
 */
function identities(list: readonly DeviceEntry[], other: readonly DeviceEntry[]): (entry: DeviceEntry) => string {
  const own = current(list);
  const theirs = current(other);
  return (entry) => {
    const id = deviceIdentity(entry);
    if (entry.kind !== 'phone') return id;
    const there = theirs.get(id);
    return own.get(id) !== entry || (there?.kind === 'phone' && pairedLater(there, entry)) ? `${id}#${entry.n}` : id;
  };
}
/**
 * Where the phone entry `entry` goes among the rows of its key: the row of the same pairing, a row of its own beside them, or
 * nowhere (an earlier pairing without a row id of its own). Beside them only the latest pairing is in use: `ended` is when the
 * others left as long as nobody said it – the end their own PC gives them still comes and replaces it.
 */
function placeOf(db: Db, entry: DeviceEntry, keyed: DeviceRow): { row?: DeviceRow; ended?: number; latest?: boolean } | undefined {
  const rows = deviceRows(db).filter((row) => row.key === entry.key).map((row) => ({ row, n: row.n, ref: row.id, addedAt: row.addedAt }));
  const own = rows.find((held) => held.n !== undefined && samePairing(entry, held)) ?? rows.find((held) => held.n === undefined);
  if (own) return { row: own.row };
  const last = rows.reduce((a, b) => (pairedLater(b, a) ? b : a));
  const later = pairedLater(entry, last);
  if (!entry.ref || deviceRow(db, 'id', entry.ref)) return later ? { row: keyed } : undefined;
  return { ended: later ? entry.addedAt : last.addedAt ?? entry.addedAt, latest: later };
}
/** What a user entry from elsewhere says of its record, kept for a device that does not hold it (entries.ts reads it there only). */
const factsOf = (db: Db, n: number, entry: Partial<UserEntry>): void => {
  if (typeof entry.name === 'string' && entry.name) writeFacts(db, n, { name: entry.name, role: entry.role === 'ceo' ? 'ceo' : 'member', ...(entry.title ? { title: entry.title } : {}), status: entry.status === 'archived' || entry.status === 'removed' ? entry.status : 'active' });
};

/** Numbers.take (types.ts): merge both lists, move my numbers, add what I lacked, re-stamp – one transaction. */
export function take(db: Db, theirs: { users: UserEntry[]; devices: DeviceEntry[] }, ownerN: number, kept = (entry: DeviceEntry): DeviceEntry => entry): Renumbered {
  return db.tx(() => {
    const users = mergeNumbers(userRows(db).map((row) => ({ id: row.ref, n: row.n, at: row.addedAt })), theirs.users.map((entry) => ({ id: entry.ref, n: entry.n, at: entry.addedAt ?? 0 })));
    const myDevices = deviceEntries(db, ownerN, true);
    const theirDevices = theirs.devices.filter((entry) => entry.key || entry.ref);
    const [mineIs, theirsIs] = [identities(myDevices, theirDevices), identities(theirDevices, myDevices)];
    const devices = mergeNumbers(myDevices.map((entry) => ({ id: mineIs(entry), n: entry.n, at: entry.addedAt })), theirDevices.map((entry) => ({ id: theirsIs(entry), n: entry.n, at: entry.addedAt })));
    moveNumbers(db, 'users', users.mine);
    moveNumbers(db, 'devices', devices.mine);
    // Their numbers → the merged ones, for the user and the acceptor of a device I did not have.
    const theirDevice = new Map(theirDevices.map((entry) => [entry.n, theirsIs(entry)]));
    const map = { user: (n: number) => users.numbers.get(theirs.users.find((user) => user.n === n)?.ref ?? '') ?? n,
      device: (n: number) => devices.numbers.get(theirDevice.get(n) ?? '') ?? n };
    for (const ref of users.added) {
      const entry = theirs.users.find((user) => user.ref === ref)!;
      db.run('INSERT INTO users (n, ref, kind, added_at) VALUES (?, ?, ?, ?)', [users.numbers.get(ref)!, ref, entry.kind, entry.addedAt ?? 0]);
      factsOf(db, users.numbers.get(ref)!, entry);
    }
    let addedDevices = 0;
    const added = new Set(devices.added);
    for (const [id, entry] of current(theirDevices)) { // of a phone paired again only the entry in use: its earlier ones left
      if (added.has(id) && addDevice(db, kept(entry), devices.numbers.get(id)!, map)) addedDevices++;
    }
    // Phones and browsers make no stamps of their own yet (their lines are made by a PC, P8 changes that): their moves
    // re-stamp nothing, so a version-like "2.4.1" in some text is never touched for them.
    const pcMoves = new Map([...devices.mine].filter(([from]) => myDevices.find((entry) => entry.n === from)?.kind === 'pc'));
    const restamped = restamp(db, users.mine, pcMoves);
    return { users: [...users.mine], devices: [...devices.mine], added: { users: users.added.length, devices: addedDevices }, restamped: restamped.changed, ids: [...restamped.moved] };
  });
}

/**
 * Numbers.join (P5, types.ts): this device joined a company as device `me.device` of user `me.user`. The company's lists are
 * taken as they are – every number in them stays – and this device's own numbers yield, in one transaction:
 * - users: a user of mine the company knows (the same record ref) takes the company's number, one it does not know (an agent
 *   made here before the join) the next free number above the company's; this device's person – whose devices and counter
 *   the old self user held – is `me.user` from now on;
 * - devices: this device is `me.device`, accepted by the device the company's list names; another row of mine the company
 *   knows (the same key) takes its number, one it does not know the next free number above; the company's devices I lack
 *   are stored (offline, as `take` does);
 * - every stamp made here under a moved user or PC number is re-stamped (restamp.ts) – this device's own onto me.user.me.device.
 */
export function join(db: Db, theirs: { users: UserEntry[]; devices: DeviceEntry[] }, me: { user: number; device: number }, ownerN: number, now: number, along?: () => void): Renumbered {
  return db.tx(() => {
    const before = selfNumbers(db);
    const selfId = db.get<{ id: string }>('SELECT id FROM devices WHERE self = 1 LIMIT 1')?.id;
    if (!selfId) throw new Error('This device has no row of its own yet.');
    const selfKey = deviceRow(db, 'id', selfId)?.key ?? '';
    const isSelf = (entry: Pick<DeviceEntry, 'key' | 'ref'>) => entry.ref === selfId || Boolean(selfKey && entry.key === selfKey);
    // Users: the list by record ref; whose a device or a counter is follows the same map, this device's person to me.user.
    const theirUser = new Map(theirs.users.map((user) => [user.ref, user.n]));
    let freeUser = Math.max(me.user, ...theirs.users.map((user) => user.n)) + 1;
    const users = new Map<number, number>();
    for (const row of userRows(db)) { const to = theirUser.get(row.ref) ?? freeUser++; if (to !== row.n) users.set(row.n, to); }
    const person = new Map(users);
    if (before && before.user !== me.user) person.set(before.user, me.user);
    // Devices: by key (a row id where an entry has none), this device's own row to me.device.
    const theirDevice = current(theirs.devices);
    const mine = deviceEntries(db, ownerN, true);
    const inUse = current(mine); // an earlier pairing of a phone keeps a number of its own
    let freeDevice = Math.max(me.device, ...theirs.devices.map((entry) => entry.n)) + 1;
    const devices = new Map<number, number>();
    for (const entry of mine) {
      const to = isSelf(entry) ? me.device : (inUse.get(deviceIdentity(entry)) === entry ? theirDevice.get(deviceIdentity(entry))?.n : undefined) ?? freeDevice++;
      if (to !== entry.n) devices.set(entry.n, to);
    }
    moveIn(db, USER_LIST, users);
    moveNumbers(db, 'devices', devices);
    moveIn(db, [['devices', 'user_n']], person);
    // Counters per user on this device: two users of mine that meet in one keep the higher counter.
    const counters = db.all<{ user: number; counter: number }>('SELECT user, counter FROM stamp_counters');
    db.run('DELETE FROM stamp_counters');
    for (const { user, counter } of counters) raiseCounter(db, person.get(Number(user)) ?? Number(user), Number(counter));
    const mineThere = theirs.devices.find(isSelf);
    // added_at is the clock of the PC that accepted this one; paired_at the same moment by its own (sync/own-room.ts joinedAt).
    db.run('UPDATE devices SET n = ?, user_n = ?, added_by = ?, added_at = COALESCE(?, added_at), paired_at = ? WHERE id = ?',
      [me.device, me.user, mineThere?.addedBy ?? null, mineThere?.addedAt ?? null, now, selfId]);
    const have = new Set(userRows(db).map((row) => row.ref));
    let addedUsers = 0;
    for (const entry of theirs.users) {
      if (!have.has(entry.ref)) {
        db.run('INSERT INTO users (n, ref, kind, added_at) VALUES (?, ?, ?, ?)', [entry.n, entry.ref, entry.kind, entry.addedAt ?? 0]);
        have.add(entry.ref);
        addedUsers++;
      }
      factsOf(db, entry.n, entry); // the company's lists as they are: its CEO's and colleagues' names too
    }
    const known = new Set(mine.map(deviceIdentity));
    let addedDevices = 0;
    for (const entry of theirDevice.values()) {
      if (isSelf(entry) || known.has(deviceIdentity(entry))) continue;
      if (addDevice(db, entry, entry.n, { user: (n) => n, device: (n) => n })) addedDevices++;
    }
    const pcs = new Map([...devices].filter(([from]) => mine.find((entry) => entry.n === from)?.kind === 'pc'));
    const restamped = restamp(db, person, pcs);
    along?.();
    return { users: [...users], devices: [...devices], added: { users: addedUsers, devices: addedDevices }, restamped: restamped.changed, ids: [...restamped.moved] };
  });
}

/**
 * Numbers.put (P6, types.ts): one entry that won by the sync's version order. settle hears the stamp ids that moved when a
 * number did (for the folder move and the sync); then every number that changed here is announced, the arriving one too.
 */
export function put(db: Db, input: { list: 'users'; entry: UserEntry } | { list: 'devices'; entry: DeviceEntry }, announce: Announce, settle: (ids: Array<[string, string]>) => void): number | undefined {
  let left: number | undefined;
  const changed: Array<['users' | 'devices', number]> = [];
  const ids = db.tx(() => {
    if (input.list === 'users') {
      const { entry } = input;
      const holder = userByNumber(db, entry.n);
      const free = Math.max(nextUserNumber(db), entry.n + 1);
      const moved = new Map<number, number>();
      if (holder && holder.ref !== entry.ref) { moved.set(holder.n, free); changed.push(['users', free]); }
      const mine = userByRef(db, entry.ref);
      if (mine && mine.n !== entry.n) { left = mine.n; moved.set(mine.n, entry.n); }
      moveNumbers(db, 'users', moved);
      if (!mine) db.run('INSERT INTO users (n, ref, kind, added_at) VALUES (?, ?, ?, ?)', [entry.n, entry.ref, entry.kind, entry.addedAt ?? 0]);
      factsOf(db, entry.n, entry);
      changed.push(['users', entry.n]);
      return moved.size ? restamp(db, moved, new Map()).moved : undefined;
    }
    const { entry } = input;
    const keyed = entry.key ? deviceRow(db, 'public_key', entry.key) : undefined;
    // a phone paired again under its key has a row per pairing, as on the PC that paired it: what one says is nothing about
    // another, and no word of a pairing that ended brings it back (who may bring a later one: company/rules.ts)
    const place: ReturnType<typeof placeOf> = keyed && entry.kind === 'phone' && keyed.kind === 'phone' ? placeOf(db, entry, keyed) : { row: keyed ?? (entry.ref ? deviceRow(db, 'id', entry.ref) : undefined) };
    if (!place) return undefined;
    const { row, ended, latest } = place;
    const holder = deviceRow(db, 'n', entry.n);
    const moved = new Map<number, number>();
    const pcs = new Map<number, number>();
    const free = Math.max(nextDeviceNumber(db), entry.n + 1);
    if (holder && holder.id !== row?.id) { moved.set(holder.n!, free); if (isPc(holder)) pcs.set(holder.n!, free); changed.push(['devices', free]); }
    if (row?.n !== undefined && row.n !== entry.n) { left = row.n; moved.set(row.n, entry.n); if (isPc(row)) pcs.set(row.n, entry.n); }
    moveNumbers(db, 'devices', moved);
    if (row) {
      db.run(`UPDATE devices SET n = ?, user_n = ?, name = ?, comm_only = ?, added_by = ?, added_at = ?, revoked_at = COALESCE(?, revoked_at) WHERE id = ?`,
        [entry.n, entry.user, entry.name, entry.commOnly ? 1 : 0, entry.addedBy ?? null, entry.addedAt, row.self ? null : entry.removedAt ?? null, row.id]); // this device itself never leaves by a list: a signed removal tells it
    } else {
      addDevice(db, latest || ended === undefined ? entry : { ...entry, removedAt: entry.removedAt ?? ended }, entry.n, { user: (n) => n, device: (n) => n }, ended !== undefined);
      if (latest && ended !== undefined) db.run('UPDATE devices SET revoked_at = ? WHERE public_key = ? AND id <> ? AND revoked_at IS NULL', [ended, entry.key, entry.ref!]);
    }
    writeSecurity(db, entry.n, pcSecurityOf(entry.security), entry.securityAt); // 2.1.83: absent (a PC before 151) keeps what the row says
    changed.push(['devices', entry.n]);
    return pcs.size ? restamp(db, new Map(), pcs).moved : undefined;
  });
  if (ids) settle([...ids]);
  for (const [list, n] of changed) announce(list, n);
  return left;
}

/**
 * A device of the other side's list that this device had no number for: a row I keep without one (removed before it got
 * one) takes the merged number; else it is stored as that list says (status offline). Until P5 a device row needs its
 * link id (`ref`): an entry without one is left to the next exchange that names it. `beside`: another pairing of a phone
 * held here, stored beside its other rows. True when a row was added.
 */
function addDevice(db: Db, entry: DeviceEntry, n: number, map: { user(n: number): number; device(n: number): number }, beside = false): boolean {
  const fields = [n, map.user(entry.user), entry.addedBy === undefined ? null : map.device(entry.addedBy), entry.addedAt] as const;
  const kept = beside ? undefined : (entry.key ? deviceRow(db, 'public_key', entry.key) : undefined) ?? (entry.ref ? deviceRow(db, 'id', entry.ref) : undefined);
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

/**
 * An agent whose stamp id moved takes its folders along: <data>/agents/<id> (SYSTEM.md, agent.json, its skills) and
 * <workspace>/agents/<id> (agent-core/layout.ts, skills/service.ts). Best effort after the commit; a failure is logged.
 */
export function moveFolders(roots: string[], ids: Array<[string, string]>, log?: Logger): void {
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
