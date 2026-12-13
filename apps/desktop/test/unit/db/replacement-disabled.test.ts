// Exercise shipped defaults in a process without the synthetic replacement mock.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { companyOwnership, startupOwnership } from '../../../src/host/company-ownership.ts';
import { moveAsideOldProfile, stageFreshStart } from '../../../src/main/old-profile.ts';
import { applyPendingRestore, stageRestore, RESTORE_MARKER } from '../../../src/runtime/portability/restore.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';
import { MemoryLogger } from '../fakes.ts';

test('unverified clients disable replacement even when a raw reader is invisible to the lease', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-disabled-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'company');
  mkdirSync(dir);
  const file = path.join(dir, 'workforce.db');
  using raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE meta(key, value); INSERT INTO meta VALUES('schema',90); BEGIN; SELECT * FROM meta");
  const original = readFileSync(file);
  const disabled = /Replacement disabled/;
  {
    using lease = companyOwnership(dir, 'exclusive');
    assert.throws(() => lease.beginReplacement(root), disabled);
  }
  assert.equal(moveAsideOldProfile({ dataDir: dir, version: 'test' }).kind, 'held');
  assert.throws(() => stageFreshStart(dir, 'test'), disabled);
  assert.throws(() => stageRestore(dir, root, 1), disabled);
  const repair = new RepairService({
    dataDir: dir, journal: new BootJournal({ dataDir: dir }), version: 'test',
    problem: { code: 'migration_failed', version: 'test', at: 1 },
    host: { openPath: async () => {}, restart: async () => assert.fail('unexpected restart') },
  });
  await assert.rejects(repair.restore('copy'), disabled);
  assert.deepEqual(readdirSync(dir), ['workforce.db']);
  writeFileSync(path.join(dir, RESTORE_MARKER), 'pending');
  assert.throws(() => startupOwnership(dir), disabled);
  assert.throws(() => applyPendingRestore(dir, new MemoryLogger()), disabled);
  assert.equal(readFileSync(path.join(dir, RESTORE_MARKER), 'utf8'), 'pending');
  assert.deepEqual(readFileSync(file), original);
  assert.equal(existsSync(path.join(root, '.company.workforce-replacing')), false);
});
