// Round 80 E+F: a progress "1%" is one percent (not complete), and a step keeps its detail
// whenever a heading other than the text supplied the title.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';

function shaped(spec: object) {
  const r = validateBlock(spec);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.block as unknown as Record<string, any>;
}
const progress = (value: unknown) => shaped({ type: 'progress', label: 'Upload', value }).value;
const step = (item: unknown) => shaped({ type: 'steps', items: [item] }).items[0];

test('E: "1%" is one percent; numeric 1 stays complete; "45%" and 45 stay 0.45', () => {
  assert.equal(progress('1%'), 0.01);
  assert.equal(progress(1), 1);
  assert.equal(progress('45%'), 0.45);
  assert.equal(progress(45), 0.45);
  assert.equal(progress('100%'), 1);
});

test('F: a label title keeps its text; a title+text step is unchanged; a text-only item is not repeated', () => {
  assert.deepEqual(step({ label: 'Restore', text: 'Use a copy only', status: 'active' }), { title: 'Restore', text: 'Use a copy only', status: 'active' });
  assert.deepEqual(step({ name: 'Restore', detail: 'Use a copy only' }), { title: 'Restore', text: 'Use a copy only' });
  assert.deepEqual(step({ title: 'Copy', text: 'Before editing' }), { title: 'Copy', text: 'Before editing' });
  assert.deepEqual(step({ text: 'Only text' }), { title: 'Only text' });
});
