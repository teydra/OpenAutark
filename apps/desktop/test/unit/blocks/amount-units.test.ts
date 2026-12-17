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

test('B: a currency code touching the number is recognized', () => {
  assert.deepEqual(normalizeAmount('CHF12.50'), { value: 12.5, currency: 'CHF' });
  assert.deepEqual(normalizeAmount('12.50CHF'), { value: 12.5, currency: 'CHF' });
  assert.deepEqual(normalizeAmount('usd 5'), { value: 5, currency: 'USD' });
});

test('control: signs, plain numbers and objects are unchanged', () => {
  assert.deepEqual(normalizeAmount('12,50 €'), { value: 12.5, currency: 'EUR' });
  assert.deepEqual(normalizeAmount('$5.99'), { value: 5.99, currency: 'USD' });
  assert.deepEqual(normalizeAmount('12 dollars'), { value: 12, currency: 'EUR' });
  assert.deepEqual(normalizeAmount(7), { value: 7, currency: 'EUR' });
  assert.deepEqual(normalizeAmount({ value: '1k', currency: 'chf' }), { value: 1000, currency: 'CHF' });
});
