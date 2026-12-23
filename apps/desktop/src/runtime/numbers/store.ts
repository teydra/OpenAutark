// The numbers island's SQL (identity-sync §3.1, migration 120): the `users` list (number → the record it is; since 127 with
// what that record says as it arrived, for a device that does not hold it), the numbers on `devices` rows, and this device's
// counter per user (`stamp_counters`, local, never synced). Every number is the next free one for ever: rows of both lists
// are never deleted, so "free" is one above the highest number either list holds.
// Owns: these statements and the row shapes. Never: decides an order (ensure.ts, merge.ts), reads person or agent records
// (entries.ts) or gives an id to anything else (index.ts syncedId).

import { json, type Db } from '../db/database.ts';
import { pcSecurityOf, type PcSecurity } from '../../shared/model/security-settings.ts';

/** The owner's record id (shared/ids.ts HUMAN_ID): the CEO, user 1 of a company made on this device. */
export const OWNER_REF = 'human';

/**
 * What a user's own record says as it arrived from another device (migration 127, one company 02.12.2026) – read only
 * where that record is not on this device (a member's device holds no person rows; a CEO's none of a member's own agents).
 */
export interface Facts { name: string; role: 'ceo' | 'member'; title?: string; status: 'active' | 'archived' | 'removed' }

export interface UserRow { n: number; ref: string; kind: 'human' | 'ai'; addedAt: number; addedBy?: number; facts?: Facts }

/** A devices row as the numbers see it (only numbered rows are list entries). */
export interface DeviceRow {
  id: string; n?: number; user?: number; kind: string; name: string; key: string; fingerprint: string; self: boolean;
  commOnly: boolean; addedBy?: number; addedAt?: number; pairedAt?: number; removedAt?: number; personId?: string;
  /** This device joined that PC as an employee: the employer's PC – another company's, never in this company's list. */
  employer?: true;
  /** 2.1.83 (migration 151): the PC's security as the list carries it (security/pc-security.ts); absent: not said yet. */
  security?: PcSecurity;
  /** When a CEO set it (migration 152, ms); absent: that PC's own word, or not known here. */
  securityAt?: number;
}

interface RawUser { n: number; ref: string; kind: string; added_at: number; added_by: number | null; facts?: string | null }
interface RawDevice {
  id: string; n: number | null; user_n: number | null; kind: string; name: string; public_key: string | null; fingerprint: string;
  self: number; comm_only: number; added_by: number | null; added_at: number | null; paired_at: number | null; revoked_at: number | null; allow: string;
  security?: string | null; security_at?: number | null;
}

const user = (row: RawUser): UserRow => {
  const facts = row.facts ? json<Partial<Facts> | null>(row.facts, null) : null;
  return {
    n: Number(row.n), ref: row.ref, kind: row.kind === 'ai' ? 'ai' : 'human', addedAt: Number(row.added_at),
    ...(row.added_by !== null ? { addedBy: Number(row.added_by) } : {}),
    ...(facts && typeof facts.name === 'string' ? { facts: { name: facts.name, role: facts.role === 'ceo' ? 'ceo' : 'member', ...(facts.title ? { title: String(facts.title) } : {}),
      status: facts.status === 'archived' || facts.status === 'removed' ? facts.status : 'active' } } : {}),
  };
};

/** The columns a users row is read with (`facts` since migration 127 – migration 121 runs this island on an older schema). */
const userColumns = (db: Db): string => (hasFacts(db) ? 'n, ref, kind, added_at, added_by, facts' : 'n, ref, kind, added_at, added_by');
/** Databases whose users table has `facts` (once there, it stays: only a yes is kept). */
const withFacts = new WeakSet<Db>();
function hasFacts(db: Db): boolean {
  if (withFacts.has(db)) return true;
  if (!db.all<{ name: string }>('PRAGMA table_info(users)').some((column) => column.name === 'facts')) return false;
  withFacts.add(db);
  return true;
}

/** Keeps what user `n`'s record says as it arrived (an entry from another device's list or unit); nothing on an older schema. */
export function writeFacts(db: Db, n: number, entry: { name: string; role: 'ceo' | 'member'; title?: string; status: Facts['status'] }): void {
  if (!hasFacts(db)) return;
  const facts: Facts = { name: entry.name.slice(0, 80), role: entry.role === 'ceo' ? 'ceo' : 'member', ...(entry.title ? { title: entry.title.slice(0, 80) } : {}), status: entry.status };
  db.run('UPDATE users SET facts = ? WHERE n = ?', [JSON.stringify(facts), n]);
}

const device = (row: RawDevice): DeviceRow => {
  const { personId, joinedAs } = json<{ personId?: unknown; joinedAs?: unknown }>(row.allow, {});
  return {
    id: row.id, kind: row.kind, name: row.name, key: row.public_key ?? '', fingerprint: row.fingerprint, self: Number(row.self) === 1,
    commOnly: Number(row.comm_only) === 1,
    ...(row.n !== null ? { n: Number(row.n) } : {}), ...(row.user_n !== null ? { user: Number(row.user_n) } : {}),
    ...(row.added_by !== null ? { addedBy: Number(row.added_by) } : {}), ...(row.added_at !== null ? { addedAt: Number(row.added_at) } : {}),
    ...(row.paired_at !== null ? { pairedAt: Number(row.paired_at) } : {}), ...(row.revoked_at !== null ? { removedAt: Number(row.revoked_at) } : {}),
    ...(typeof personId === 'string' && personId ? { personId } : {}), ...(joinedAs === 'employee' ? { employer: true as const } : {}),
    ...securityOfRow(row),
  };
};

const securityOfRow = ({ security: text, security_at: at }: RawDevice): { security?: PcSecurity; securityAt?: number } => {
  const security = text ? pcSecurityOf(json<unknown>(text, null)) : undefined;
  return security ? { security, ...(typeof at === 'number' ? { securityAt: at } : {}) } : {};
};

const DEVICE_BASE = 'id, n, user_n, kind, name, public_key, fingerprint, self, comm_only, added_by, added_at, paired_at, revoked_at, allow';
/** The columns a devices row is read with (`security` and `security_at` since migrations 151 and 152 – migration 121 runs this island on an older schema). */
const deviceColumns = (db: Db): string => (hasSecurity(db) ? `${DEVICE_BASE}, security, security_at` : DEVICE_BASE);
/** Databases whose devices table has both (once there, they stay: only a yes is kept). */
const withSecurity = new WeakSet<Db>();
export function hasSecurity(db: Db): boolean {
  if (withSecurity.has(db)) return true;
  if (!db.all<{ name: string }>('PRAGMA table_info(devices)').some((column) => column.name === 'security_at')) return false;
  withSecurity.add(db);
  return true;
}

/**
 * Device `n`'s security as the list carries it (2.1.83, security/pc-security.ts): `security` whole, or kept when it is
 * undefined (an entry from a PC before 151 never clears it). `at`: when a CEO set it; without one the row keeps the time it
 * holds. True when the security changed.
 */
export function writeSecurity(db: Db, n: number, security: PcSecurity | undefined, at?: number): boolean {
  if (!security || !hasSecurity(db)) return false;
  if (at !== undefined) db.run('UPDATE devices SET security_at = ? WHERE n = ?', [at, n]);
  const text = JSON.stringify(security);
  return db.run('UPDATE devices SET security = ? WHERE n = ? AND COALESCE(security, \'\') <> ?', [text, n, text]).changes > 0;
}

export function userRows(db: Db): UserRow[] {
  return db.all<RawUser>(`SELECT ${userColumns(db)} FROM users ORDER BY n`).map(user);
}

export function userByRef(db: Db, ref: string): UserRow | undefined {
  const row = db.get<RawUser>(`SELECT ${userColumns(db)} FROM users WHERE ref = ?`, [ref]);
  return row ? user(row) : undefined;
}

export function userByNumber(db: Db, n: number): UserRow | undefined {
  const row = db.get<RawUser>(`SELECT ${userColumns(db)} FROM users WHERE n = ?`, [n]);
  return row ? user(row) : undefined;
}

/** One above the highest user number (1 for an empty list). */
export function nextUserNumber(db: Db): number {
  return Number(db.get<{ top: number | null }>('SELECT MAX(n) AS top FROM users')?.top ?? 0) + 1;
}

/**
 * The user number of `ref`, given now when it has none: the next free number – the owner takes 1 while it is free. A ref
 * that has one keeps it (idempotent).
 */
export function addUser(db: Db, entry: { ref: string; kind: 'human' | 'ai'; addedAt: number; addedBy?: number }): number {
  const known = userByRef(db, entry.ref);
  if (known) return known.n;
  const n = entry.ref === OWNER_REF && !userByNumber(db, 1) ? 1 : nextUserNumber(db);
  db.run('INSERT INTO users (n, ref, kind, added_at, added_by) VALUES (?, ?, ?, ?, ?)', [n, entry.ref, entry.kind, entry.addedAt, entry.addedBy ?? null]);
  return n;
}

export function deviceRows(db: Db, options: { numbered?: boolean } = {}): DeviceRow[] {
  const where = options.numbered ? 'WHERE n IS NOT NULL' : '';
  return db.all<RawDevice>(`SELECT ${deviceColumns(db)} FROM devices ${where} ORDER BY n`).map(device);
}

/** Of a phone paired again under its key the entry that counts: in use before one that left, then the one added last (as lists.ts current). */
export function deviceRow(db: Db, where: 'id' | 'n' | 'public_key', value: string | number): DeviceRow | undefined {
  const row = db.get<RawDevice>(`SELECT ${deviceColumns(db)} FROM devices WHERE ${where} = ? ORDER BY revoked_at IS NOT NULL, added_at DESC, n DESC LIMIT 1`, [value]);
  return row ? device(row) : undefined;
}

/** One above the highest device number (1 for none). */
export function nextDeviceNumber(db: Db): number {
  return Number(db.get<{ top: number | null }>('SELECT MAX(n) AS top FROM devices')?.top ?? 0) + 1;
}

/**
 * Gives the device row `id` its number when it has none, is not removed and is no employer's PC: the next free one, its
 * user, who accepted it and when – after every earlier row of its key, whatever the clock says: that is how the other PCs
 * know a phone paired again (lists.ts). Returns its number (undefined: no such row, removed before it had one, an employer's).
 */
export function numberDevice(db: Db, id: string, fields: { user: number; addedAt: number; addedBy?: number }): number | undefined {
  db.run(`UPDATE devices SET n = (SELECT COALESCE(MAX(n), 0) + 1 FROM devices), user_n = ?, added_by = ?,
            added_at = MAX(?, COALESCE((SELECT MAX(MAX(COALESCE(earlier.added_at, 0), COALESCE(earlier.revoked_at, 0)) + 1) FROM devices earlier
              WHERE earlier.public_key = devices.public_key AND earlier.id <> devices.id), 0))
          WHERE id = ? AND n IS NULL AND revoked_at IS NULL AND COALESCE(json_extract(allow, '$.joinedAs'), '') <> 'employee'`,
  [fields.user, fields.addedBy ?? null, fields.addedAt, id]);
  return deviceRow(db, 'id', id)?.n;
}

/**
 * Moves user or device numbers (from → to) in every column that holds one – in two steps (to the negative new number, then
 * back), so two numbers that swap never meet in a unique index.
 */
export function moveNumbers(db: Db, list: 'users' | 'devices', moved: ReadonlyMap<number, number>): void {
  moveIn(db, list === 'users' ? [...USER_LIST, ...USER_REFS] : [['devices', 'n'], ['devices', 'added_by'], ['users', 'added_by']], moved);
}

/** Where a user's number is the list's own key, and where it names whose a device or a counter is. */
export const USER_LIST: Array<[string, string]> = [['users', 'n']];
export const USER_REFS: Array<[string, string]> = [['devices', 'user_n'], ['stamp_counters', 'user']];

/** moveNumbers for the given columns only (join.ts moves the users list and the user references by two maps). */
export function moveIn(db: Db, columns: Array<[string, string]>, moved: ReadonlyMap<number, number>): void {
  if (!moved.size) return;
  for (const [table, column] of columns) {
    for (const [from, to] of moved) db.run(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, [-to, from]);
    db.run(`UPDATE ${table} SET ${column} = -${column} WHERE ${column} < 0`);
  }
}

/** Communication only on or off for device `n` (identity-sync §3.2); true when the row changed. */
export function writeCommOnly(db: Db, n: number, on: boolean): boolean {
  return db.run('UPDATE devices SET comm_only = ? WHERE n = ? AND comm_only <> ?', [on ? 1 : 0, n, on ? 1 : 0]).changes > 0;
}

/** This device's numbers: its own row's number and user (undefined until numbered). */
export function selfNumbers(db: Db): { user: number; device: number } | undefined {
  const row = db.get<{ n: number | null; user_n: number | null }>('SELECT n, user_n FROM devices WHERE self = 1 LIMIT 1');
  return row && row.n !== null && row.user_n !== null ? { user: Number(row.user_n), device: Number(row.n) } : undefined;
}

/** The highest counter this device handed out for `user` (0: none). */
export function counterOf(db: Db, userN: number): number {
  return Number(db.get<{ counter: number }>('SELECT counter FROM stamp_counters WHERE user = ?', [userN])?.counter ?? 0);
}

/** The next counter of `user` on this device, written before it is returned (in its own transaction, or the caller's). */
export function bumpCounter(db: Db, userN: number): number {
  return db.tx(() => {
    db.run('INSERT INTO stamp_counters (user, counter) VALUES (?, 1) ON CONFLICT(user) DO UPDATE SET counter = counter + 1', [userN]);
    return counterOf(db, userN);
  });
}

/** Raises the counter of `user` to at least `counter` (a stamp of mine seen elsewhere, e.g. after a power cut lost a write). */
export function raiseCounter(db: Db, userN: number, counter: number): void {
  db.run('INSERT INTO stamp_counters (user, counter) VALUES (?, ?) ON CONFLICT(user) DO UPDATE SET counter = MAX(counter, excluded.counter)', [userN, counter]);
}
