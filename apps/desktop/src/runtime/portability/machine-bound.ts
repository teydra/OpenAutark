// Data bound to one PC: values encrypted with this PC's OS key (secret values, the device
// identity, the web-push VAPID key), the `self` device row
// and the push subscriptions made for that VAPID key; and the person's signature for Full Autark (19.12.2026), which counts
// for this PC and company alone: a backup never switches it on.
// Owns: carrying the running PC's own rows into a freshly restored database (so a restore on the same PC keeps
// working secrets and pairings and a restore on a new PC keeps the new PC's identity), and (16.11.2026) dropping them
// where nothing was live before – a company imported into a new folder (portability/company.ts) makes its own at its
// start, as a new PC does: each folder has a key of its own, so the backup's identity could not be read there. A backup opened
// beside its original (24.12.2026, portability/new-company.ts) also loses what would let it act as that one: detachCopy.
// Never: decrypts anything or touches account homes.

import type { DatabaseSync } from 'node:sqlite';
import type { RestoreStatus } from '../../shared/model/restore.ts';

/** kv rows with a ciphertext of the OS key (devices/identity.ts, pwa/vapid.ts), and the signature (security/full-autark.ts). */
export const BOUND_KV: ReadonlyArray<readonly [ns: string, key: string]> = [
  ['device', 'identity'],
  ['device', 'identity-before-recovery'],
  ['pwa', 'vapid'],
  ['pwa', 'vapid-before-recovery'],
  ['full_autark', 'signed'],
];

/**
 * kv namespaces of this PC alone: the person's word for each of their PCs and what those offered (remote/plan-offers.ts), and
 * their Accepts here for devices of their own (remote/profile-pc.ts).
 */
export const BOUND_NAMESPACES: readonly string[] = ['accounts.person', 'plan-pc', 'plan-pc.asked', 'plan-pc.heard', 'plan-pc.told', 'profile-pc', 'profile-phone'];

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
    sql: [...BOUND_KV.map(() => `(${prefix}ns = ? AND ${prefix}key = ?)`), ...BOUND_NAMESPACES.map(() => `${prefix}ns = ?`)].join(' OR '),
    params: [...BOUND_KV.flatMap(([ns, key]) => [ns, key]), ...BOUND_NAMESPACES],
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
 * A restored database gets a new sync list id (16.12.2026, Syncthing's "reset index → new index ID"): it keeps the
 * backup's lower `seq`, so a phone or PC that read further would ask "after N" and silently miss the lines written
 * since. Without the id, feed.ts `epoch()` makes a new one at the next start and every device reads the list once from 0.
 */
export function newSyncFeed(restored: DatabaseSync): void {
  restored.prepare("DELETE FROM kv WHERE ns = 'sync.feed' AND key = 'epoch'").run();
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

/**
 * kv namespaces that make a company this very one to others: its key and membership, its links to PCs, phones and shared
 * folders with their transport state, and work that runs elsewhere under its name (cloud jobs, background commands, split
 * worktrees). sync.own and sync.origin stay: they only say which rows are another company's.
 */
const LINK_NAMESPACES: readonly string[] = [
  'company', 'company.employer', 'member-welcome', 'remote.invites', 'device', 'device-marks', 'pane.shares', 'calls', 'http',
  'folders.link', 'folders.member', 'folders.note', 'folders.state', 'folders.again', 'move.note', 'move.handover', 'move.marks',
  'cloud.jobs', 'cloud.jobs.owed', 'cloud.machines', 'shell.background', 'split.command', 'split_worktrees',
  'sync.browser', 'sync.feed', 'sync.files', 'sync.looked', 'sync.has', 'sync.home', 'sync.home.folder', 'sync.home.word', 'sync.home.told',
  'sync.homes', 'sync.pos', 'sync.push', 'sync.ring', 'sync.vapid', 'sync.roster', 'sync.sent', 'sync.tabs',
  'plugin-orders', 'plugin-orders-from', 'plugin-orders-done', 'plugin-orders-met', 'plugin-orders-paused', 'plugin-orders-asked', 'plugin-reports',
];
/** Tables whose rows belong to the original's connections: its tokens, shared folders, CLI sessions and the paths it manages. */
const LINK_TABLES: readonly string[] = ['tokens', 'push_subscriptions', 'folder_files', 'engine_sessions', 'managed_paths'];
/** Columns that name a device; NULL = "this PC". */
const DEVICE_REFERENCES: ReadonlyArray<readonly [table: string, column: string]> = [
  ['agents', 'device_id'], ['accounts', 'device_id'], ['runs', 'device_id'], ['calendar_sources', 'pc_device_id'],
];

/**
 * A backup opened as a company of its own while the original may still run (portability/new-company.ts): beside forgetBound
 * it drops every secret value (they were encrypted for the original's folder; the entries stay, to be filled in again) and
 * every link, so the copy never syncs into the original or answers for it. Linked devices stay as removed rows, because
 * their numbers are part of row ids (numbers/) and must not be given out twice. An older backup may lack a table or column.
 * Returns how much of that the person sets up again (the entries' count, never a value).
 */
export function detachCopy(restored: DatabaseSync, now: number): NonNullable<NonNullable<RestoreStatus['last']>['reentry']> {
  const columns = (table: string) => new Set((restored.prepare('SELECT name FROM pragma_table_info(?)').all(table) as Array<{ name: string }>).map(({ name }) => name));
  const count = (sql: string) => Number((restored.prepare(sql).get() as { n: number | null }).n ?? 0);
  const homes = columns('agents').has('homes');
  const reentry = {
    accounts: 0, // the CLIs' sign-ins belong to the PC, a key is a secret
    secrets: count('SELECT COUNT(*) AS n FROM secrets WHERE cipher IS NOT NULL'),
    devices: count("SELECT COUNT(*) AS n FROM devices WHERE self = 0 AND status <> 'revoked'"),
    homes: homes ? count('SELECT SUM(json_array_length(homes)) AS n FROM agents') : 0,
  };
  forgetBound(restored);
  restored.exec('BEGIN IMMEDIATE');
  try {
    restored.exec('UPDATE secrets SET cipher = NULL');
    const drop = restored.prepare('DELETE FROM kv WHERE ns = ?');
    for (const ns of LINK_NAMESPACES) drop.run(ns);
    for (const table of LINK_TABLES) if (columns(table).size) restored.exec(`DELETE FROM ${table}`);
    for (const [table, column] of DEVICE_REFERENCES) if (columns(table).has(column)) restored.exec(`UPDATE ${table} SET ${column} = NULL WHERE ${column} IS NOT NULL`);
    if (homes) restored.exec("UPDATE agents SET homes = '[]'");
    restored.prepare("UPDATE devices SET status = 'revoked', addresses = '[]', revoked_at = COALESCE(revoked_at, ?)").run(now);
    restored.exec('COMMIT');
    return reentry;
  } catch (error) {
    restored.exec('ROLLBACK');
    throw error;
  }
}
