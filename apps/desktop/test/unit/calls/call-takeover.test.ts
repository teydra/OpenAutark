import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayTakeOver } from '../../../src/shared/model/call-takeover.ts';

test('takeover requires the same known stable person id', () => {
  assert.equal(mayTakeOver('per_a', 'per_a'), true);
  assert.equal(mayTakeOver('per_a', 'per_b'), false);
  assert.equal(mayTakeOver(undefined, undefined), false);
  assert.equal(mayTakeOver(null, 'per_a'), false);
  assert.equal(mayTakeOver('per_a', undefined), false);
  assert.equal(mayTakeOver('', ''), false);
});
