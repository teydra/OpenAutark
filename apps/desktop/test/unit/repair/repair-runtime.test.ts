// The repair runtime over real RPC (repair/server.ts + rpc/handlers/repair.ts + repair/service.ts):
// after a failed migration the session may call only session.info and repair.*; repair.state names
// the problem and the pre-update copy; diagnostics are redacted and shown in the file manager;
// restore moves the live database aside (kept), puts the copy back, clears the problem and
// restarts; retry clears it and restarts; on a normal runtime retry/restore are refused.

import '../db/synthetic-replacement.ts';
import { assertRejected, windows } from '../db/replacement-refusal.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { openDatabase } from '../../../src/runtime/db/upgrade.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { startRepairRuntime } from '../../../src/runtime/repair/server.ts';
import { repairOf } from '../../../src/runtime/rpc/handlers/repair.ts';
import { memoryConnection } from '../rpc/memory-connection.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Host } from '../../../src/runtime/host.ts';
import type { RepairState, StartProblem } from '../../../src/shared/model/repair.ts';
import { zipBudget, zipEntries, readEntry } from '../../../src/runtime/files/zip.ts';
import { OLD_FOLDER } from '../../../src/shared/model/old-profile.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

interface Setup { dir: string; journal: BootJournal; problem: StartProblem; host: Host; restarts: () => number; opened: string[] }

/** A data folder whose migration failed: old data at schema 113, its pre-update copy, a pinned problem. */
function failedUpgrade(t: { after(fn: () => void): void }): Setup {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-repair-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  migrate(db, { until: 113 });
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_1', 'Mira', 'm', 'human', 1, 1)`);
  db.close();
  const journal = new BootJournal({ dataDir: dir, now: () => 50 });
  journal.begin('0.9.0');
  let thrown: unknown;
  try { openDatabase({ file, dataDir: dir, version: '0.9.0', now: () => 40, migrateFn: (target) => { migrate(target); throw new Error('no such column: foo (api_key=sk-test-abcdefghijklmnopqrstuv)'); } }); } catch (error) { thrown = error; }
  const problem = journal.failed(thrown, '0.9.0')!;
  mkdirSync(path.join(dir, 'logs'), { recursive: true });
  writeFileSync(path.join(dir, 'logs', 'runtime.log'), '{"msg":"runtime starting"}\n{"msg":"mail anna@example.com","token":"Bearer abcdefghijklmnopqrstuvwxyz"}\n');
  let restarts = 0;
  const opened: string[] = [];
  const host = {
    kind: 'electron', app: { version: '0.9.0', packaged: true, resourcesDir: dir, dataDir: dir, executable: 'x' },
    restart: async () => { restarts++; },
    openPath: async (target: string) => { opened.push(target); },
  } as unknown as Host;
  return { dir, journal, problem, host, restarts: () => restarts, opened };
}

function client(attach: (connection: ReturnType<typeof memoryConnection>['server']) => void) {
  const pair = memoryConnection();
  attach(pair.server);
  let id = 0;
  return async <T>(method: string, params?: unknown): Promise<T> => {
    const mine = ++id;
    const response = await new Promise<{ result?: unknown; error?: { code: string; message: string } }>((resolve) => {
      const off = pair.client.onFrame((frame) => { const reply = frame as { id?: number }; if (reply.id === mine) { off(); resolve(frame as never); } });
      pair.client.send(params === undefined ? { id: mine, method } : { id: mine, method, params });
    });
    if (response.error) throw Object.assign(new Error(response.error.message), response.error);
    return response.result as T;
  };
}

test('repair mode serves only session.info and repair.*; the state names the problem and the pre-update copy', async (t) => {
  const setup = failedUpgrade(t);
  assert.equal(setup.problem.code, 'migration_failed');
  assert.doesNotMatch(setup.problem.detail ?? '', /sk-test/, 'the error line is redacted');
  const repair = startRepairRuntime({ dataDir: setup.dir, version: '0.9.0', host: setup.host, journal: setup.journal, problem: setup.problem });
  t.after(() => repair.close());
  const call = client((connection) => repair.attach(connection));
  const session = await call<{ allowedMethods: string[] }>('session.info');
  assert.deepEqual(session.allowedMethods.sort(), ['repair.diagnostics', 'repair.download', 'repair.exportData', 'repair.releases', 'repair.restore', 'repair.retry', 'repair.startFresh', 'repair.state', 'session.info']);
  await assert.rejects(call('settings.get'), /Unknown method/);
  const state = await call<RepairState>('repair.state');
  assert.equal(state.active, true);
  assert.equal(state.problem?.code, 'migration_failed');
  assert.equal(state.problem?.dataSchema, SCHEMA_VERSION);
  assert.equal(state.appSchema, SCHEMA_VERSION);
  assert.deepEqual(state.backups.map((info) => [info.id, info.schema]), [['0.9.0-s113', 113]]);
});

test('diagnostics: one redacted file, shown in the file manager', async (t) => {
  const setup = failedUpgrade(t);
  const repair = startRepairRuntime({ dataDir: setup.dir, version: '0.9.0', host: setup.host, journal: setup.journal, problem: setup.problem });
  t.after(() => repair.close());
  const call = client((connection) => repair.attach(connection));
  const result = await call<{ path: string; bytes: number }>('repair.diagnostics');
  assert.ok(result.path.startsWith(path.join(setup.dir, 'diagnostics')));
  assert.deepEqual(setup.opened, [result.path]);
  const text = readFileSync(result.path, 'utf8');
  assert.match(text, /App version: 0\.9\.0/);
  assert.match(text, new RegExp(`Data schema: ${SCHEMA_VERSION} \\(this app: ${SCHEMA_VERSION}\\)`));
  assert.match(text, /Start problem: migration_failed/);
  assert.match(text, /0\.9\.0-s113: version 0\.9\.0, schema 113/);
  assert.match(text, /runtime starting/);
  assert.doesNotMatch(text, /anna@example\.com|abcdefghijklmnopqrstuvwxyz|sk-test-abc/, 'no addresses, tokens or keys');
});

test('restore: the live database moves aside, the copy comes back, the problem is cleared and the runtime restarts', async (t) => {
  const setup = failedUpgrade(t);
  const repair = startRepairRuntime({ dataDir: setup.dir, version: '0.9.0', host: setup.host, journal: setup.journal, problem: setup.problem });
  t.after(() => repair.close());
  const call = client((connection) => repair.attach(connection));
  if (windows) {
    for (const id of ['../../etc', '0.9.0-s113']) await assertRejected(setup.dir, () => call('repair.restore', { id }));
    assert.equal(setup.restarts(), 0);
    assert.deepEqual(setup.journal.problem('0.9.0'), setup.problem);
    return;
  }
  await assert.rejects(call('repair.restore', { id: '../../etc' }), /no longer there/);
  const result = await call<{ ok: true; kept: string }>('repair.restore', { id: '0.9.0-s113' });
  assert.equal(setup.restarts(), 1);
  assert.ok(existsSync(path.join(result.kept, 'workforce.db')), 'the replaced data is kept');
  const live = new DatabaseSync(path.join(setup.dir, 'workforce.db'), { readOnly: true });
  try {
    assert.equal((live.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string }).value, '113');
    assert.equal((live.prepare(`SELECT name FROM agents WHERE id = 'ag_1'`).get() as { name: string }).name, 'Mira');
  } finally { live.close(); }
  assert.deepEqual(setup.journal.begin('0.9.0'), { attempt: 1 }, 'the next start runs normally');
});

test('retry clears the problem and restarts; a double click does not run twice; a normal runtime refuses both', async (t) => {
  const setup = failedUpgrade(t);
  const repair = startRepairRuntime({ dataDir: setup.dir, version: '0.9.0', host: setup.host, journal: setup.journal, problem: setup.problem });
  t.after(() => repair.close());
  const call = client((connection) => repair.attach(connection));
  const [first, second] = await Promise.allSettled([call('repair.retry'), call('repair.retry')]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.equal(setup.restarts(), 1);
  assert.equal(setup.journal.problem('0.9.0'), undefined);

  const services = { paths: { data: setup.dir }, host: setup.host, clock: { now: () => 1 }, log: { debug() {}, info() {}, warn() {}, error() {} } } as unknown as RuntimeServices;
  const normal = repairOf({ services });
  assert.equal(normal.state().active, false);
  assert.deepEqual(normal.state().backups.map((info) => info.id), ['0.9.0-s113'], 'the copies are listed on a normal runtime too');
  await assert.rejects(normal.retry(), (error: unknown) => error instanceof WorkforceError && error.code === 'conflict');
  await assert.rejects(normal.restore('0.9.0-s113'), (error: unknown) => error instanceof WorkforceError && error.code === 'conflict');
  assert.equal(setup.restarts(), 1);
});

test('bridge versions match the old schema and old folder, not ordinary migration failures', async (t) => {
  const parent = mkdtempSync(path.join(os.tmpdir(), 'wf-repair-bridge-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const dataDir = path.join(parent, 'Autark');
  mkdirSync(dataDir);
  const host = failedUpgrade(t).host;
  for (const [schema, expected] of [[90, ['0.3.14']], [91, []], [102, []], [103, []]] as const) {
    const problem: StartProblem = { code: 'migration_failed', version: '0.3.31', at: 1, dataSchema: schema };
    const repair = startRepairRuntime({ dataDir, version: problem.version, host, journal: new BootJournal({ dataDir }), problem });
    const call = client(connection => repair.attach(connection));
    assert.deepEqual((await call<RepairState>('repair.state')).problem?.bridgeVersions, expected);
    repair.close();
  }
  const old = path.join(parent, OLD_FOLDER);
  mkdirSync(old);
  writeFileSync(path.join(old, 'workforce.db'), 'legacy data');
  const problem: StartProblem = { code: 'migration_failed', version: '0.3.31', at: 1, legacyFolder: true };
  const repair = startRepairRuntime({ dataDir, version: problem.version, host, journal: new BootJournal({ dataDir }), problem });
  t.after(() => repair.close());
  const call = client(connection => repair.attach(connection));
  const state = await call<RepairState>('repair.state');
  assert.equal(state.legacyDataFolder, old);
  assert.deepEqual(state.problem?.bridgeVersions, ['0.3.14']);
  const downloads = path.join(parent, 'Downloads');
  host.repairDownloads = async () => downloads;
  const zipped = readFileSync((await call<{ path: string }>('repair.exportData')).path);
  assert.equal((await readEntry(zipped, zipEntries(zipped).get('workforce.db')!, zipBudget())).toString(), 'legacy data');
});

test('export and fresh start affect only the confirmed company and cannot run together', async (t) => {
  const { dir, journal, problem, host } = failedUpgrade(t);
  const downloads = path.join(dir + '-downloads');
  t.after(() => rmSync(downloads, { recursive: true, force: true }));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  host.repairDownloads = async () => { await hold; return downloads; };
  const resets: Array<number | undefined> = [];
  host.repairFresh = async schema => { resets.push(schema); };
  writeFileSync(path.join(dir, 'workforce.db-wal'), 'retained WAL');
  writeFileSync(path.join(dir, 'workforce.db-shm'), 'transient shared memory');
  mkdirSync(path.join(dir, 'Cache'));
  writeFileSync(path.join(dir, 'Cache', 'junk'), 'cache');
  mkdirSync(path.join(dir, 'workspace', 'logs'), { recursive: true });
  writeFileSync(path.join(dir, 'workspace', 'logs', 'work.txt'), 'user file, not app log');
  symlinkSync(downloads, path.join(dir, 'link-out'), 'junction');
  const runtime = startRepairRuntime({ dataDir: dir, version: problem.version, host, journal, problem });
  t.after(() => runtime.close());
  const call = client(connection => runtime.attach(connection));
  assert.equal((await call<RepairState>('repair.state')).canStartFresh, !windows);
  await assert.rejects(call('repair.startFresh', { folder: downloads }), /Confirm this company/);
  const pending = call<{ path: string; bytes: number }>('repair.exportData');
  await assert.rejects(call('repair.startFresh', { folder: dir }), /Already working/);
  release();
  const result = await pending;
  assert.equal(path.dirname(result.path), downloads);
  assert.deepEqual(readdirSync(downloads), [path.basename(result.path)]);
  const zipped = readFileSync(result.path);
  assert.equal(zipped.length, result.bytes);
  const entries = zipEntries(zipped);
  assert.ok(entries.has('workforce.db'));
  assert.ok(entries.has('workforce.db-wal'));
  assert.ok(entries.has('workspace/logs/work.txt'));
  assert.ok(entries.has('backups/pre-upgrade/0.9.0-s113.db'));
  assert.ok([...entries.keys()].every(name => !/^(?:logs|Cache|link-out|workforce.db-shm)(?:\/|$)/.test(name)));
  if (windows) {
    await assertRejected(dir, () => call('repair.startFresh', { folder: dir }));
    assert.deepEqual(resets, []);
    return;
  }
  assert.deepEqual(await call('repair.startFresh', { folder: dir }), { ok: true });
  assert.deepEqual(resets, [problem.dataSchema]);
  await assert.rejects(call('repair.startFresh', { folder: dir }), /Already working/);
});

test('version opening is confined to official GitHub pages; browser failure falls back to the release page', async (t) => {
  const { dir, journal, problem, host } = failedUpgrade(t);
  const opened: string[] = [];
  host.openExternal = async url => {
    opened.push(url);
    if (url.includes('/download/')) throw new Error('browser unavailable');
  };
  const runtime = startRepairRuntime({ dataDir: dir, version: problem.version, host, journal, problem });
  t.after(() => runtime.close());
  const call = client(connection => runtime.attach(connection));
  await assert.rejects(call('repair.download', { version: '../../unrelated', asset: true }), /Choose an Autark version/);
  assert.deepEqual(opened, []);
  assert.deepEqual(await call('repair.download', { version: '0.3.20', asset: true }), { direct: false });
  assert.equal(opened.at(-1), 'https://github.com/teydra/OpenAutark/releases/tag/v0.3.20');
  assert.deepEqual(await call('repair.download', { version: null, asset: false }), { direct: false });
  assert.equal(opened.at(-1), 'https://github.com/teydra/OpenAutark/releases');
});

test('while the keyring keeps it waiting, Try again opens the whole app anew: a runtime restart would get the same cached answer', async (t) => {
  const setup = failedUpgrade(t);
  const before = readFileSync(setup.journal.file, 'utf8');
  let relaunches = 0;
  setup.host.repairRelaunch = async () => { relaunches++; };
  const problem: StartProblem = { code: 'keyring_locked', version: '0.9.0', at: 1 };
  const repair = startRepairRuntime({ dataDir: setup.dir, version: '0.9.0', host: setup.host, journal: setup.journal, problem });
  t.after(() => repair.close());
  const call = client((connection) => repair.attach(connection));
  assert.deepEqual(await call('repair.retry'), { ok: true });
  assert.equal(relaunches, 1);
  assert.equal(setup.restarts(), 0, 'no runtime-only restart');
  assert.equal(readFileSync(setup.journal.file, 'utf8'), before, 'the boot journal is not touched');
  await assert.rejects(call('repair.retry'), /Already working on it/, 'one relaunch per click');
  assert.equal(relaunches, 1);
});
