// Safety copies of the whole database (repair/safety-copies.ts, repair/service.ts restore): a restore refuses a copy
// newer than this app's schema and moves nothing; the set-aside folders are pruned to KEEP_REPLACED at each restore
// (never the one just made).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertReplacement, interruptWriter } from '../db/interrupted-sqlite.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { backupDir, ensurePreUpgradeBackup, openDatabase } from '../../../src/runtime/db/upgrade.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';
import { KEEP_REPLACED, pruneReplaced, replacedFolders } from '../../../src/runtime/repair/safety-copies.ts';
import type { Host } from '../../../src/runtime/host.ts';
import type { StartProblem } from '../../../src/shared/model/repair.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

function tempData(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-safety-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** Old data (schema 113) migrated once by 0.9.0: one pre-update copy '0.9.0-s113'. */
function upgraded(dir: string): void {
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  migrate(db, { until: 113 });
  db.close();
  openDatabase({ file, dataDir: dir, version: '0.9.0', now: () => 1_000 }).close();
}

function service(dir: string, restarts: { n: number }, now = () => Date.UTC(2026, 9, 23, 10)): RepairService {
  const problem: StartProblem = { code: 'schema_newer', version: '0.9.0', at: 1 };
  const host = { restart: async () => { restarts.n++; }, openPath: async () => {} } as unknown as Pick<Host, 'restart' | 'openPath'>;
  return new RepairService({ dataDir: dir, version: '0.9.0', host, journal: new BootJournal({ dataDir: dir }), problem, now });
}

test('a copy newer than this app is refused and nothing moves', async (t) => {
  const dir = tempData(t);
  upgraded(dir);
  const id = `1.2.0-s${SCHEMA_VERSION + 3}`;
  writeFileSync(path.join(backupDir(dir), `${id}.db`), 'x');
  writeFileSync(path.join(backupDir(dir), `${id}.json`), JSON.stringify({ id, appVersion: '1.2.0', schema: SCHEMA_VERSION + 3, bytes: 1, createdAt: 2_000 }));
  const restarts = { n: 0 };
  await assert.rejects(service(dir, restarts).restore(id), (error: unknown) => error instanceof WorkforceError && error.code === 'conflict' && /newer version/.test(error.message));
  assert.equal(restarts.n, 0);
  assert.deepEqual(replacedFolders(dir), [], 'the live data was not moved');
  assert.ok(existsSync(path.join(dir, 'workforce.db')));
});

test('restores keep only the newest set-aside folders (never the one just made)', async (t) => {
  const dir = tempData(t);
  upgraded(dir);
  const restarts = { n: 0 };
  let now = Date.UTC(2026, 9, 23, 10);
  const kept: string[] = [];
  for (let index = 0; index < KEEP_REPLACED + 2; index++) {
    now += 60_000;
    kept.push((await service(dir, restarts, () => now).restore('0.9.0-s113')).kept);
    utimesSync(path.join(kept[index], 'workforce.db'), new Date(now), new Date(now)); // data last written at that restore
  }
  assert.equal(restarts.n, KEEP_REPLACED + 2);
  assert.deepEqual(replacedFolders(dir).map((folder) => folder.path), kept.slice(-KEEP_REPLACED).reverse());
  assert.equal(pruneReplaced(dir, kept.at(-1)!), 0, 'nothing more to prune');
});


test('repair restore clears initiating account metadata on the installed copy only', async (t) => {
  const dir = tempData(t);
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  migrate(db);
  db.run(`INSERT INTO runs (id, agent_id, trigger, status, initiator_person_id)
    VALUES ('synthetic-run', 'agent', 'message', 'done', 'per_fixture')`);
  const copy = ensurePreUpgradeBackup(db, { from: SCHEMA_VERSION, file, dataDir: dir, version: '0.9.0', freeBytes: () => undefined });
  db.close();

  const restarts = { n: 0 };
  await service(dir, restarts).restore(copy.id);
  const restored = new Db(file);
  try {
    assert.equal(restored.get("SELECT initiator_person_id FROM runs WHERE id = 'synthetic-run'")?.initiator_person_id, null);
    assert.equal(restored.get("SELECT status FROM runs WHERE id = 'synthetic-run'")?.status, 'done');
    assert.equal(restarts.n, 1);
  } finally { restored.close(); }
  const original = new Db(path.join(backupDir(dir), copy.id + '.db'));
  try { assert.equal(original.get("SELECT initiator_person_id FROM runs WHERE id = 'synthetic-run'")?.initiator_person_id, 'per_fixture'); }
  finally { original.close(); }
});

test('repair refuses snapshot and active sidecars without moving either set', async (t) => {
  const dir = tempData(t);
  upgraded(dir);
  const restarts = { n: 0 };
  const id = '0.9.0-s113';
  const live = path.join(dir, 'workforce.db');
  const original = readFileSync(live);
  const suffixes = ['-journal', '-wal', '-shm'];
  for (const suffix of suffixes) writeFileSync(live + suffix, suffix);
  for (const suffix of suffixes) {
    const file = path.join(backupDir(dir), id + '.db' + suffix);
    writeFileSync(file, 'synthetic sidecar');
    await assert.rejects(service(dir, restarts).restore(id), { code: 'conflict' });
    assert.deepEqual(readFileSync(live), original);
    assert.equal(restarts.n, 0);
    rmSync(file);
  }
  await assert.rejects(service(dir, restarts).restore(id), { code: 'conflict' });
  assert.deepEqual(readFileSync(live), original);
  for (const suffix of suffixes) assert.equal(readFileSync(live + suffix, 'utf8'), suffix);
  assert.equal(restarts.n, 0);
});

test('repair refuses a non-file sidecar', async (t) => {
  const dir = tempData(t);
  upgraded(dir);
  const restarts = { n: 0 };
  const live = path.join(dir, 'workforce.db');
  const original = readFileSync(live);
  mkdirSync(live + '-journal');
  await assert.rejects(service(dir, restarts).restore('0.9.0-s113'), { code: 'conflict' });
  assert.deepEqual(readFileSync(live), original);
  assert.equal(restarts.n, 0);
});

for (const mode of ['DELETE', 'WAL'] as const) {
  test(`repair preserves interrupted ${mode} recovery and installs a clean copy after recovery`, async (t) => {
    const dir = tempData(t);
    upgraded(dir);
    const live = path.join(dir, 'workforce.db');
    const recover = interruptWriter(live, mode);
    const restarts = { n: 0 };
    const repair = service(dir, restarts);
    await assert.rejects(repair.restore('0.9.0-s113'), { code: 'conflict' });
    assert.equal(restarts.n, 0);
    assert.deepEqual(replacedFolders(dir), []);
    recover();
    await repair.restore('0.9.0-s113');
    assert.equal(restarts.n, 1);
    assertReplacement(live);
  });
}
