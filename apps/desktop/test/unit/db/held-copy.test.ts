// The pre-update copy of a large database, made beside the running app (db/held-copy.ts, db/upgrade.ts; 3.1.8, 25.12.2026):
// while the old file is held nothing writes into it, the finished copy is that file byte for byte, and every way a start
// can end before the copy is finished – quit, failed migration, kill – still leaves the old state, or says that it is gone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { listQuarantine } from '../../../src/runtime/db/quarantine.ts';
import { roomForMb } from '../../../src/runtime/db/upgrade-copies.ts';
import { backupDir, type FailingCopy, finishPreUpdateCopy, isUpgradeError, listUpgradeBackups, openDatabase, preUpdateCopyWaiting, storedSchema, upgradeBackupFile, upgradePending } from '../../../src/runtime/db/upgrade.ts';

const OLD = 113;
const ID = `0.9.0-s${OLD}`;

function tempData(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-held-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

const agent = (id: string, name: string): string => `INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('${id}', '${name}', 'm', 'human', 1, 1)`;

/** What an older app left behind, as one file (its last close emptied the WAL). */
function oldDb(dir: string): string {
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  migrate(db, { until: OLD });
  db.exec(agent('ag_old', 'Old Manager'));
  for (let i = 0; i < 300; i++) db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('test', ?, ?, 1)`, [`filler-${i}`, JSON.stringify('x'.repeat(3000))]);
  db.close();
  return file;
}

function names(file: string): string[] {
  using db = new DatabaseSync(file, { readOnly: true });
  return (db.prepare('SELECT name FROM agents ORDER BY id').all() as Array<{ name: string }>).map((row) => row.name);
}

function schemaOf(file: string): number {
  using db = new DatabaseSync(file, { readOnly: true });
  return Number((db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string }).value);
}

/** The file's bytes but for the two header bytes that say WAL or not. */
function bytes(file: string): string {
  const all = readFileSync(file);
  all.fill(0, 18, 20);
  return createHash('sha256').update(all).digest('hex');
}

interface Line { level: string; message: string; data?: Record<string, unknown> }
function lines(): { all: Line[]; log: { debug(): void; info(m: string, d?: Record<string, unknown>): void; warn(m: string, d?: Record<string, unknown>): void; error(): void } } {
  const all: Line[] = [];
  const at = (level: string) => (message: string, data?: Record<string, unknown>) => { all.push({ level, message, data }); };
  return { all, log: { debug() {}, info: at('info'), warn: at('warn'), error() {} } };
}

const pendingLeft = (dir: string): string[] => readdirSync(backupDir(dir)).filter((name) => name.endsWith('.pending'));
const partsLeft = (dir: string): string[] => readdirSync(backupDir(dir)).filter((name) => name.endsWith('.part'));

function assertCopy(dir: string, before: string): void {
  const copy = upgradeBackupFile(dir, ID);
  assert.ok(copy, 'the copy is listed');
  assert.equal(bytes(copy), before, 'byte for byte the file as it was before the update');
  assert.deepEqual([...readFileSync(copy).subarray(18, 20)], [1, 1], 'a plain rollback-journal file');
  using db = new DatabaseSync(copy, { readOnly: true });
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  assert.equal(schemaOf(copy), OLD);
  assert.deepEqual(names(copy), ['Old Manager']);
  assert.deepEqual([pendingLeft(dir), partsLeft(dir)], [[], []], 'nothing half-done is left');
}

test('a large database starts without its copy: the old file is held through migration, writes and every checkpoint, then copied whole', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  const { all, log } = lines();
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, now: () => 1000, log });
  try {
    assert.equal(storedSchema(db), SCHEMA_VERSION, 'migrated');
    assert.equal(all.find((line) => line.message === 'pre-update copy ready')?.data?.how, 'later');
    assert.deepEqual(listUpgradeBackups(dir), [], 'a copy still to be made is no way back yet');
    assert.equal(preUpdateCopyWaiting(db), true);
    for (let i = 0; i < 3000; i++) db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('test', ?, ?, 1)`, [`new-${i}`, JSON.stringify('n'.repeat(3000))]);
    db.exec(agent('ag_new', 'New here'));
    db.exec('PRAGMA busy_timeout = 0');
    for (const mode of ['PASSIVE', 'FULL', 'RESTART', 'TRUNCATE']) db.exec(`PRAGMA wal_checkpoint(${mode})`);
    db.exec('PRAGMA busy_timeout = 5000');
    const other = new DatabaseSync(file);
    other.exec('PRAGMA wal_checkpoint(PASSIVE)');
    other.close();
    assert.equal(bytes(file), before, 'the old file is untouched');

    await finishPreUpdateCopy(db);
    assertCopy(dir, before);
    assert.equal(listUpgradeBackups(dir)[0].migratedAt, 1000, 'the finished migration is noted, so the copy counts as clean');
    assert.equal(preUpdateCopyWaiting(db), false);
    assert.equal(all.find((line) => line.message === 'pre-update copy finished')?.data?.how, 'beside the app');
    assert.equal(Number(db.get<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)')?.busy), 0, 'checkpoints work again');
    assert.equal(statSync(`${file}-wal`).size, 0);
    assert.deepEqual(names(file), ['New here', 'Old Manager'], 'the live data kept what was written meanwhile');
    await finishPreUpdateCopy(db); // nothing left to do
  } finally { db.close(); }
  openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0 }).close();
  assert.equal(listUpgradeBackups(dir).length, 1);
});

test('back to the old version: it opens the restored copy at its own schema, open runs included, and works on', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  {
    const db = new Db(file);
    db.exec('PRAGMA foreign_keys = OFF');
    const needed = db.all<{ name: string; type: string; notnull: number; dflt_value: string | null }>('PRAGMA table_info(runs)').filter((c) => c.notnull && c.dflt_value === null);
    const value = (c: { name: string; type: string }): string | number => c.name === 'id' ? 'run_open' : c.name === 'status' ? 'running' : c.name === 'agent_id' ? 'ag_old' : /INT|REAL/i.test(c.type) ? 1 : 'x';
    const columns = needed.some((c) => c.name === 'status') ? needed : [...needed, { name: 'status', type: 'TEXT', notnull: 1, dflt_value: null }];
    db.run(`INSERT INTO runs (${columns.map((c) => c.name).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, columns.map(value));
    db.close();
  }
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0 });
  await finishPreUpdateCopy(db);
  db.run(`UPDATE runs SET status = 'done' WHERE id = 'run_open'`);
  db.close();

  const back = path.join(dir, 'restored');
  mkdirSync(back);
  copyFileSync(upgradeBackupFile(dir, ID)!, path.join(back, 'workforce.db'));
  const old = new Db(path.join(back, 'workforce.db'));
  try {
    assert.equal(migrate(old, { until: OLD }).from, OLD, 'the old version finds its own schema');
    assert.equal(storedSchema(old), OLD);
    assert.equal(old.get<{ status: string }>(`SELECT status FROM runs WHERE id = 'run_open'`)?.status, 'running', 'the open run is open as it was');
    old.run(`UPDATE runs SET status = 'done' WHERE id = 'run_open'`);
    old.exec(agent('ag_next', 'After the way back'));
    assert.equal(old.get<{ integrity_check: string }>('PRAGMA integrity_check')?.integrity_check, 'ok');
  } finally { old.close(); }
});

test('quit before or during the copy: it is finished before the connection closes', async (t) => {
  for (const when of ['before', 'at its start', 'midway']) {
    const dir = tempData(t);
    const file = oldDb(dir);
    const before = bytes(file);
    const { all, log } = lines();
    const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log });
    const copying = when === 'before' ? undefined : finishPreUpdateCopy(db);
    while (when === 'midway' && !partsLeft(dir).length) await new Promise((resolve) => { setImmediate(resolve); });
    db.close();
    assert.deepEqual(partsLeft(dir), [], `${when}: a half-written copy does not outlive the app`);
    assert.equal(all.find((line) => line.message === 'pre-update copy finished')?.data?.how, 'before closing');
    await copying;
    assertCopy(dir, before);
    assert.equal(schemaOf(file), SCHEMA_VERSION);
    assert.equal(all.some((line) => line.level === 'warn'), false);
  }
});

test('the copy cannot be finished before closing: the file stays the old state, the next start finishes it first', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0 });
  db.exec(agent('ag_new', 'New here'));
  const inTheWay = path.join(backupDir(dir), `${ID}.closing.part`);
  mkdirSync(inTheWay);
  db.close();
  assert.equal(bytes(file), before, 'the last close did not write into the old file');
  assert.equal(pendingLeft(dir).length, 1);
  assert.equal(upgradePending(file), true, 'the next start asks for the long wait');
  assert.equal(bytes(file), before, 'nor did that look');
  rmSync(inTheWay, { recursive: true });
  const { all, log } = lines();
  const next = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log });
  assert.equal(all.find((line) => line.message === 'pre-update copy finished')?.data?.how, 'next start');
  assert.equal(next.get<{ n: number }>('SELECT count(*) AS n FROM agents')?.n, 2, 'nothing written meanwhile is lost');
  next.close();
  assertCopy(dir, before);
});

test('a copy beside the app that fails: the old file stays held, the next try makes it', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  const { all, log } = lines();
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log });
  try {
    const inTheWay = path.join(backupDir(dir), `${ID}.later.part`);
    mkdirSync(inTheWay);
    await finishPreUpdateCopy(db);
    assert.ok(all.some((line) => line.level === 'warn' && /tried again/.test(line.message)));
    db.exec(agent('ag_new', 'New here'));
    db.exec('PRAGMA wal_checkpoint(PASSIVE)');
    assert.equal(bytes(file), before);
    rmSync(inTheWay, { recursive: true });
    await finishPreUpdateCopy(db);
    assertCopy(dir, before);
  } finally { db.close(); }
});

test('no room for the copy beside the app: none is begun or it stops midway, every commit is flushed, the second failure is told, and it is made once there is room', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  const size = statSync(file).size;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { all, log } = lines();
  const enough = 1024 ** 4;
  let free = (): number => enough;
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log, freeBytes: () => free() });
  const flushed = (): number => Number(db.get<{ synchronous: number }>('PRAGMA synchronous')?.synchronous);
  const settled = async (failures: number): Promise<void> => {
    while (all.filter((line) => /tried again/.test(line.message)).length < failures) await new Promise((resolve) => { setImmediate(resolve); });
    await new Promise((resolve) => { setImmediate(resolve); });
  };
  const told: FailingCopy[] = [];
  let kept = 0;
  try {
    free = () => size; // the file itself would fit, the spare room would not
    await finishPreUpdateCopy(db, (copy) => { told.push(copy); throw new Error('told, and that failed'); }, () => { kept++; throw new Error('told, and that failed too'); });
    assert.deepEqual([told, kept, partsLeft(dir), flushed()], [[], 0, [], 2], 'the first failure may pass by itself; from now on every commit is flushed');

    const looks = [enough, 1024]; // room at the start, and then somebody else fills the disk
    free = () => looks.shift() ?? 1024;
    t.mock.timers.tick(90_000);
    await settled(2);
    assert.deepEqual(told.map(({ id, folder, needMb }) => ({ id, folder, needMb })), [{ id: ID, folder: backupDir(dir), needMb: roomForMb(size) }]);
    assert.match(told[0].error, /free disk space/);
    assert.deepEqual([partsLeft(dir), pendingLeft(dir).length, listUpgradeBackups(dir)], [[], 1, []], 'the half of it gave its room back');
    for (const line of all.filter((entry) => /tried again/.test(entry.message))) assert.ok(Number(line.data?.againMs) >= 60_000 && Number(line.data?.againMs) <= 900_000);

    db.exec(agent('ag_new', 'New here'));
    db.exec('PRAGMA wal_checkpoint(PASSIVE)');
    assert.equal(bytes(file), before, 'held on');
    free = () => enough;
    t.mock.timers.tick(15 * 60_000);
    while (preUpdateCopyWaiting(db)) await new Promise((resolve) => { setImmediate(resolve); t.mock.timers.tick(10); });
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.deepEqual([told.length, kept, flushed()], [1, 1, 1], 'back to the usual, and said once that it is there');
    assert.equal(all.filter((line) => /nobody could be told/.test(line.message)).length, 2, 'a listener that fails is only a line in the log');
  } finally { db.close(); }
  assertCopy(dir, before);
});

test('no room at the quit either: no copy is begun, the next start makes it', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  let free = 1024 ** 4;
  const { all, log } = lines();
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log, freeBytes: () => free });
  free = statSync(file).size;
  db.close();
  assert.match(String(all.find((line) => /not finished before closing/.test(line.message))?.data?.error), /free disk space/);
  assert.deepEqual([bytes(file), partsLeft(dir), pendingLeft(dir).length], [before, [], 1]);
  openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0 }).close();
  assertCopy(dir, before);
});

/** Starts the update in its own process, writes on, and kills it hard before the copy. */
async function killedWhileHeld(file: string, dir: string): Promise<void> {
  const upgrade = pathToFileURL(path.resolve(import.meta.dirname, '../../../src/runtime/db/upgrade.ts')).href;
  const script = `const { openDatabase } = await import(${JSON.stringify(upgrade)});
    const db = openDatabase({ file: ${JSON.stringify(file)}, dataDir: ${JSON.stringify(dir)}, version: '0.9.0', wholeBytes: 0 });
    db.exec(${JSON.stringify(agent('ag_new', 'New here'))});
    console.log('held'); setInterval(() => db.get('SELECT 1'), 1000);`;
  const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => { child.stdout.once('data', () => resolve()); child.once('exit', (code) => reject(new Error(`ended early: ${code}`))); });
  const gone = new Promise((resolve) => { child.once('exit', resolve); });
  child.kill('SIGKILL');
  await gone;
}

test('killed while held: the next start finishes the copy before it opens the data, and goes on with the new state', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  await killedWhileHeld(file, dir);
  assert.equal(bytes(file), before, 'the kill left the old file as it was');
  assert.deepEqual([listUpgradeBackups(dir).length, pendingLeft(dir).length], [0, 1]);
  const { all, log } = lines();
  const db = openDatabase({ file, dataDir: dir, version: '0.9.1', wholeBytes: 0, log }); // also a newer version finishes it
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  assert.equal(all.find((line) => line.message === 'pre-update copy finished')?.data?.how, 'next start');
  db.close();
  assert.deepEqual(names(file), ['New here', 'Old Manager']);
  assertCopy(dir, before);
});

test('killed while held and opened by something else since: no false copy, the log says it, the start goes on', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  await killedWhileHeld(file, dir);
  const other = new DatabaseSync(file); // e.g. the older app: its last close writes the WAL into the file
  other.prepare('SELECT count(*) FROM agents').get();
  other.close();
  const { all, log } = lines();
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log });
  assert.equal(db.get<{ n: number }>('SELECT count(*) AS n FROM agents')?.n, 2);
  db.close();
  assert.ok(all.some((line) => line.level === 'warn' && /copy lost/.test(line.message)));
  assert.deepEqual([listUpgradeBackups(dir), pendingLeft(dir), partsLeft(dir)], [[], [], []]);
});

test('killed while held and written to without a new size or schema: the seal alone shows it, no false copy', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const size = statSync(file).size;
  await killedWhileHeld(file, dir);
  for (const end of ['-wal', '-shm']) rmSync(`${file}${end}`, { force: true });
  const other = new DatabaseSync(file); // what a checkpoint cut short leaves: the seal, the first write in the WAL, and one page more
  other.exec(`PRAGMA user_version = ${Number((other.prepare('PRAGMA user_version').get() as { user_version: number }).user_version) + 1}; UPDATE agents SET name = 'Xld Manager'`);
  other.close();
  assert.deepEqual([statSync(file).size, schemaOf(file)], [size, OLD], 'neither the size nor the schema tells');
  const { all, log } = lines();
  openDatabase({ file, dataDir: dir, version: '0.9.1', wholeBytes: 0, log }).close();
  assert.ok(all.some((line) => line.level === 'warn' && /copy lost/.test(line.message)));
  assert.equal(upgradeBackupFile(dir, ID), undefined, 'never listed as the state before the update');
});

test('the held file is damaged before the next start: no copy of it, and the data goes to the rescue instead of a start refused for good', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  await killedWhileHeld(file, dir);
  for (const end of ['-wal', '-shm']) rmSync(`${file}${end}`, { force: true });
  writeFileSync(file, Buffer.alloc(statSync(file).size, 7));
  const { all, log } = lines();
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  db.close();
  assert.ok(all.some((line) => line.level === 'warn' && /copy lost/.test(line.message)));
  assert.equal(listQuarantine(dir)[0].reason, 'data_unreadable');
  assert.deepEqual([listUpgradeBackups(dir), pendingLeft(dir), partsLeft(dir)], [[], [], []]);
});

test('no room to finish the copy at the next start: it stops before opening, and the old state stays', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  await killedWhileHeld(file, dir);
  assert.throws(() => openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, freeBytes: () => 1024 }), (error: unknown) => isUpgradeError(error) && error.stage === 'backup_failed' && /free disk space/.test(error.message));
  assert.equal(bytes(file), before);
  assert.equal(pendingLeft(dir).length, 1);
  openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0 }).close();
  assertCopy(dir, before);
});

test('the next start asks only for the room of the old file, not for that of a WAL nobody can make smaller', async (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  await killedWhileHeld(file, dir);
  const [size, wal] = [statSync(file).size, statSync(`${file}-wal`).size];
  const enough = Math.ceil(size * 1.1) + 64 * 1024 * 1024;
  assert.ok(wal > 0 && enough < (size + wal) * 1.1 + 64 * 1024 * 1024);
  openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, freeBytes: () => enough }).close();
  assertCopy(dir, before);
});

test('a failed migration while held: the copy is finished first, then the data is carried over', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  const db = openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, migrateFn: (target) => { migrate(target); target.exec('CREATE TABLE broken (x'); } });
  assert.equal(storedSchema(db), SCHEMA_VERSION);
  db.close();
  assert.equal(listQuarantine(dir)[0].reason, 'migration_failed');
  assertCopy(dir, before);
  assert.equal(listUpgradeBackups(dir)[0].migratedAt, undefined);
});

test('a retry of the same version keeps the copy it already has', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  const locked = (): void => { throw new Error('database is locked'); };
  assert.throws(() => openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, now: () => 5, migrateFn: locked }), (error: unknown) => isUpgradeError(error) && error.stage === 'migration_failed');
  assertCopy(dir, before);
  const { all, log } = lines();
  openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, now: () => 9, log }).close();
  assert.equal(all.find((line) => line.message === 'pre-update copy ready')?.data?.how, 'kept');
  assert.deepEqual(listUpgradeBackups(dir).map((info) => [info.id, info.createdAt, info.migratedAt]), [[ID, 5, 9]]);
  assertCopy(dir, before);
});

test('the file cannot be held: the whole copy before the migration, as before', (t) => {
  for (const how of ['file', 'vacuum']) {
    const dir = tempData(t);
    const file = oldDb(dir);
    let reader: DatabaseSync | undefined;
    if (how === 'vacuum') { // someone still reads a state that is in the WAL
      const writer = new DatabaseSync(file);
      writer.exec('PRAGMA journal_mode = WAL; CREATE TABLE seen (x)');
      reader = new DatabaseSync(file, { readOnly: true });
      reader.exec('BEGIN');
      reader.prepare('SELECT count(*) FROM agents').get();
      writer.close();
    }
    const { all, log } = lines();
    let atMigration = 0;
    openDatabase({
      file, dataDir: dir, version: '0.9.0', wholeBytes: 0, log, ...(how === 'file' ? { holdFn: () => undefined } : {}),
      migrateFn: (db) => { atMigration = listUpgradeBackups(dir).length; migrate(db); },
    }).close();
    reader?.close();
    assert.equal(all.find((line) => line.message === 'pre-update copy ready')?.data?.how, how);
    assert.equal(atMigration, 1, 'the copy was there before anything migrated');
    assert.equal(schemaOf(upgradeBackupFile(dir, ID)!), OLD);
    assert.deepEqual(pendingLeft(dir), []);
  }
});

test('too little disk space: refused before the migration, nothing held or noted', (t) => {
  const dir = tempData(t);
  const file = oldDb(dir);
  const before = bytes(file);
  assert.throws(() => openDatabase({ file, dataDir: dir, version: '0.9.0', wholeBytes: 0, freeBytes: () => 1024 }), (error: unknown) => isUpgradeError(error) && error.stage === 'backup_failed');
  assert.equal(bytes(file), before);
  assert.deepEqual([pendingLeft(dir), listUpgradeBackups(dir)], [[], []]);
});

test('older copies are pruned only once the new one is finished; a small database is copied at once', async (t) => {
  const dir = tempData(t);
  for (const [index, version] of ['0.7.0', '0.8.0', '0.9.0'].entries()) {
    for (const suffix of ['', '-wal', '-shm']) rmSync(path.join(dir, `workforce.db${suffix}`), { force: true });
    const file = oldDb(dir);
    const { all, log } = lines();
    const db = openDatabase({ file, dataDir: dir, version, now: () => 100 + index, log, ...(version === '0.9.0' ? { wholeBytes: 0 } : {}) });
    if (version !== '0.9.0') assert.equal(all.find((line) => line.message === 'pre-update copy ready')?.data?.how, 'file');
    else {
      assert.deepEqual(listUpgradeBackups(dir).map((info) => info.appVersion), ['0.8.0', '0.7.0'], 'both earlier ways back while it is pending');
      await finishPreUpdateCopy(db);
    }
    db.close();
  }
  assert.deepEqual(listUpgradeBackups(dir).map((info) => info.appVersion), ['0.9.0', '0.8.0']);
  assert.ok(existsSync(upgradeBackupFile(dir, ID)!));
});
