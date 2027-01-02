// Table shaping: named (object) rows are read by key, never by position (a null cell stays blank);
// inferred headings are the ordered union of keys over all retained rows; explicit columns stay as given.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUiFence } from '../../../src/shared/blocks/parse.ts';
import { LIMITS } from '../../../src/shared/blocks/catalog.ts';

function table(rows: unknown[], columns?: unknown[]) {
  const [result] = parseUiFence(JSON.stringify({ type: 'table', rows, ...(columns ? { columns } : {}) }));
  assert.ok(result.ok, result.ok ? '' : result.error);
  const block = result.block as unknown as { columns: { key: string; label: string }[]; rows: string[][] };
  return { headers: block.columns.map(c => c.label), rows: block.rows };
}

test('A: a null cell stays blank and does not borrow the next value', () => {
  const t = table([{ name: 'Bea', paid: 80, due: null }], ['name', 'due', 'paid']);
  assert.deepEqual(t.rows, [['Bea', '', '80']]);
});

test('A: key order inside a named row does not change what a column shows', () => {
  const columns = ['name', 'due', 'paid'];
  const a = table([{ name: 'Bea', due: 20, paid: 80 }], columns).rows;
  const b = table([{ paid: 80, name: 'Bea', due: 20 }], columns).rows;
  assert.deepEqual(a, [['Bea', '20', '80']]);
  assert.deepEqual(b, a);
});

test('H: a field that first appears on a later row becomes a column', () => {
  const t = table([{ name: 'Bea' }, { name: 'Ada', overdue: 700 }]);
  assert.deepEqual(t.headers, ['name', 'overdue']);
  assert.deepEqual(t.rows, [['Bea', ''], ['Ada', '700']]);
});
