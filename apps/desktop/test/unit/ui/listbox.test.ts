// Custom Select rules: APG select-only combobox keys, type-ahead and list placement.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldLabel, listKey, typeAhead } from '../../../src/ui/lib/listbox.ts';

const at = (active: number) => ({ open: true, active });

test('open: arrows move and stop at the ends, pages jump by ten', () => {
  assert.deepEqual(listKey(at(1), { key: 'ArrowDown' }, 5, 1).state, at(2));
  assert.deepEqual(listKey(at(4), { key: 'ArrowDown' }, 5, 1).state, at(4));
  assert.deepEqual(listKey(at(0), { key: 'ArrowUp' }, 5, 1).state, at(0));
  assert.deepEqual(listKey(at(3), { key: 'Home' }, 5, 1).state, at(0));
  assert.deepEqual(listKey(at(0), { key: 'End' }, 5, 1).state, at(4));
  assert.deepEqual(listKey(at(2), { key: 'PageDown' }, 40, 1).state, at(12));
  assert.deepEqual(listKey(at(35), { key: 'PageDown' }, 40, 1).state, at(39));
  assert.deepEqual(listKey(at(5), { key: 'PageUp' }, 40, 1).state, at(0));
});

test('type-ahead: first match, repeated letters cycle, longer strings refine, accents fold', () => {
  const labels = ['Amsterdam', 'Berlin', 'Bern', 'Brussels', 'Über', 'Zürich'];
  assert.equal(typeAhead(labels, 'b', -1), 1);
  assert.equal(typeAhead(labels, 'b', 1), 2);
  assert.equal(typeAhead(labels, 'bb', 2), 3);
  assert.equal(typeAhead(labels, 'bbb', 3), 1, 'cycles back to the first B');
  assert.equal(typeAhead(labels, 'ber', 1), 1, 'the active option still matches');
  assert.equal(typeAhead(labels, 'bern', 1), 2);
  assert.equal(typeAhead(labels, 'u', 0), 4);
  assert.equal(typeAhead(labels, 'Z', 0), 5);
  assert.equal(typeAhead(labels, 'x', 0), -1);
  assert.equal(typeAhead([], 'a', 0), -1);
  assert.equal(foldLabel('Zürich'), 'zurich');
});
