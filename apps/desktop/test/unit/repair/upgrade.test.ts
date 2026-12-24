// Upgrade safety (db/upgrade.ts): one consistent pre-update copy (the file itself, else VACUUM INTO) per app version
// before older data migrates – never for a new or current database, none for a retry of the same
// version, pruned to KEEP_BACKUPS but never the newest clean copy (the untouched data an earlier
// release wrote), stamped migratedAt when the migration finished, `partial` when made from data a
// failed update left behind; data this version cannot open or update (a failed migration, a damaged file, a newer
// schema) goes table by table into this schema with the old files kept in quarantine (D2); only a failed copy throws.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { backupDir, dropOlderCopies, isUpgradeError, listUpgradeBackups, openDatabase, storedSchema, upgradeBackupFile, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { listQuarantine } from '../../../src/runtime/db/quarantine.ts';

function tempData(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** A database an older app left behind: schema `until` (the oldest this version updates), one agent row. */
function oldDb(dir: string, until = 113): string {
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  migrate(db, { until });
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_old', 'Old Manager', 'm', 'human', 1, 1)`);
  db.close();
  return file;
}

function schemaOf(file: string): number {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return Number((db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string }).value); } finally { db.close(); }
}

test('a new database migrates without a copy; the current schema takes none either', (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  const db = openDatabase({ file, dataDir: dir, version: '0.3.0' });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  db.close();
  assert.equal(existsSync(backupDir(dir)), false, 'nothing to keep from an empty database');
  openDatabase({ file, dataDir: dir, version: '0.3.1' }).close();
  assert.deepEqual(listUpgradeBackups(dir), [], 'no migration, no copy');
});

test('older data: one consistent copy of the untouched data, then the migration; a second start keeps it', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  let now = 1000;
  const db = openDatabase({ file, dataDir: dir, version: '0.3.0', now: () => now });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  assert.equal(db.get<{ name: string }>(`SELECT name FROM agents WHERE id = 'ag_old'`)?.name, 'Old Manager', 'the live data migrated');
  db.close();
  const [copy] = listUpgradeBackups(dir);
  assert.deepEqual({ id: copy.id, appVersion: copy.appVersion, schema: copy.schema, createdAt: copy.createdAt }, { id: '0.3.0-s113', appVersion: '0.3.0', schema: 113, createdAt: 1000 });
  assert.ok(copy.bytes > 0);
  const copyFile = upgradeBackupFile(dir, copy.id)!;
  assert.equal(schemaOf(copyFile), 113, 'the copy holds the data as it was before the update');
  const old = new DatabaseSync(copyFile, { readOnly: true });
  assert.equal((old.prepare(`SELECT name FROM agents WHERE id = 'ag_old'`).get() as { name: string }).name, 'Old Manager');
  old.close();
  now = 2000;
  openDatabase({ file, dataDir: dir, version: '0.3.0', now: () => now }).close();
  assert.equal(listUpgradeBackups(dir).length, 1, 'current schema: nothing new');
  assert.equal(readdirSync(backupDir(dir)).some((name) => name.endsWith('.part')), false);
  assert.equal(upgradeBackupFile(dir, '../workforce'), undefined, 'only listed copies resolve');
});

function logLines(): { lines: Array<{ message: string; data?: Record<string, unknown> }>; log: { debug(): void; info(message: string, data?: Record<string, unknown>): void; warn(): void; error(): void } } {
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  return { lines, log: { debug() {}, info: (message, data) => { lines.push({ message, data }); }, warn() {}, error() {} } };
}

function namesIn(file: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return (db.prepare(`SELECT name FROM agents ORDER BY created_at`).all() as Array<{ name: string }>).map((row) => row.name); } finally { db.close(); }
}

const WAL_ROW = `INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_wal', 'Only in the WAL', 'm', 'human', 2, 2)`;

test('20.12.2026: the copy is the database file itself (fast), with what the WAL still held; the log says how and how long', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const writer = new DatabaseSync(file);
  writer.exec('PRAGMA journal_mode = WAL');
  writer.exec(WAL_ROW);
  assert.ok(statSync(`${file}-wal`).size > 0, 'the new row is in the WAL, not yet in the file');
  const { lines, log } = logLines();
  try {
    const db = openDatabase({ file, dataDir: dir, version: '0.3.0', log });
    try {
      assert.equal(Number(db.get<{ timeout: number }>('PRAGMA busy_timeout')?.timeout), 5000, 'the connection waits on others again');
      // macOS/Linux: a copy in this process would drop the runtime's POSIX lock (closing any descriptor of a file does),
      // and another connection's close would then take the WAL away under the open runtime.
      writer.close();
      execFileSync(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(process.argv[1]); d.prepare('SELECT count(*) FROM sqlite_master').get(); d.close();`, file]);
      assert.ok(existsSync(`${file}-wal`), 'the open connection still holds its lock: the WAL stays');
    } finally { db.close(); }
  } finally { try { writer.close(); } catch { /* closed above */ } }
  const ready = lines.find((line) => line.message === 'pre-update copy ready');
  assert.equal(ready?.data?.how, 'file');
  assert.equal(typeof ready?.data?.ms, 'number');
  const copyFile = upgradeBackupFile(dir, '0.3.0-s113')!;
  assert.equal(schemaOf(copyFile), 113, 'the data as it was before the update');
  assert.deepEqual([...readFileSync(copyFile).subarray(18, 20)], [1, 1], 'a plain rollback-journal file, like VACUUM INTO wrote');
  assert.deepEqual(namesIn(copyFile), ['Old Manager', 'Only in the WAL']);
  assert.ok(!existsSync(`${copyFile}-wal`) && !existsSync(`${copyFile}-shm`), 'reading the copy leaves nothing beside it');
});

test('an open read transaction keeps the WAL from emptying: VACUUM INTO as before, the same untouched data', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const writer = new DatabaseSync(file);
  writer.exec('PRAGMA journal_mode = WAL');
  writer.exec(WAL_ROW);
  const reader = new DatabaseSync(file, { readOnly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) FROM agents').get();
  const { lines, log } = logLines();
  const started = Date.now();
  try {
    const db = openDatabase({ file, dataDir: dir, version: '0.3.0', log });
    try { assert.equal(Number(db.get<{ timeout: number }>('PRAGMA busy_timeout')?.timeout), 5000, 'the connection waits on others again'); } finally { db.close(); }
  } finally {
    reader.exec('COMMIT');
    reader.close();
    writer.close();
  }
  assert.ok(Date.now() - started < 4000, 'no wait on the reader before the copy');
  assert.equal(lines.find((line) => line.message === 'pre-update copy ready')?.data?.how, 'vacuum');
  const copyFile = upgradeBackupFile(dir, '0.3.0-s113')!;
  assert.equal(schemaOf(copyFile), 113);
  assert.deepEqual(namesIn(copyFile), ['Old Manager', 'Only in the WAL']);
});

test('a failed migration does not stop the start: the tables come over into this schema, the old files stay in quarantine, the next start opens normally', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const failing = (db: Db) => {
    migrate(db); // the steps pass …
    db.exec('CREATE TABLE broken (x'); // … then something fails
  };
  const db = openDatabase({ file, dataDir: dir, version: '0.4.0', now: () => 5, migrateFn: failing });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  assert.equal(db.get<{ name: string }>(`SELECT name FROM agents WHERE id = 'ag_old'`)?.name, 'Old Manager', 'the rows came over');
  db.close();
  const [report] = listQuarantine(dir);
  assert.equal(report.reason, 'migration_failed');
  assert.match(report.detail, new RegExp(`from schema ${SCHEMA_VERSION} failed`), 'says where it stopped');
  assert.ok(report.carried.some((c) => c.table === 'agents' && c.rows === 1));
  assert.equal(schemaOf(upgradeBackupFile(dir, '0.4.0-s113')!), 113, 'the pre-update copy is of the untouched data');
  // Closed: the file can be moved (Windows refuses to rename an open database).
  renameSync(file, `${file}.moved`);
  renameSync(`${file}.moved`, file);
  openDatabase({ file, dataDir: dir, version: '0.4.0', now: () => 9 }).close();
  assert.equal(listQuarantine(dir).length, 1, 'no loop: the same start does not fail again');
  assert.deepEqual(listUpgradeBackups(dir).map((info) => info.id), ['0.4.0-s113'], 'the retry takes no second copy');
});

test('a fixed release after a failed one finds nothing left to fix; the copy of the untouched data stays', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const failing = (db: Db) => { db.exec('CREATE TABLE broken (x'); }; // fails before its step commits
  openDatabase({ file, dataDir: dir, version: '0.4.0', now: () => 5, migrateFn: failing }).close();
  assert.equal(schemaOf(file), SCHEMA_VERSION, 'carried straight into this schema');
  openDatabase({ file, dataDir: dir, version: '0.4.1', now: () => 7 }).close();
  assert.equal(listQuarantine(dir).length, 1);
  assert.deepEqual(listUpgradeBackups(dir).map((info) => [info.id, info.partial ?? false]), [['0.4.0-s113', false]], 'current schema: no new copy');
});

test('data of a newer app: carried into this schema, the newer files kept whole in quarantine', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const raw = new Db(file);
  raw.run(`UPDATE meta SET value = ? WHERE key = 'schema'`, [String(SCHEMA_VERSION + 7)]);
  raw.close();
  const db = openDatabase({ file, dataDir: dir, version: '0.3.0' });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  assert.equal(db.get<{ name: string }>(`SELECT name FROM agents WHERE id = 'ag_old'`)?.name, 'Old Manager');
  db.close();
  const [report] = listQuarantine(dir);
  assert.deepEqual([report.reason, report.fromSchema], ['schema_newer', SCHEMA_VERSION + 7]);
  assert.equal(schemaOf(path.join(report.folder, 'workforce.db')), SCHEMA_VERSION + 7, 'the newer data untouched in quarantine');
  assert.deepEqual(listUpgradeBackups(dir), [], 'no pre-update copy: nothing was migrated');
});

test('too little disk space: nothing migrates (backup_failed), the data stays at its schema', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  assert.throws(() => openDatabase({ file, dataDir: dir, version: '0.3.0', freeBytes: () => 1024 }), (error: unknown) => isUpgradeError(error) && error.stage === 'backup_failed' && /free disk space/.test(error.message));
  assert.equal(schemaOf(file), 113, 'not migrated without the copy');
  assert.deepEqual(listUpgradeBackups(dir), []);
});

test('a damaged file is kept whole in quarantine and refilled where it is (same file, no rename); the start goes on', (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  const bytes = Buffer.alloc(8192, 7);
  writeFileSync(file, bytes);
  const inode = statSync(file).ino;
  const db = openDatabase({ file, dataDir: dir, version: '0.3.0' });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  db.close();
  assert.equal(statSync(file).ino, inode, 'the same file, filled in place');
  const [report] = listQuarantine(dir);
  assert.equal(report.reason, 'data_unreadable');
  assert.deepEqual(readFileSync(path.join(report.folder, 'workforce.db')), bytes, 'the damaged bytes kept as they were');
});

test('copies are pruned to the newest two (the current one always stays)', (t) => {
  const dir = tempData(t);
  for (const [index, version] of ['0.3.0', '0.4.0', '0.5.0'].entries()) {
    for (const suffix of ['', '-wal', '-shm']) rmSync(path.join(dir, `workforce.db${suffix}`), { force: true });
    const file = oldDb(dir);
    openDatabase({ file, dataDir: dir, version, now: () => 100 + index }).close();
  }
  assert.deepEqual(listUpgradeBackups(dir).map((info) => info.id), ['0.5.0-s113', '0.4.0-s113']);
});

test('24.12.2026: once an update has run for a week the copies older than its own go; the newest clean one always stays', (t) => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = Date.UTC(2026, 11, 24);
  const dir = tempData(t);
  const folder = path.join(dir, 'backups', 'pre-upgrade');
  mkdirSync(folder, { recursive: true });
  const copy = (id: string, days: number, more: Record<string, unknown> = {}) => {
    writeFileSync(path.join(folder, `${id}.db`), id);
    writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, appVersion: id.split('-s')[0], schema: Number(id.split('-s')[1]), bytes: 1, createdAt: NOW - days * DAY, migratedAt: NOW - days * DAY, ...more }));
  };
  const ids = () => listUpgradeBackups(dir).map((info) => info.id);
  assert.equal(dropOlderCopies(dir, NOW), 0, 'no copy at all');
  copy('0.5.0-s153', 40);
  copy('0.6.0-s154', 20);
  copy('0.7.0-s155', 6.9);
  writeFileSync(path.join(folder, 'by-hand.db'), 'a copy somebody made');
  assert.equal(dropOlderCopies(dir, NOW), 0, 'the newest update has not run a week');
  assert.equal(dropOlderCopies(dir, NOW - 30 * DAY), 0, 'the clock was set back');
  copy('0.7.0-s155', 9, { migratedAt: undefined });
  assert.equal(dropOlderCopies(dir, NOW), 0, 'its update never finished');
  copy('0.7.0-s155', 9);
  copy('0.8.0-s156', 1, { partial: true, migratedAt: undefined });
  mkdirSync(path.join(dir, 'quarantine', 'q1'), { recursive: true });
  const report = (days: number) => writeFileSync(path.join(dir, 'quarantine', 'q1', 'report.json'), JSON.stringify({ id: 'q1', at: NOW - days * DAY, quarantined: [], carried: [] }));
  report(2);
  assert.equal(dropOlderCopies(dir, NOW), 0, 'data was set aside since: its way back may be an older one');
  report(12);
  assert.equal(dropOlderCopies(dir, NOW), 0, 'set aside before the newest copy: the older ones may be the last that can be read');
  report(30);
  assert.equal(dropOlderCopies(dir, NOW), 1);
  assert.deepEqual(ids(), ['0.8.0-s156', '0.7.0-s155', '0.5.0-s153'], 'only the one from before that stays');
  report(50);
  assert.equal(dropOlderCopies(dir, NOW), 1);
  assert.deepEqual(ids(), ['0.8.0-s156', '0.7.0-s155'], 'the newest clean one, and a newer incomplete one, stay');
  assert.deepEqual(readdirSync(folder).sort(), ['0.7.0-s155.db', '0.7.0-s155.json', '0.8.0-s156.db', '0.8.0-s156.json', 'by-hand.db']);
  assert.equal(dropOlderCopies(dir, NOW), 0, 'a second round finds nothing');
  // a copy made while the clock ran ahead is no newer one
  copy('0.9.0-s157', 8);
  copy('0.8.0-s156', 7.5);
  assert.equal(dropOlderCopies(dir, NOW), 1);
  assert.deepEqual(ids(), ['0.8.0-s156', '0.9.0-s157']);
});

test('upgradePending: only older, readable data (the start then asks main for the long boot wait)', (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  assert.equal(upgradePending(file), false, 'no file');
  oldDb(dir);
  assert.equal(upgradePending(file), true);
  openDatabase({ file, dataDir: dir, version: '0.3.0' }).close();
  assert.equal(upgradePending(file), false, 'current schema');
});
