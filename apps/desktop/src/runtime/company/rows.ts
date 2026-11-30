// List rows between the numbers island and the wire (identity-sync P5, 30.11.2026): a device's or user's entry as a signed
// row travels (shared/company/proofs.ts) and back; taking a row a device showed (its hello, the pairing grant) into this
// device's lists – the numbers through the numbers door (take) and the relation the row is stored with here (rules.ts).
// identity-sync P8: a phone's row carries no token's hash any more – its link names it, its row's user gives its scope.
// Owns: these conversions and the one place a row from elsewhere becomes a device row here. Never: decides whether a row
// is trusted (trust.ts, grant.ts do), or signs.

import type { Db } from '../db/database.ts';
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
