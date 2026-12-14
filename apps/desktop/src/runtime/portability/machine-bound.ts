// Data bound to one PC: values encrypted with this PC's OS key (secret values, the device
// identity, the web-push VAPID key), the `self` device row
// and the push subscriptions made for that VAPID key.
// Owns: carrying the running PC's own rows into a freshly restored database (so a restore on the same PC keeps
// working secrets and pairings and a restore on a new PC keeps the new PC's identity), and (16.11.2026) dropping them
// where nothing was live before – a company imported into a new folder (portability/company.ts) makes its own at its
// start, as a new PC does: each folder has a key of its own, so the backup's identity could not be read there.
// Never: decrypts anything or touches account homes.

import { randomUUID } from 'node:crypto';
import { copyFileSync, renameSync, rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { forgetRestoredCalendarConsent, RANGE_CONSENT } from '../../host/calendar-restore.ts';

export { RANGE_CONSENT };

/** Both restore paths install self-contained SQLite snapshots. Never expose the unfiltered copy,
 * even if the subsequent best-effort carry-over fails or startup is interrupted. */
export function installSnapshot(source: string, target: string): void {
  const part = `${target}.${randomUUID()}.part`;
  try {
    copyFileSync(source, part);
    forgetRestoredCalendarConsent(part);
    renameSync(part, target);
  } finally { rmSync(part, { force: true }); }
}

/** Local key material and this PC's own calendar decision. */
export const BOUND_KV: ReadonlyArray<readonly [ns: string, key: string]> = [
  RANGE_CONSENT,
  ['device', 'identity'],
  ['device', 'identity-before-recovery'],
  ['pwa', 'vapid'],
  ['pwa', 'vapid-before-recovery'],
];

const DEVICE_COLUMNS = 'id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at';

function creditTable(db: DatabaseSync, schema: 'main' | 'previous' = 'main'): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type = 'table' AND name = 'account_credit_owner'`).get());
}

/** Owner approvals are deliberately not transferable, even in a full backup/import. Keep any credit holds. */
export function forgetCreditApproval(db: DatabaseSync): void {
  if (creditTable(db)) db.exec('UPDATE account_credit_owner SET proof = NULL, revision = NULL');
}

function kvWhere(prefix: string): { sql: string; params: string[] } {
  return {
    sql: BOUND_KV.map(() => `(${prefix}ns = ? AND ${prefix}key = ?)`).join(' OR '),
    params: BOUND_KV.flatMap(([ns, key]) => [ns, key]),
  };
}

/**
 * Carries the running PC's bound data from `previousFile` (the database that was live before the
 * restore) into `restored`: bound kv rows, secret values by id, the `self` device row, and only
 * push subscriptions that existed there. References to a replaced `self` device fall back to
 * "this PC" (NULL).
 */
export function carryOver(restored: DatabaseSync, previousFile: string): void {
  restored.prepare('ATTACH DATABASE ? AS previous').run(previousFile);
  try {
    const kv = kvWhere('');
    const kvPrevious = kvWhere('p.');
    restored.exec('BEGIN IMMEDIATE');
    try {
      forgetCreditApproval(restored);
      if (creditTable(restored) && creditTable(restored, 'previous')) restored.exec(`
        INSERT INTO main.account_credit_owner (account_id, secret_id, held)
        SELECT account_id, secret_id, 1 FROM previous.account_credit_owner WHERE held = 1
        ON CONFLICT(account_id) DO UPDATE SET secret_id = excluded.secret_id, held = 1`);
      restored.prepare(`DELETE FROM main.kv WHERE ${kv.sql}`).run(...kv.params);
      restored.prepare(`INSERT INTO main.kv (ns, key, value, updated_at) SELECT p.ns, p.key, p.value, p.updated_at FROM previous.kv p WHERE ${kvPrevious.sql}`).run(...kvPrevious.params);
      // Only carry a live decision across an unchanged company key envelope. The runtime
      // still has to open that key and verify the device signature before enabling anything.
      restored.prepare(`DELETE FROM main.kv WHERE ns = ? AND key = ? AND NOT EXISTS (
        SELECT 1 FROM main.kv m JOIN previous.kv p ON m.ns = p.ns AND m.key = p.key AND m.value = p.value
        WHERE m.ns = 'company' AND m.key = 'key')`).run(...RANGE_CONSENT);
      restored.exec(`UPDATE main.secrets SET cipher = (SELECT p.cipher FROM previous.secrets p WHERE p.id = main.secrets.id)
        WHERE cipher IS NULL AND EXISTS (SELECT 1 FROM previous.secrets p WHERE p.id = main.secrets.id AND p.cipher IS NOT NULL)`);
      const replaced = restored.prepare(`SELECT id FROM main.devices WHERE self = 1 AND id NOT IN (SELECT id FROM previous.devices WHERE self = 1)`).all() as Array<{ id: string }>;
      restored.exec('DELETE FROM main.devices WHERE self = 1');
      restored.exec(`INSERT OR REPLACE INTO main.devices (${DEVICE_COLUMNS}) SELECT ${DEVICE_COLUMNS} FROM previous.devices WHERE self = 1`);
      for (const { id } of replaced) {
        restored.prepare('UPDATE main.agents SET device_id = NULL WHERE device_id = ?').run(id);
        restored.prepare('UPDATE main.accounts SET device_id = NULL WHERE device_id = ?').run(id);
      }
      restored.exec('DELETE FROM main.push_subscriptions WHERE endpoint NOT IN (SELECT endpoint FROM previous.push_subscriptions)');
      restored.exec('COMMIT');
    } catch (error) {
      restored.exec('ROLLBACK');
      throw error;
    }
  } finally {
    restored.exec('DETACH DATABASE previous');
  }
}

/**
 * A restore into a folder with no live database (an imported company): drops the backup's PC-bound rows – the bound kv
 * rows, the `self` device row (references to it fall back to "this PC", NULL) and the push subscriptions made for its
 * VAPID key – so this folder's start makes its own identity and keys.
 */
export function forgetBound(restored: DatabaseSync): void {
  const kv = kvWhere('');
  restored.exec('BEGIN IMMEDIATE');
  try {
    forgetCreditApproval(restored);
    restored.prepare(`DELETE FROM kv WHERE ${kv.sql}`).run(...kv.params);
    for (const { id } of restored.prepare('SELECT id FROM devices WHERE self = 1').all() as Array<{ id: string }>) {
      restored.prepare('UPDATE agents SET device_id = NULL WHERE device_id = ?').run(id);
      restored.prepare('UPDATE accounts SET device_id = NULL WHERE device_id = ?').run(id);
    }
    restored.exec('DELETE FROM devices WHERE self = 1');
    restored.exec('DELETE FROM push_subscriptions');
    restored.exec('COMMIT');
  } catch (error) {
    restored.exec('ROLLBACK');
    throw error;
  }
}
