// FrameBudget: at most N live ```app frames, LRU eviction, pinning, release and unregister.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameBudget } from '../../../src/ui/blocks/frame-budget.ts';

function tracked(budget: FrameBudget, ids: string[]) {
  const state = new Map<string, boolean>();
  const events: string[] = [];
  const off = new Map<string, () => void>();
  for (const id of ids) {
    off.set(id, budget.register(id, (live) => { state.set(id, live); events.push(`${id}:${live ? 'on' : 'off'}`); }));
  }
  return { state, events, off };
}

test('evicts the least recently activated frame when full', () => {
  const budget = new FrameBudget(3);
  const { state, events } = tracked(budget, ['a', 'b', 'c', 'd', 'e']);
  for (const id of ['a', 'b', 'c']) budget.acquire(id);
  budget.acquire('d');
  assert.equal(state.get('a'), false);
  assert.deepEqual(budget.liveIds(), ['b', 'c', 'd']);
  budget.acquire('b'); // re-activation moves b to the end
  budget.acquire('e');
  assert.equal(state.get('c'), false);
  assert.deepEqual(budget.liveIds(), ['d', 'b', 'e']);
  assert.ok(events.includes('a:off') && events.includes('c:off'));
});

test('pinned frames are never evicted; all pinned → acquire fails', () => {
  const budget = new FrameBudget(2);
  const { state } = tracked(budget, ['a', 'b', 'c']);
  budget.acquire('a');
  budget.pin('a', true);
  budget.acquire('b');
  budget.acquire('c');
  assert.equal(state.get('b'), false);
  assert.deepEqual(budget.liveIds(), ['a', 'c']);
  budget.pin('c', true);
  assert.equal(budget.acquire('b'), false);
  assert.equal(budget.isLive('b'), false);
});
