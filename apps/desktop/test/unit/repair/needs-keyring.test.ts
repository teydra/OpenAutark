import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsKeyring } from '../../../src/shared/model/repair.ts';

test('needsKeyring recognizes only the two keyring repair codes', () => {
  assert.equal(needsKeyring('keyring_unavailable'), true);
  assert.equal(needsKeyring('keyring_locked'), true);
  assert.equal(needsKeyring('crash_loop'), false);
  assert.equal(needsKeyring(undefined), false);
  assert.equal(needsKeyring('keyring_future_code'), false);
});
