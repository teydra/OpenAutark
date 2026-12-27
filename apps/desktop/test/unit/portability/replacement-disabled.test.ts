// Exercise production policy without the synthetic replacement mock.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { companyOwnership, replacementEnabled, replacementPolicy, RESTORE_MARKER } from '../../../src/host/company-ownership.ts';
import { restoreAtStart } from '../../../src/runtime/compose/lifecycle.ts';
import { replaceDatabase } from '../../../src/runtime/db/replacement.ts';
import { applyPendingRestore, stageRestore } from '../../../src/runtime/portability/restore.ts';
import { disabled, unchanged } from '../db/replacement-refusal.ts';
import { portabilityFixture } from './fixture.ts';

// Restore and Import open a backup as a new company beside this one (new-company.test.ts); replacing one in place stays closed.
test('an in-place restore cannot be staged and a pending request is not consumed', async t => {
  assert.equal(replacementPolicy.verified(), false);
  assert.equal(replacementEnabled(), false);
  const f = portabilityFixture({ fileDb: true });
  t.after(() => f.cleanup());
  const first = f.paths.data;
  const backup = await f.portability.backup(path.join(f.root, 'backup'));
  f.db.close();
  const check = unchanged(f.root);
  assert.throws(() => stageRestore(first, backup.path, 1), disabled);
  check();

  writeFileSync(path.join(first, RESTORE_MARKER), JSON.stringify({ format: 'workforce-restore', version: 1, path: backup.path, stagedAt: 1 }));
  const pending = unchanged(f.root);
  await assert.rejects(restoreAtStart(f.paths, f.log, { extendBoot: async () => assert.fail('unexpected restore') }), disabled);
  assert.throws(() => applyPendingRestore(first, f.log), disabled);
  {
    using owner = companyOwnership(first, 'exclusive');
    assert.throws(() => replaceDatabase(owner, path.join(first, 'kept'), path.join(f.root, 'missing.db'), 'repair',
      () => assert.fail('unexpected completion')), disabled);
  }
  pending();
});
