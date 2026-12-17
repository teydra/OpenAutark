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

test('A: a missing key is blank, a real 0 and false stay', () => {
  const t = table([{ name: 'Bea', paid: 0, ok: false }], ['name', 'due', 'paid', 'ok']);
  assert.deepEqual(t.rows, [['Bea', '', '0', 'false']]);
});

test('A: object columns read by key, label only when the key is absent', () => {
  const columns = [{ key: 'n', label: 'Name' }, { key: 'd', label: 'Due' }];
  const t = table([{ n: 'Bea', Due: 5, d: 7 }, { n: 'Ada', Due: 9 }], columns);
  assert.deepEqual(t.rows, [['Bea', '7'], ['Ada', '9']]);
});

test('A: array rows keep positional lookup, also with explicit columns', () => {
  assert.deepEqual(table([['Bea', 20, 80]], ['name', 'due', 'paid']).rows, [['Bea', '20', '80']]);
  assert.deepEqual(table([['Bea', null, 0], ['Ada']], ['name', 'due', 'paid']).rows, [['Bea', '', '0'], ['Ada', '', '']]);
});

test('H: a field that first appears on a later row becomes a column', () => {
  const t = table([{ name: 'Bea' }, { name: 'Ada', overdue: 700 }]);
  assert.deepEqual(t.headers, ['name', 'overdue']);
  assert.deepEqual(t.rows, [['Bea', ''], ['Ada', '700']]);
});

test('H: inferred columns are the ordered union of keys, first appearance wins', () => {
  const t = table([{ a: 1, b: 2 }, { c: 3, a: 4 }, { d: 5 }]);
  assert.deepEqual(t.headers, ['a', 'b', 'c', 'd']);
  assert.deepEqual(t.rows, [['1', '2', '', ''], ['4', '', '3', ''], ['', '', '', '5']]);
});

test('H: explicit columns stay authoritative, no union', () => {
  const t = table([{ name: 'Bea' }, { name: 'Ada', overdue: 700 }], ['name']);
  assert.deepEqual(t.headers, ['name']);
  assert.deepEqual(t.rows, [['Bea'], ['Ada']]);
});

test('H: rows cut by the limit do not add columns', () => {
  const rows: unknown[] = Array.from({ length: LIMITS.tableRows }, () => ({ name: 'x' }));
  rows.push({ name: 'late', extra: 1 });
  assert.deepEqual(table(rows).headers, ['name']);
});

test('H: array rows after objects do not break inference', () => {
  const t = table([['x'], { name: 'Bea' }]);
  assert.deepEqual(t.headers, ['name']);
});
