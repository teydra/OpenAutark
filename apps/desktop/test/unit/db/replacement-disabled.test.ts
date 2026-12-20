// Exercise shipped defaults in a process without the synthetic replacement mock.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { companyOwnership, replacementEnabled, replacementPolicy, startupOwnership } from '../../../src/host/company-ownership.ts';
import { disabled, unchanged } from './replacement-refusal.ts';
import { applyPendingRestore, stageRestore, RESTORE_MARKER } from '../../../src/runtime/portability/restore.ts';
import { salvage } from '../../../src/runtime/db/quarantine.ts';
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

test('the quarantine never replaces the file: with a raw reader still in it, it stops and leaves everything as it was', t => {
  const { root, dir, file } = rawReader(t);
  const original = readFileSync(file);
  const check = unchanged(root);
  assert.throws(() => salvage({ file, dataDir: dir, reason: 'schema_older', detail: 'test', fromSchema: 90, freeBytes: () => undefined }), /locked|busy/i);
  check();
  assert.deepEqual(readFileSync(file), original, 'not emptied, not renamed');
});
