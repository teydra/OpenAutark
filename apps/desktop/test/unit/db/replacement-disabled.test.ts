// Exercise shipped defaults in a process without the synthetic replacement mock.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { companyOwnership, replacementEnabled, replacementPolicy, startupOwnership } from '../../../src/host/company-ownership.ts';
import { moveAsideOldProfile, stageBringBack, stageFreshStart } from '../../../src/main/old-profile.ts';
import { disabled, unchanged } from './replacement-refusal.ts';
import { applyPendingRestore, stageRestore, RESTORE_MARKER } from '../../../src/runtime/portability/restore.ts';
import { MemoryLogger } from '../fakes.ts';

function rawReader(t: TestContext) {
  assert.equal(replacementPolicy.verified(), false);
  assert.equal(replacementEnabled(), false);
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-disabled-'));
  const dir = path.join(root, 'company');
  mkdirSync(dir);
  const file = path.join(dir, 'workforce.db');
  const raw = new DatabaseSync(file);
  t.after(() => {
    raw.close();
    rmSync(root, { recursive: true, force: true });
  });
  raw.exec("CREATE TABLE meta(key, value); INSERT INTO meta VALUES('schema',90); BEGIN; SELECT * FROM meta");
  return { root, dir, file };
}

test('unverified clients disable replacement even when a raw reader is invisible to the lease', t => {
  const { root, dir, file } = rawReader(t);
  const original = readFileSync(file);
  const check = unchanged(root);
  {
    using lease = companyOwnership(dir, 'exclusive');
    assert.throws(() => lease.beginReplacement(root), disabled);
  }
  assert.equal(moveAsideOldProfile({ dataDir: dir, version: 'test' }).kind, 'held');
  assert.throws(() => stageFreshStart(dir, 'test'), disabled);
  assert.throws(() => stageBringBack(dir, 'test', 114), disabled);
  assert.throws(() => stageRestore(dir, root, 1), disabled);
  check();
  assert.deepEqual(readdirSync(dir), ['workforce.db']);
  writeFileSync(path.join(dir, RESTORE_MARKER), 'pending');
  const pending = unchanged(root);
  assert.throws(() => startupOwnership(dir), disabled);
  assert.throws(() => applyPendingRestore(dir, new MemoryLogger()), disabled);
  assert.equal(readFileSync(path.join(dir, RESTORE_MARKER), 'utf8'), 'pending');
  assert.deepEqual(readFileSync(file), original);
  assert.equal(existsSync(path.join(root, '.company.workforce-replacing')), false);
  pending();
});

test('repair refuses before copy lookup even with an uncooperative raw reader', async t => {
  const { BootJournal } = await import('../../../src/runtime/repair/journal.ts');
  const { RepairService } = await import('../../../src/runtime/repair/service.ts');
  const { root, dir } = rawReader(t);
  companyOwnership(dir, 'exclusive').close();
  const check = unchanged(root);
  const repair = new RepairService({
    dataDir: dir, journal: new BootJournal({ dataDir: dir }), version: 'test',
    problem: { code: 'migration_failed', version: 'test', at: 1 },
    host: { openPath: async () => {}, restart: async () => assert.fail('unexpected restart'), repairFresh: async () => assert.fail('unexpected fresh start') },
  });
  assert.equal(repair.state().canStartFresh, false);
  await assert.rejects(repair.restore('copy'), disabled);
  await assert.rejects(repair.startFresh(dir), disabled);
  check();
});
