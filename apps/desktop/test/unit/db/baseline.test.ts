// The baseline (db/migrations/113-baseline.ts, round Schlank 26.11.2026): it is pinned to the schema the old chain
// 001–113 left behind (the fingerprint was proved once against that chain, with every table's columns, keys, indexes and
// rows); a new database takes it and every migration above it once; data below the supported floor is refused by migrate()
// with a backup-first message, and the start carries what fits into this schema with the old file kept in quarantine (D2); a
// first start in "Autark" while the old name's folder still holds the data starts fresh and notes that folder once; the
// streaming rows' index serves its reads; the split tables keep their keys; a table rebuild step (foreignKeysOff, through
// migrate()'s `more` with a deliberately broken step) that leaves a broken reference rolls back and turns foreign keys on again.
// Owns: these checks. Never: the steps above 113 (their own tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { BASELINE, MIN_UPGRADE_SCHEMA, migrate, OLD_FOLDER, olderData, SCHEMA_VERSION, type Migration } from '../../../src/runtime/db/migrate.ts';
import { listUpgradeBackups, openDatabase, storedSchema, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { listQuarantine } from '../../../src/runtime/db/quarantine.ts';

const T = 1_700_000_000_000;
/** sqlite_master at 113 through the chain 001–113 (66 table rows with the FTS5 shadow tables, 89 indexes, 2 triggers). */
const CHAIN_113 = '29a63abd9fe1a10c';

const master = (db: Db) => db.all<{ type: string; name: string; tbl_name: string; sql: string | null }>('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name');
const fingerprint = (db: Db) => createHash('sha256').update(JSON.stringify(master(db))).digest('hex').slice(0, 16);
const schema = (db: Db) => Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value ?? 0);

test('the baseline is the schema the chain 001–113 left behind', () => {
  const db = new Db(':memory:');
  assert.deepEqual(migrate(db, { until: BASELINE }), { from: 0, to: SCHEMA_VERSION });
  assert.equal(schema(db), BASELINE);
  assert.equal(fingerprint(db), CHAIN_113, 'a schema change is a new migration above the highest number, never an edit of the baseline');
  assert.deepEqual(db.all<{ key: string }>('SELECT key FROM meta').map((row) => row.key), ['schema'], 'no data rows besides the version');
  assert.deepEqual(db.all('SELECT n FROM context_seq').map((row) => ({ ...row })), [{ n: 0 }], 'the counter row the chain left');
});

test('a new database takes the baseline and every migration above it, once', () => {
  const db = new Db(':memory:');
  assert.deepEqual(migrate(db), { from: 0, to: SCHEMA_VERSION });
  assert.equal(schema(db), SCHEMA_VERSION);
  assert.deepEqual(migrate(db), { from: SCHEMA_VERSION, to: SCHEMA_VERSION });
  const stepwise = new Db(':memory:');
  migrate(stepwise, { until: BASELINE });
  assert.deepEqual(migrate(stepwise), { from: BASELINE, to: SCHEMA_VERSION }, 'a profile at the baseline goes through the rest');
  assert.deepEqual(master(stepwise), master(db));
});

test('schema 90 repair guidance preserves the original and does not recommend an installer', () => {
  const hint = olderData(90);
  assert.match(hint, /schema 90/);
  assert.match(hint, /Do not delete or overwrite the original data/);
  assert.match(hint, /Back up the entire data folder/);
  assert.doesNotMatch(hint, /install|https?:|0\.3\.(14|20)/i);
});

test('data from below the supported floor: migrate() refuses it; the start carries what fits into this schema and keeps the old file whole in quarantine (D2)', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-baseline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.equal(BASELINE, 113);
  const below = MIN_UPGRADE_SCHEMA - 1;
  const file = path.join(dir, 'workforce.db');
  const old = new Db(file);
  old.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT; INSERT INTO meta VALUES ('schema', '${below}');
            CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL); INSERT INTO agents VALUES ('ag_1', 'Mira');`);
  const text = new RegExp(`older Autark \\(schema ${below}\\).*Do not delete or overwrite the original data.*Back up the entire data folder`);
  assert.throws(() => migrate(old), text);
  assert.equal(schema(old), below);
  old.close();

  assert.equal(upgradePending(file), false, 'no update notice: nothing migrates step by step');
  const opened = openDatabase({ file, dataDir: dir, version: '0.3.71' });
  try { assert.equal(storedSchema(opened), SCHEMA_VERSION, 'the start goes on at this schema'); } finally { opened.close(); }
  assert.deepEqual(listUpgradeBackups(dir), [], 'no pre-update copy: the quarantine holds the old file');
  const [report] = listQuarantine(dir);
  assert.deepEqual([report.reason, report.fromSchema], ['schema_older', below]);
  assert.match(report.detail, text);
  assert.ok(report.quarantined.some((q) => q.table === 'agents' && q.rows === 1), 'rows that do not fit this schema stay in quarantine, counted');
  const kept = new Db(path.join(report.folder, 'workforce.db'));
  try {
    assert.equal(storedSchema(kept), below, 'the old file untouched');
    assert.equal(kept.get<{ name: string }>(`SELECT name FROM agents WHERE id = 'ag_1'`)?.name, 'Mira');
  } finally { kept.close(); }
  openDatabase({ file, dataDir: dir, version: '0.3.71' }).close();
  assert.equal(listQuarantine(dir).length, 1, 'the next start opens normally');

  const ok = path.join(dir, 'ok.db');
  const at = new Db(ok);
  migrate(at, { until: BASELINE });
  at.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('system', 'version', '"0.3.18"', ?)`, [T]);
  at.close();
  assert.equal(upgradePending(ok), BASELINE < SCHEMA_VERSION, 'data at the compact baseline updates');
  const up = openDatabase({ file: ok, dataDir: dir, version: '0.3.71' });
  try { assert.equal(storedSchema(up), SCHEMA_VERSION); } finally { up.close(); }
});

test('a first start in "Autark" while the old name\'s folder still holds the data starts fresh beside it, leaves that folder untouched and notes it once', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-unmoved-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const data = path.join(dir, 'Autark');
  for (const folder of [data, path.join(dir, OLD_FOLDER), path.join(dir, 'Test profile')]) mkdirSync(folder);
  const oldFile = path.join(dir, OLD_FOLDER, 'workforce.db');
  const old = new Db(oldFile);
  old.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT; INSERT INTO meta VALUES ('schema', '55');`);
  old.close();
  const before = readFileSync(oldFile);
  const file = path.join(data, 'workforce.db');
  const opened = openDatabase({ file, dataDir: data, version: '0.3.71' });
  try { assert.equal(storedSchema(opened), SCHEMA_VERSION, 'a fresh start'); } finally { opened.close(); }
  assert.deepEqual(readFileSync(oldFile), before, 'the old folder is not touched');
  const reports = listQuarantine(data);
  assert.deepEqual(reports.map((r) => [r.reason, r.source]), [['legacy_folder', path.join(dir, OLD_FOLDER)]], 'the Manager gets one report naming it');
  openDatabase({ file, dataDir: data, version: '0.3.71' }).close();
  assert.equal(listQuarantine(data).length, 1, 'noted once');
  const other = path.join(dir, 'Test profile');
  openDatabase({ file: path.join(other, 'workforce.db'), dataDir: other, version: '0.3.71' }).close(); // another folder: no note
  assert.deepEqual(listQuarantine(other), []);
});

test('the streaming rows\' index serves the live-row and reconcile reads', () => {
  const db = new Db(':memory:');
  migrate(db);
  const plan = (sql: string, params: string[] = []) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params).map((row) => row.detail).join(' | ');
  const live = plan(`SELECT id FROM messages WHERE conversation_id IN (SELECT value FROM json_each(?)) AND state = 'streaming' AND author_kind = 'agent' AND run_id IS NOT NULL ORDER BY seq`, ['["c1","c2"]']);
  assert.match(live, /messages_streaming/, live);
  const reconcile = plan(`SELECT * FROM messages WHERE state = 'streaming' AND (run_id IS NULL OR run_id IN (SELECT id FROM runs))`);
  assert.match(reconcile, /messages_streaming/, reconcile);
});

test('history lookups skip unrelated journal rows after upgrading an existing database', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 146 });
  migrate(db);
  const plan = (sql: string) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).map(row => row.detail).join(' | ');
  assert.match(plan("SELECT data FROM run_items WHERE run_id = 'r' AND kind = 'note' AND name = 'Answer' ORDER BY seq"), /run_items_answers/);
  assert.match(plan("SELECT data FROM run_items WHERE run_id = 'r' AND kind = 'tool_call' AND name = 'knowledge.open'"), /run_items_opened/);
  db.close();
});

test('the split tables are STRICT, keyed and linked: idx unique per group, a group goes with its agent', () => {
  const db = new Db(':memory:');
  migrate(db);
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_ava', 'Ava', '{}', 'human', 0, 0)`);
  db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_1', 'ag_ava', 'rn_1', 'cv_1', 'Goal', ?)`, [T]);
  db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('sp_1', 'sg_1', 'ag_ava', 1, 'One', 'Brief', ?)`, [T]);
  const row = db.get<{ after: string; worktree: number; attempts: number; status: string; context: string }>(`SELECT "after", worktree, attempts, status, context FROM splits WHERE id = 'sp_1'`);
  assert.deepEqual({ ...row }, { after: '[]', worktree: 0, attempts: 0, status: 'pending', context: 'fork' });
  assert.throws(() => db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('sp_2', 'sg_1', 'ag_ava', 1, 'Two', 'Brief', ?)`, [T]), /UNIQUE/);
  assert.throws(() => db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('sp_3', 'sg_1', 'ag_ava', 'two', 'Two', 'Brief', ?)`, [T]), /cannot store TEXT value in INTEGER column/, 'STRICT');
  assert.throws(() => db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_x', 'ag_none', 'rn_1', 'cv_1', 'Goal', ?)`, [T]), /FOREIGN KEY/);
  db.run(`DELETE FROM agents WHERE id = 'ag_ava'`);
  assert.equal(db.all('SELECT id FROM split_groups').length, 0);
  assert.equal(db.all('SELECT id FROM splits').length, 0);
});

test('a table rebuild step (foreignKeysOff) that leaves a broken reference rolls back and turns foreign keys on again; a clean one commits', () => {
  const db = new Db(':memory:');
  migrate(db);
  const fk = () => Number(db.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys);
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_ava', 'Ava', '{}', 'human', 0, 0)`);
  db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_1', 'ag_ava', 'rn_1', 'cv_1', 'Goal', ?)`, [T]);
  db.exec('PRAGMA foreign_keys = OFF'); // a dangling row the profile already had: it blocks no later step
  db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_old', 'ag_gone', 'rn_0', 'cv_0', 'Old', ?)`, [T]);
  db.exec('PRAGMA foreign_keys = ON');
  // With foreign keys on, deleting the agent would take its group along (ON DELETE CASCADE); off, the group stays and dangles.
  const step = (run: (target: Db) => void): Migration => ({ version: SCHEMA_VERSION + 1, name: 'rebuild', foreignKeysOff: true, run });
  assert.throws(() => migrate(db, { more: [step((target) => target.run(`DELETE FROM agents WHERE id = 'ag_ava'`))] }),
    new RegExp(`Migration ${SCHEMA_VERSION + 1} left 1 broken references \\(first: split_groups#`));
  assert.equal(fk(), 1, 'on again after the failure');
  assert.equal(schema(db), SCHEMA_VERSION, 'rolled back: the version stays');
  assert.equal(db.all(`SELECT id FROM agents WHERE id = 'ag_ava'`).length, 1, 'rolled back: the row is still there');
  migrate(db, { more: [step((target) => { target.run(`DELETE FROM split_groups WHERE id = 'sg_1'`); target.run(`DELETE FROM agents WHERE id = 'ag_ava'`); })] });
  assert.equal(schema(db), SCHEMA_VERSION + 1, 'a step that adds no broken reference commits');
  assert.equal(fk(), 1);
  assert.deepEqual(db.all<{ id: string }>('SELECT id FROM split_groups').map((row) => row.id), ['sg_old']);
});
