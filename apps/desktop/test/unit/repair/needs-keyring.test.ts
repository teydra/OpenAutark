import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeQuits, needsKeyring, type StartProblemCode } from '../../../src/shared/model/repair.ts';

test('needsKeyring recognizes only the two keyring repair codes', () => {
  assert.equal(needsKeyring('keyring_unavailable'), true);
  assert.equal(needsKeyring('keyring_locked'), true);
  assert.equal(needsKeyring('crash_loop'), false);
  assert.equal(needsKeyring(undefined), false);
  assert.equal(needsKeyring('keyring_future_code'), false);
});

test('closing the window over the start notice quits, except where Autark goes on by itself', () => {
  const over = (code: StartProblemCode) => closeQuits({ active: true, problem: { code, version: '0.3.0', at: 1 } });
  for (const code of ['keyring_unavailable', 'backup_failed', 'backup_not_opened', 'device_key_unavailable', 'migration_failed'] as const) assert.equal(over(code), true, code);
  assert.equal(over('keyring_locked'), false, 'its password window is open');
  assert.equal(over('crash_loop'), false, 'it starts again in two minutes');
  assert.equal(closeQuits({ active: false }), false, 'a normal start: the app goes on in the tray');
});
