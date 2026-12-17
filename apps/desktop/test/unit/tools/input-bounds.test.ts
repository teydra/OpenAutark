// R82 A+B: tool input bounds (tools/validate.ts) – string lengths count Unicode code points, and an integer-only
// input never takes a decimal string with a nonzero fraction. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coerce, validate } from '../../../src/runtime/tools/validate.ts';
import type { JsonSchema } from '../../../src/runtime/tools/types.ts';

const text: JsonSchema = { type: 'string', minLength: 1, maxLength: 300 };
const integer: JsonSchema = { type: 'integer', minimum: 1 };

test('A: 299 letters and one emoji fit 300 characters; 301 letters do not', () => {
  assert.deepEqual(validate('a'.repeat(299) + '📄', text), []);
  assert.equal(validate('a'.repeat(301), text).length, 1);
  assert.equal(validate('', text).length, 1);
});

test('B: a decimal with a nonzero fraction is not rounded into an integer', () => {
  assert.equal(coerce('1.0000000000000001', integer), '1.0000000000000001');
  assert.equal(coerce('1.5', integer), '1.5');
  assert.equal(coerce('2', integer), 2);
  assert.equal(coerce('2.0', integer), 2);
  assert.equal(coerce('1.0000000000000001', { type: 'number' }), 1);
});
