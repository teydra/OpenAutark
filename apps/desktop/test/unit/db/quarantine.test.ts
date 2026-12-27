// Per-table quarantine (db/quarantine.ts, D2 / 2#6 + 2#4): data this version cannot update is never dropped and never
// loops the start. A broken table stays only in the kept copy; every table that fits (fts5 and AUTOINCREMENT ones
// included) comes over; a busy file moves nothing; the Manager gets one task per report and one cleanup task after an
// update from older data (db/quarantine-task.ts, 5B12).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { backupDir, finishPreUpdateCopy, listUpgradeBackups, openDatabase, storedSchema } from '../../../src/runtime/db/upgrade.ts';
import { listQuarantine, quarantineDir, salvage } from '../../../src/runtime/db/quarantine.ts';
import { CLEANUP_SINCE_SCHEMA, endCopyTasks, giveCleanupTask, giveCopyTask, giveQuarantineTasks, type Services } from '../../../src/runtime/db/quarantine-task.ts';

function tempData(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-quarantine-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** Schema-113 data with a chat, its search row, two audit rows – plus a kv table an older bug left without its rules
 *  (a NULL value this schema refuses) and a table this version does not know. */
function brokenProfile(dir: string): string {
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  migrate(db, { until: 113 });
  db.exec(`
    INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_mira', 'Mira', 'm', 'human', 1, 1);
    INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('c1', 'Plan', 'human', 1, 1);
    INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('m1', 'c1', 1, 'human', 'human', 'Angebot für Kunde Weber', 1);
    INSERT INTO messages_fts (message_id, conversation_id, text) VALUES ('m1', 'c1', 'Angebot für Kunde Weber');
    INSERT INTO people_audit (person_id, at, actor, action) VALUES ('p1', 1, 'human', 'created'), ('p1', 2, 'human', 'edited');
    DROP TABLE kv;
    CREATE TABLE kv (ns TEXT, key TEXT, value TEXT, updated_at INTEGER);
    INSERT INTO kv VALUES ('day', 'mark', NULL, 1);
    CREATE TABLE legacy_notes (id INTEGER PRIMARY KEY, text TEXT);
    INSERT INTO legacy_notes (text) VALUES ('kept aside');
  `);
  db.close();
  return file;
}

const failing = (db: Db) => { db.exec('CREATE TABLE broken (x'); };

test('a broken table goes to quarantine, everything else comes over, the start goes on and the next start does not loop', (t) => {
  const dir = tempData(t);
  const file = brokenProfile(dir);
  const db = openDatabase({ file, dataDir: dir, version: '0.3.71', now: () => 10, migrateFn: failing });
  assert.equal(storedSchema(db), SCHEMA_VERSION, 'the app boots at this schema');
  assert.equal(db.get<{ name: string }>(`SELECT name FROM agents WHERE id = 'ag_mira'`)?.name, 'Mira');
  assert.equal(db.get<{ body: string }>(`SELECT body FROM messages WHERE id = 'm1'`)?.body, 'Angebot für Kunde Weber');
  assert.equal(db.get<{ id: string }>(`SELECT message_id AS id FROM messages_fts WHERE messages_fts MATCH 'weber'`)?.id, 'm1', 'the search index came over and answers');
  assert.equal(db.get<{ seq: number }>(`SELECT seq FROM sqlite_sequence WHERE name = 'people_audit'`)?.seq, 2, 'AUTOINCREMENT goes on after the old ids');
  db.run(`INSERT INTO people_audit (person_id, at, actor, action) VALUES ('p1', 3, 'human', 'edited')`);
  assert.equal(db.get<{ id: number }>(`SELECT max(id) AS id FROM people_audit`)?.id, 3);
  assert.equal(db.get<{ n: number }>(`SELECT count(*) AS n FROM kv WHERE ns = 'day'`)?.n, 0, 'the broken rows are not in the live data');
  db.close();

  const [report] = listQuarantine(dir);
  assert.equal(report.reason, 'migration_failed');
  const why = Object.fromEntries(report.quarantined.map((q) => [q.table, q]));
  assert.equal(why.kv?.rows, 1);
  assert.match(why.kv.why, /NOT NULL/i, 'says why the table stayed out');
  assert.equal(why.legacy_notes?.rows, 1);
  assert.match(why.legacy_notes.why, /no such table/);
  assert.ok(report.carried.some((c) => c.table === 'messages_fts' && c.rows === 1));

  const kept = new DatabaseSync(path.join(report.folder, 'workforce.db'), { readOnly: true });
  try {
    assert.equal((kept.prepare(`SELECT count(*) AS n FROM kv WHERE value IS NULL`).get() as { n: number }).n, 1, 'the broken table is kept, not dropped');
    assert.equal((kept.prepare(`SELECT text FROM legacy_notes`).get() as { text: string }).text, 'kept aside');
  } finally { kept.close(); }

  openDatabase({ file, dataDir: dir, version: '0.3.71', now: () => 20 }).close();
  openDatabase({ file, dataDir: dir, version: '0.3.71', now: () => 30 }).close();
  assert.equal(listQuarantine(dir).length, 1, 'no try-again loop: later starts open normally');
});

test('two salvages in the same millisecond keep both copies', (t) => {
  const dir = tempData(t);
  const file = brokenProfile(dir);
  const first = salvage({ file, dataDir: dir, reason: 'migration_failed', detail: 'a', fromSchema: 113, now: () => 1 });
  const second = salvage({ file, dataDir: dir, reason: 'migration_failed', detail: 'b', fromSchema: SCHEMA_VERSION, now: () => 1 });
  assert.notEqual(first.folder, second.folder);
  assert.equal(readdirSync(quarantineDir(dir)).length, 2);
  assert.ok(existsSync(path.join(first.folder, 'workforce.db')) && existsSync(path.join(second.folder, 'workforce.db')));
});

test('a busy file moves nothing: no copy stays behind, the data is untouched and the error reaches the start', (t) => {
  const dir = tempData(t);
  const file = brokenProfile(dir);
  const holder = new DatabaseSync(file);
  holder.exec('BEGIN IMMEDIATE'); // another process writes
  try {
    assert.throws(() => salvage({ file, dataDir: dir, reason: 'migration_failed', detail: 'x', fromSchema: 113 }), /locked|busy/i);
  } finally { holder.exec('ROLLBACK'); holder.close(); }
  assert.equal(existsSync(quarantineDir(dir)), false, 'the copy went with the failed attempt (a live -shm is not copied)');
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal((raw.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string }).value, '113');
    assert.equal((raw.prepare(`SELECT count(*) AS n FROM legacy_notes`).get() as { n: number }).n, 1);
  } finally { raw.close(); }
});

interface Created { clientId: string; input: { title: string; assigneeId?: string; notes?: string; doneWhen?: string } }

interface Kept { id: string; status: string; summary?: string }

function services(dir: string, agents: Array<Record<string, unknown>>): { s: Services; created: Created[]; byClient: Map<string, Kept> } {
  const created: Created[] = [];
  const byClient = new Map<string, Kept>();
  const quiet = () => {};
  const s = {
    paths: { data: dir },
    log: { info: quiet, warn: quiet, error: quiet, debug: quiet },
    org: { list: () => agents },
    tasks: {
      create: (input: Created['input'], options: { clientId: string }) => {
        const known = byClient.get(options.clientId);
        if (known) return known;
        const task = { id: `tk_${byClient.size + 1}`, status: 'open' };
        byClient.set(options.clientId, task);
        created.push({ clientId: options.clientId, input });
        return task;
      },
      list: (filter: { clientIdPrefix: string; status: string[] }) => [...byClient].filter(([key, task]) => key.startsWith(filter.clientIdPrefix) && filter.status.includes(task.status)).map(([, task]) => task),
      finish: (id: string, input: { status: string; summary: string }) => Object.assign([...byClient.values()].find((task) => task.id === id)!, input),
    },
  } as unknown as Services;
  return { s, created, byClient };
}

const mira = { id: 'ag_mira', name: 'Mira', template: 'manager', mode: 'manager', createdAt: 1, updatedAt: 1 };

test('the Manager gets one task per kept report, once there is a Manager; the report remembers it', (t) => {
  const dir = tempData(t);
  const file = brokenProfile(dir);
  openDatabase({ file, dataDir: dir, version: '0.3.71', now: () => 10, migrateFn: failing }).close();
  const agents: Array<Record<string, unknown>> = [];
  const { s, created } = services(dir, agents);
  assert.equal(giveQuarantineTasks(s), 0, 'no Manager yet: it waits');
  assert.equal(listQuarantine(dir)[0].taskId, undefined);
  agents.push(mira);
  assert.equal(giveQuarantineTasks(s), 1);
  assert.equal(giveQuarantineTasks(s), 0, 'once');
  const [report] = listQuarantine(dir);
  assert.equal(report.taskId, 'tk_1');
  assert.deepEqual(created.map((c) => [c.clientId, c.input.assigneeId]), [[`quarantine:${report.id}`, 'ag_mira']]);
});

test('after an update from older data the Manager suggests a new company or a cleanup – once, and only for that update', (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  const old = new Db(file);
  migrate(old, { until: 113 });
  old.close();
  openDatabase({ file, dataDir: dir, version: '0.3.71' }).close();
  const { s, created } = services(dir, [mira]);
  assert.ok(113 < CLEANUP_SINCE_SCHEMA);
  assert.equal(giveCleanupTask(s, '0.3.72'), false, 'another version made no update copy');
  assert.equal(giveCleanupTask(s, '0.3.71'), true);
  giveCleanupTask(s, '0.3.71');
  assert.deepEqual(created.map((c) => c.clientId), [`upgrade:cleanup:${CLEANUP_SINCE_SCHEMA}`], 'one task, however often it is asked');
  assert.match(created[0].input.title, /new company or a cleanup/);

  const fresh = tempData(t);
  openDatabase({ file: path.join(fresh, 'workforce.db'), dataDir: fresh, version: '0.3.71' }).close();
  assert.equal(giveCleanupTask(services(fresh, [mira]).s, '0.3.71'), false, 'a new company has no old history');
});

test('the copy of a large database is still to be made: the cleanup task does not wait for it', async (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  const old = new Db(file);
  migrate(old, { until: 113 });
  old.close();
  const db = openDatabase({ file, dataDir: dir, version: '0.3.71', wholeBytes: 0 });
  try {
    assert.deepEqual(listUpgradeBackups(dir), [], 'held, not copied yet');
    assert.equal(giveCleanupTask(services(dir, [mira]).s, '0.3.71'), true);
    await finishPreUpdateCopy(db);
  } finally { db.close(); }
});

test('a safety copy that keeps failing gives the Manager one task with the room it needs', () => {
  const copy = { id: '0.9.0-s113', folder: 'D:/data/backups/pre-upgrade', needMb: 2123, error: 'not enough free disk space (about 2123 MB needed, 40 MB free)' };
  assert.equal(giveCopyTask(services('D:/data', []).s, copy), false, 'no Manager yet: the next failed try asks again');
  const { s, created } = services('D:/data', [mira]);
  assert.equal(giveCopyTask(s, copy), true);
  giveCopyTask(s, copy);
  assert.deepEqual(created.map((c) => [c.clientId, c.input.assigneeId]), [['upgrade:copy:0.9.0-s113', 'ag_mira']], 'one task, however often it fails');
  for (const part of ['2123 MB', copy.folder, '0.9.0-s113.json', 'workforce.db-wal']) assert.ok(created[0].input.notes?.includes(part), part);
  assert.equal(created[0].input.doneWhen, `0.9.0-s113.json stands in ${copy.folder}.`);
  assert.match(String(created[0].input.notes), /do not restart Autark/, 'without the room the next start stops');
});

test('the task of a safety copy ends by itself: done once the copy is there, dropped when none can be made any more', async (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  const old = new Db(file);
  migrate(old, { until: 113 });
  old.close();
  const { s, byClient } = services(dir, [mira]);
  const ended = () => [...byClient].map(([key, task]) => [key, task.status]);
  const db = openDatabase({ file, dataDir: dir, version: '0.3.71', wholeBytes: 0 });
  try {
    giveCopyTask(s, { id: '0.3.71-s113', folder: backupDir(dir), needMb: 10, error: 'no room' });
    endCopyTasks(s);
    assert.deepEqual(ended(), [['upgrade:copy:0.3.71-s113', 'open']], 'still to be made');
    await finishPreUpdateCopy(db, undefined, () => { endCopyTasks(s); });
    assert.deepEqual(ended(), [['upgrade:copy:0.3.71-s113', 'done']]);
  } finally { db.close(); }

  const lost = tempData(t);
  const gone = services(lost, [mira]);
  gone.s.tasks.create({ title: 'Another task' } as never, { clientId: 'quarantine:x' });
  giveCopyTask(gone.s, { id: '0.3.71-s113', folder: backupDir(lost), needMb: 10, error: 'no room' });
  mkdirSync(backupDir(lost), { recursive: true });
  const note = path.join(backupDir(lost), '0.3.71-s113.pending');
  writeFileSync(note, JSON.stringify({ info: { id: '0.3.71-s113', appVersion: '0.3.71', schema: 113, createdAt: 1, bytes: 1 }, old: { schema: 113, mark: 1, size: 1 } }));
  endCopyTasks(gone.s);
  assert.deepEqual([...gone.byClient.values()].map((task) => task.status), ['open', 'open'], 'its note is there: it is still tried');
  rmSync(note);
  endCopyTasks(gone.s);
  assert.deepEqual([...gone.byClient.values()].map((task) => task.status), ['open', 'dropped'], 'only the copy\'s own task');
});
