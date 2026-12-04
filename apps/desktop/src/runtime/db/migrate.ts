// Schema migrations: ordered, forward-only, each in its own transaction.
// The list starts at the baseline (113, round Schlank 26.11.2026): a new database gets the schema the chain 001–113 left
// behind in one step, then the migrations above it. Data below the baseline (written before 0.3.18) is refused with the
// release that updates it and where to get it (olderData): that release carries the old chain and the one-time
// conversions of the rounds up to 0.3.18 – the data updates there first and then here. db/upgrade.ts refuses it before
// anything is copied or changed; migrate() refuses it too, since no step of its list fits. Data still in the folder of
// the product's old name gets the release that moves it (olderFolder), before an empty database here would bar that move.
// An entry is SQL, or a `run(db)` step for one that must read the schema first.
// `foreignKeysOff` (B-054): a table rebuild runs with foreign keys OFF – the pragma is a no-op inside a transaction, so it
// is set before it – and must leave no new foreign_key_check row.
// Owns: the migration list, the `meta.schema` version, the oldest data this app updates and that runner flag. Never: data
// imports or one-time conversions of rows (bridges, runtime/bridge/*).

import type { Db } from './database.ts';
import { sql as baseline } from './migrations/113-baseline.ts';
import { sql as managedPaths } from './migrations/114-managed-paths.ts';
import { sql as splitPick } from './migrations/115-split-pick.ts';
import { sql as calendarMeeting } from './migrations/116-calendar-meeting.ts';
import { sql as tasksOutOfChats } from './migrations/117-tasks-out-of-chats.ts';
import { sql as stateWithoutQuirks } from './migrations/118-state-without-quirks.ts';
import { sql as threadsToSubChats } from './migrations/119-threads-to-sub-chats.ts';
import { sql as numbers } from './migrations/120-numbers.ts';
import { run as numbersConvert } from './migrations/121-numbers-convert.ts';
import { sql as syncUnits } from './migrations/122-sync-units.ts';
import { sql as syncCursorsGone } from './migrations/123-sync-cursors-gone.ts';
import { sql as recordCursorsGone } from './migrations/124-record-cursors-gone.ts';
import { sql as syncUnitsOrder } from './migrations/125-sync-units-order.ts';
import { run as oneCompany, sql as oneCompanyColumns } from './migrations/127-one-company.ts';
import { sql as checkIn } from './migrations/128-check-in.ts';

/**
 * Versions are applied in list order: keep the list in ascending version order and never edit a
 * shipped entry. Only the highest applied version is recorded (`meta.schema`), and a listed version
 * at or below a profile's recorded one is never applied there – so a new migration always takes a
 * number above the highest one used so far (128 now).
 */
export interface Migration {
  version: number;
  name: string;
  sql?: string;
  /** Runs after `sql`, in the same transaction. */
  run?: (db: Db) => void;
  /** Table rebuilds: foreign keys OFF around the transaction (else a DROP cascades), checked before COMMIT. */
  foreignKeysOff?: boolean;
}

/** The baseline's version: the first step of the list (a new database starts here) and the oldest data this app updates (see the header). */
export const BASELINE = 113;
/** The release that updates data from any older schema (it carries the chain 001–114 and the one-time conversions up to 0.3.18). */
export const OLD_CHAIN_RELEASE = '0.3.20';
/** Where a release is (the releases the updater reads, main/updates/release.ts RELEASE_URL). */
const releaseUrl = (version: string): string => `https://github.com/teydra/OpenAutark/releases/tag/v${version}`;
export const OLD_CHAIN_URL = releaseUrl(OLD_CHAIN_RELEASE);

/** Why data below the baseline is not updated here, and what updates it. */
export function olderData(schema: number): string {
  return `This data is from an older Autark (schema ${schema}). Install Autark ${OLD_CHAIN_RELEASE} first (${OLD_CHAIN_URL}) and start it once – it updates the data – then this version opens it.`;
}

/** The data folder of the product's old name. Releases up to 0.3.17 moved it to "Autark" once – only while "Autark" held no database yet. */
export const OLD_FOLDER = 'Proactive Agent Workforce';
/** The release named for that move (0.3.18 to 0.3.20 name it too); the data it leaves is what OLD_CHAIN_RELEASE updates. */
const FOLDER_RELEASE = '0.3.14';

/** Why a data folder that never moved from the old name is not opened here (db/upgrade.ts), and what moves it. */
export function olderFolder(): string {
  return `Your data is still in the folder of the old name "${OLD_FOLDER}". Install Autark ${FOLDER_RELEASE} first (${releaseUrl(FOLDER_RELEASE)}) and start it once – it moves the data – then Autark ${OLD_CHAIN_RELEASE} the same way; then this version opens it.`;
}

const MIGRATIONS: Migration[] = [
  { version: BASELINE, name: 'baseline', sql: baseline }, // Schlank 26.11.2026: the schema of 001–113 in one step (migrations/113-baseline.ts)
  { version: 114, name: 'managed-paths', sql: managedPaths }, // 0.3.19 masked engine shell: managed_paths (where Autark left a native session, this PC only), catalog_epoch
  { version: 115, name: 'split-pick', sql: splitPick }, // 29.11.2026: splits.pick – what a fork part's copy of the record starts without
  { version: 116, name: 'calendar-meeting', sql: calendarMeeting }, // 29.11.2026 every kind of calendar: calendar_events.meeting (place, join link, people, the person's answer)
  { version: 117, name: 'tasks-out-of-chats', sql: tasksOutOfChats }, // 30.11.2026 rebuild tasks P2: the hand-over chat becomes the origin, its space the task's own, cards stay history
  { version: 118, name: 'state-without-quirks', sql: stateWithoutQuirks }, // 30.11.2026 rebuild tasks P8: a pause is a wait on 'paused', the PC's ring mark becomes the rows' ledger.ringedAt and goes
  { version: 119, name: 'threads-to-sub-chats', sql: threadsToSubChats }, // 30.11.2026 rebuild tasks P6: message threads go – each becomes a plain sub-chat (anchorId dropped); tasks_message indexes block to-dos by their message
  { version: 120, name: 'numbers', sql: numbers }, // identity-sync P4 30.11.2026: users list, device numbers, this device's stamp counters (runtime/numbers)
  { version: 121, name: 'numbers-convert', run: numbersConvert }, // identity-sync P4: the existing users and devices get their numbers (runtime/numbers/ensure.ts)
  { version: 122, name: 'sync-units', sql: syncUnits }, // identity-sync P6a: the version-vector sync's unit index and vectors (devices/sync)
  { version: 123, name: 'sync-cursors-gone', sql: syncCursorsGone }, // identity-sync P6: the old catch-ups' stamps, cursors and held push subscriptions go
  { version: 124, name: 'record-cursors-gone', sql: recordCursorsGone }, // identity-sync P6c: the old record sync's cursors, owed rows and settled marks go
  { version: 125, name: 'sync-units-order', sql: syncUnitsOrder }, // identity-sync P6: the unit index in change order (a link-up's pages), the unused (src, c) index goes
  { version: 127, name: 'one-company', sql: oneCompanyColumns, run: oneCompany }, // one company 02.12.2026: users.facts (names where the record lives elsewhere), token-only browsers and person phones in the devices list
  { version: 128, name: 'check-in', sql: checkIn }, // 04.12.2026: the check-in's wakes of its earlier source and the library's voter id go
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/**
 * `until` (tests): stop after that version, to build the schema an older app left behind (the baseline at least).
 * `more` (tests): steps after the list – the runner's `run` and `foreignKeysOff` paths have no listed step right now.
 */
export function migrate(db: Db, options: { until?: number; more?: Migration[] } = {}): { from: number; to: number } {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;');
  const row = db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`);
  const from = row ? Number(row.value) : 0;
  if (from > SCHEMA_VERSION) {
    throw new Error(`Database schema ${from} is newer than this app (${SCHEMA_VERSION}). Update the app.`);
  }
  if (from > 0 && from < BASELINE) throw new Error(olderData(from));
  for (const migration of options.more ? [...MIGRATIONS, ...options.more] : MIGRATIONS) {
    if (migration.version <= from) continue;
    if (options.until !== undefined && migration.version > options.until) break;
    if (migration.foreignKeysOff) withForeignKeysOff(db, () => apply(db, migration));
    else apply(db, migration);
  }
  return { from, to: SCHEMA_VERSION };
}

function apply(db: Db, migration: Migration): void {
  db.tx(() => {
    // A rebuild must not add a dangling reference; ones the profile already had (checked before) do not block it.
    const known = migration.foreignKeysOff ? new Set(violations(db)) : undefined;
    if (migration.sql) db.exec(migration.sql);
    migration.run?.(db);
    if (known) {
      const added = violations(db).filter((row) => !known.has(row));
      if (added.length) throw new Error(`Migration ${migration.version} left ${added.length} broken references (first: ${added[0]}).`);
    }
    db.run(`INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [String(migration.version)]);
  });
}

/** `PRAGMA foreign_keys` only takes effect outside a transaction: OFF before it, back ON in any case. */
function withForeignKeysOff(db: Db, fn: () => void): void {
  const wasOn = Number(db.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys ?? 0) === 1;
  db.exec('PRAGMA foreign_keys = OFF');
  try { fn(); } finally { if (wasOn) db.exec('PRAGMA foreign_keys = ON'); }
}

/** foreign_key_check rows as stable keys (table, rowid, parent, constraint). */
function violations(db: Db): string[] {
  return db.all<{ table: string; rowid: number | null; parent: string; fkid: number }>('PRAGMA foreign_key_check')
    .map((row) => `${row.table}#${row.rowid ?? ''}->${row.parent}/${row.fkid}`);
}
