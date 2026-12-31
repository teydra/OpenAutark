// Schema migrations: ordered, forward-only, each in its own transaction.
// A new database starts at the 113 baseline (v0.3.18) and takes the same steps above it as existing data. The
// incremental chain from 0.3.3 to 113 went 20.12.2026 (5B11): migrate() refuses data below the floor, and db/upgrade.ts
// carries such data table by table with the old file kept in quarantine. db/upgrade.ts backs up the old database
// before any migration.
// An entry is SQL, or a `run(db)` step for one that must read the schema first.
// `foreignKeysOff` (B-054): a table rebuild runs with foreign keys OFF – the pragma is a no-op inside a transaction, so it
// is set before it – and must leave no new foreign_key_check row.
// Owns: the migration list, the `meta.schema` version, the oldest data this app updates and that runner flag. Never: data
// imports or one-time conversions of rows (runtime/bridge/*).

import { MIN_UPGRADE_SCHEMA, OLD_FOLDER } from '../../shared/model/old-profile.ts';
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
import { sql as accountHold } from './migrations/129-account-hold.ts';
import { sql as accountPlanVoice } from './migrations/130-account-plan-voice.ts';
import { run as personOwnerNull } from './migrations/131-person-owner-null.ts';
import { sql as accountCheckMessage } from './migrations/132-account-check-message.ts';
import { sql as scheduleRuns } from './migrations/133-schedule-runs.ts';
import { sql as planVoiceOn } from './migrations/134-plan-voice-on.ts';
import { sql as agentLook } from './migrations/135-agent-look.ts';
import { sql as creditOwner } from './migrations/137-credit-owner.ts';
import { sql as syncUnitsLogical } from './migrations/138-sync-units-logical.ts';
import { sql as splitNotify } from './migrations/143-split-notify.ts';
import { sql as pendingDeliveries } from './migrations/144-pending-deliveries.ts';
import { sql as taskPlanGone } from './migrations/145-task-plan-gone.ts';
import { sql as bridgesGone } from './migrations/146-bridges-gone.ts';
import { sql as searchHistory } from './migrations/147-search-history.ts';
import { sql as folderFiles } from './migrations/148-folder-files.ts';
import { sql as folderFilesGone } from './migrations/149-folder-files-gone.ts';
import { sql as readDevice } from './migrations/150-read-device.ts';
import { sql as deviceSecurity } from './migrations/151-device-security.ts';
import { sql as deviceSecurityAt } from './migrations/152-device-security-at.ts';
import { sql as folderFilesAgain } from './migrations/153-folder-files-again.ts';
import { sql as accountPersonKey } from './migrations/154-account-person-key.ts';
import { sql as accountTone } from './migrations/155-account-tone.ts';
import { sql as accountKeyCount } from './migrations/156-account-key-count.ts';
import { sql as pendingEffects } from './migrations/157-pending-effects.ts';
import { sql as chatRef } from './migrations/159-chat-ref.ts';
import { sql as planOnlyFor } from './migrations/158-plan-only-for.ts';
import { sql as toolOutputs } from './migrations/160-tool-outputs.ts';
import { sql as spendTask } from './migrations/161-spend-task.ts';
import { sql as planReserve } from './migrations/162-plan-reserve.ts';
import { sql as agentStop } from './migrations/163-agent-stop.ts';
import { sql as feed } from './migrations/142-feed.ts';
import { sql as runInitiator } from './migrations/139-run-initiator.ts';
import { sql as runInitiatorSource } from './migrations/140-run-initiator-source.ts';
import { sql as initiatorInsertions } from './migrations/141-initiator-insertions.ts';

/**
 * Versions are applied in list order: keep the list in ascending version order and never edit a
 * shipped entry. Only the highest applied version is recorded (`meta.schema`), and a listed version
 * at or below a profile's recorded one is never applied there – so a new migration always takes a
 * number above the highest one used so far.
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

/** The compact baseline used only for a fresh database. */
export const BASELINE = 113;
/** The baseline is also the oldest data this app updates step by step (shared/model/old-profile.ts). */
export { MIN_UPGRADE_SCHEMA, OLD_FOLDER };
const SAVE_ORIGINAL = 'Do not delete or overwrite the original data. Back up the entire data folder before trying to recover it.';

/** Why data below the supported floor is not updated here. */
export function olderData(schema: number): string {
  return `This data is from an older Autark (schema ${schema}). This version cannot open it. ${SAVE_ORIGINAL}`;
}

/** Why a data folder that never moved from the old name is not opened here. */
export function olderFolder(): string {
  return `Your data is still in a folder from an older version of Autark. This version cannot open it there. ${SAVE_ORIGINAL}`;
}

const FRESH: Migration = { version: BASELINE, name: 'baseline', sql: baseline };
const AFTER_BASELINE: Migration[] = [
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
  { version: 129, name: 'account-hold', sql: accountHold }, // 06.12.2026: accounts.hold – why an account switched itself off (a payment problem)
  { version: 130, name: 'account-plan-voice', sql: accountPlanVoice }, // 07.12.2026 calls P4b: accounts.plan_voice – "Live voice with my ChatGPT plan"
  { version: 131, name: 'person-owner-null', run: personOwnerNull }, // 07.12.2026: the person as task owner has one stored form (no id)
  { version: 132, name: 'account-check-message', sql: accountCheckMessage }, // 07.12.2026: accounts.check_message – why an account's check fails on this PC
  { version: 133, name: 'schedule-runs', sql: scheduleRuns },
  { version: 134, name: 'plan-voice-on', sql: planVoiceOn }, // 09.12.2026 the person's word: the ChatGPT plan voice is on by default; an off stays off
  { version: 135, name: 'agent-look', sql: agentLook }, // 09.12.2026 faces & voices: agents.look – the agent's own look line
  { version: 137, name: 'credit-owner', sql: creditOwner },
  { version: 138, name: 'sync-units-logical', sql: syncUnitsLogical }, // 23.1.110: sync_units.l – a version's logical time (sync/apply.ts newer)
  { version: 139, name: 'run-initiator', sql: runInitiator },
  { version: 140, name: 'run-initiator-source', sql: runInitiatorSource },
  { version: 141, name: 'initiator-insertions', sql: initiatorInsertions },
  { version: 142, name: 'feed', sql: feed }, // the sync is one change list per device (devices/sync/feed.ts)
  { version: 143, name: 'split-notify', sql: splitNotify },
  { version: 144, name: 'pending-deliveries', sql: pendingDeliveries },
  { version: 145, name: 'task-plan-gone', sql: taskPlanGone },
  { version: 146, name: 'bridges-gone', sql: bridgesGone },
  { version: 147, name: 'search-history', sql: searchHistory },
  { version: 148, name: 'folder-files', sql: folderFiles },
  { version: 149, name: 'folder-files-gone', sql: folderFilesGone }, // 20.12.2026: taken out by mistake, back in 153
  { version: 150, name: 'read-device', sql: readDevice }, // 21.12.2026: the device a person read on, for "read 1.5" (context/read-receipts.ts)
  { version: 151, name: 'device-security', sql: deviceSecurity }, // 21.12.2026 (2.1.83): a PC's security on its devices row (security/pc-security.ts)
  { version: 152, name: 'device-security-at', sql: deviceSecurityAt }, // 22.12.2026: when a CEO set it (devices/sync/kinds/numbers.ts)
  { version: 153, name: 'folder-files-again', sql: folderFilesAgain }, // 22.12.2026 (2.1.121): the synced folders are back (devices/folders)
  { version: 154, name: 'account-person-key', sql: accountPersonKey }, // 22.12.2026 (2.1.112): whose key it is; since 31.12.2026 only linked PCs on an older version read it
  { version: 155, name: 'account-tone', sql: accountTone }, // 22.12.2026 (2.1.118): a login's own colour; unused since 26.12.2026 (one colour per provider), the column stays
  { version: 156, name: 'account-key-count', sql: accountKeyCount }, // 22.12.2026 (3.1.42): which key the mark and the yes are for (accounts/new-key.ts keyWord)
  { version: 157, name: 'pending-effects', sql: pendingEffects }, // 23.12.2026 (3.1.8): the start finds open effects without reading all of run_items (156 is 3.1.42's)
  { version: 158, name: 'plan-only-for', sql: planOnlyFor }, // 24.12.2026 (5.1.25): whose alone a plan login is among several CEOs (accounts/only-me.ts)
  { version: 159, name: 'chat-ref', sql: chatRef }, // Keep pending work with its chat when numbers move.
  { version: 160, name: 'tool-outputs', sql: toolOutputs }, // 24.12.2026 (16.1.16): which stored files are tool outputs (files/tool-outputs.ts)
  { version: 161, name: 'spend-task', sql: spendTask }, // 28.12.2026: the task a purchase was booked for (spend/ledger.ts)
  { version: 162, name: 'plan-reserve', sql: planReserve }, // 29.12.2026: the share of a plan's week kept for the person (shared/model/plan-reserve.ts)
  { version: 163, name: 'agent-stop', sql: agentStop }, // 29.12.2026: a person's Stop of all work of an agent (agents/team-stop.ts)
];

export const SCHEMA_VERSION = AFTER_BASELINE[AFTER_BASELINE.length - 1].version;

/**
 * `until` (tests): stop after that version, to build the schema an older app left behind (the baseline at least).
 * `more` (tests): steps after the list, to test the runner.
 */
export function migrate(db: Db, options: { until?: number; more?: Migration[] } = {}): { from: number; to: number } {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;');
  const row = db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`);
  const from = row ? Number(row.value) : 0;
  if (from > SCHEMA_VERSION) {
    throw new Error(`Database schema ${from} is newer than this app (${SCHEMA_VERSION}). Update the app.`);
  }
  if (from > 0 && from < MIN_UPGRADE_SCHEMA) throw new Error(olderData(from));
  const prefix = from === 0 ? [FRESH] : [];
  for (const migration of [...prefix, ...AFTER_BASELINE, ...(options.more ?? [])]) {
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
