// 29.11.2026 – what a 'fork' part starts without (splits/validate.ts pickOf, Split.pick): hide, hideBefore and keep are item ids as
// context.list shows them, kept with the part only for context 'fork', checked for shape and count, stored with the split row.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { part, world } from './fixture.ts';

function create(extra: Record<string, unknown>) {
  const w = world();
  return w.splits.create(w.ctx(), { goal: 'Routine', parts: [part('A', extra as never)] });
}

test('a fork part keeps hide, hideBefore and keep – trimmed, stored with the split and read back from its row', () => {
  const group = create({ context: 'fork', hide: [' t1 ', 't2'], hideBefore: 't9', keep: ['t3'] });
  assert.deepEqual(group.splits[0].pick, { hide: ['t1', 't2'], hideBefore: 't9', keep: ['t3'] });
  assert.equal(group.splits[0].context, 'fork');
});

test('a part that starts fresh drops them; a fork part naming nothing has none', () => {
  assert.equal(create({ context: 'brief', hide: ['t1'], hideBefore: 't9' }).splits[0].pick, undefined);
  assert.equal(create({ context: 'fork' }).splits[0].pick, undefined);
  assert.equal(create({ context: 'fork', hide: [] }).splits[0].pick, undefined);
});

test('ids that are no list of short texts, or more than 100 of them, are refused', () => {
  assert.throws(() => create({ context: 'fork', hide: 't1' }), /Part #1: hide must be a list of item ids/);
  assert.throws(() => create({ context: 'fork', keep: [1] }), /Part #1: keep must be a list of item ids/);
  assert.throws(() => create({ context: 'fork', hide: Array.from({ length: 101 }, (_unused, index) => `t${index}`) }), /hide names 101 items; at most 100/);
  assert.throws(() => create({ context: 'fork', hideBefore: 5 }), /hideBefore must be text/);
});
