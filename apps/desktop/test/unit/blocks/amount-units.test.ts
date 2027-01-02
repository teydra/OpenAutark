// Round 80 A+B: a money amount keeps its k/m magnitude and an adjacent currency code ("CHF12.50").
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAmount } from '../../../src/shared/blocks/coerce.ts';

test('A: a k/m suffix survives the currency separation', () => {
  assert.deepEqual(normalizeAmount('$1.5k'), { value: 1500, currency: 'USD' });
  assert.deepEqual(normalizeAmount('2m EUR'), { value: 2_000_000, currency: 'EUR' });
  assert.deepEqual(normalizeAmount('1.5k USD'), { value: 1500, currency: 'USD' });
});
