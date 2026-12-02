// List rows between the numbers island and the wire (identity-sync P5, 30.11.2026): a device's or user's entry as a signed
// row travels (shared/company/proofs.ts) and back; taking a row a device showed (its hello, the pairing grant) into this
// device's lists – the numbers through the numbers door (take) and the relation the row is stored with here (rules.ts).
// identity-sync P8: a phone's row carries no token's hash any more – its link names it, its row's user gives its scope.
// Owns: these conversions and the one place a row from elsewhere becomes a device row here. Never: decides whether a row
// is trusted (trust.ts, grant.ts do), or signs.

import { json, type Db } from '../db/database.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../numbers/types.ts';
import type { RowDevice, RowUser } from '../../shared/company/index.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { relationOf } from './rules.ts';

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

export function rowDeviceOf(entry: DeviceEntry, ref: string): RowDevice {
  return {
    n: entry.n, user: entry.user, kind: entry.kind, name: entry.name.slice(0, 60) || 'Device', key: entry.key, ref, addedAt: entry.addedAt,
    ...(entry.addedBy !== undefined ? { addedBy: entry.addedBy } : {}), ...(entry.commOnly ? { commOnly: true as const } : {}),
  };
}

export function rowUserOf(entry: UserEntry): RowUser {
  return {
    n: entry.n, kind: entry.kind, name: entry.name.slice(0, 80) || `User ${entry.n}`, role: entry.role, ref: entry.ref,
    ...(entry.manager !== undefined ? { manager: entry.manager } : {}), ...(entry.addedAt !== undefined ? { addedAt: entry.addedAt } : {}),
  };
}

export const deviceEntryOf = (row: RowDevice): DeviceEntry => ({
  n: row.n, user: row.user, kind: row.kind, name: row.name, key: row.key, commOnly: Boolean(row.commOnly), addedAt: row.addedAt,
  ...(row.addedBy !== undefined ? { addedBy: row.addedBy } : {}), ref: row.ref,
});

export const userEntryOf = (row: RowUser): UserEntry => ({
  n: row.n, kind: row.kind, name: row.name, role: row.role, ref: row.ref, status: 'active',
  ...(row.manager !== undefined ? { manager: row.manager } : {}), ...(row.addedAt !== undefined ? { addedAt: row.addedAt } : {}),
});

/**
 * After the lists changed by a sync exchange, a join or an entry (one company, 02.12.2026 – a member's devices and their
 * users come in with the lists now): every numbered device row here takes the relation its user has to this device's user
 * (rules.ts relationOf), so a device that came in with the lists is never taken for one of my own. A row whose user is not
 * in the list (yet) keeps what it has; this device's own row is left alone. Returns how many rows changed.
 */
export function settleAll(db: Db, numbers: Numbers): number {
  const self = numbers.self();
  if (!self) return 0;
  let changed = 0;
  for (const entry of numbers.devices({ withRemoved: true })) {
    if (!entry.ref || entry.n === self.device || !numbers.user(entry.user)) continue;
    const row = db.get<{ allow: string; self: number }>('SELECT allow, self FROM devices WHERE id = ?', [entry.ref]);
    if (!row || Number(row.self) === 1) continue;
    const { personId: _p, joinedAs: _j, ...rest } = json<Record<string, unknown>>(row.allow, {});
    const next = JSON.stringify({ ...rest, ...relationOf(numbers, self.user, entry.user) });
    if (next === JSON.stringify(json<Record<string, unknown>>(row.allow, {}))) continue;
    db.run('UPDATE devices SET allow = ? WHERE id = ?', [next, entry.ref]);
    changed++;
  }
  return changed;
}

/**
 * After the numbers door took a row (or a whole list): each named device row here gets the relation it has to this
 * device's user and its addresses (a PC). Rows of this device itself are left alone.
 */
export function settleRows(db: Db, numbers: Numbers, rows: Array<{ key: string; addresses?: string[] }>, log: { warn(message: string, data?: Record<string, unknown>): void }): void {
  const self = numbers.self();
  const repo = new DevicesRepo(db);
  for (const row of rows) {
    try {
      const entry = numbers.deviceByKey(row.key);
      const record = entry?.ref ? repo.get(entry.ref) : undefined;
      if (!entry || !record || record.self || !self) continue;
      const relation = relationOf(numbers, self.user, entry.user);
      const addresses = record.kind === 'pc' && row.addresses?.length ? [...new Set([...row.addresses, ...record.addresses])].slice(0, 8) : record.addresses;
      const { personId: _p, joinedAs: _j, ...rest } = record;
      repo.upsert({ ...rest, ...relation, addresses });
    } catch (error) {
      log.warn('a device row from another device was not settled here', { error: errorText(error) });
    }
  }
}
