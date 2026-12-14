// Exercise production policy without the synthetic replacement mock.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { companyOwnership, replacementEnabled, replacementPolicy, RESTORE_MARKER } from '../../../src/host/company-ownership.ts';
import { restoreAtStart } from '../../../src/runtime/compose/lifecycle.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { replaceDatabase } from '../../../src/runtime/db/replacement.ts';
import { importCompany } from '../../../src/runtime/portability/company.ts';
import { applyPendingRestore } from '../../../src/runtime/portability/restore.ts';
import { disabled, unchanged } from '../db/replacement-refusal.ts';
import { portabilityFixture } from './fixture.ts';

test('restore and import validate a backup but cannot stage, open a company or consume a pending request', async t => {
  assert.equal(replacementPolicy.verified(), false);
  assert.equal(replacementEnabled(), false);
  const f = portabilityFixture({ fileDb: true });
  t.after(() => f.cleanup());
  const first = f.paths.data;
  const dir = path.join(f.root, 'companies');
  const host = { app: { companies: { first, dir } }, openCompany: async () => assert.fail('unexpected company open') };
  const services = { ...f.s, host } as unknown as RuntimeServices;
  const backup = await f.portability.backup(path.join(f.root, 'backup'));
  f.db.close();
  const check = unchanged(f.root);
  for (const request of [(target: string) => f.portability.restore(target), (target: string) => importCompany(services, target)]) {
    await assert.rejects(request(path.join(f.root, 'missing')), { code: 'bad_request' });
    await assert.rejects(request(path.join(backup.path, 'manifest.json')), disabled);
    check();
  }

  writeFileSync(path.join(first, RESTORE_MARKER), JSON.stringify({ format: 'workforce-restore', version: 1, path: backup.path, stagedAt: 1 }));
  const pending = unchanged(f.root);
  await assert.rejects(restoreAtStart(f.paths, f.log, { extendBoot: async () => assert.fail('unexpected restore') }), disabled);
  assert.throws(() => applyPendingRestore(first, f.log), disabled);
  assert.equal(existsSync(dir), false);
  {
    using owner = companyOwnership(first, 'exclusive');
    assert.throws(() => replaceDatabase(owner, path.join(first, 'kept'), path.join(f.root, 'missing.db'), 'repair',
      () => assert.fail('unexpected completion')), disabled);
  }
  pending();
});
