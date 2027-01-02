// The tab strip's rules (src/ui/workspace/strip-slots.ts): a closed tab under the pointer keeps its place until the
// pointer leaves, a new tab joins at the end, the tabs share the room after "+" like Chrome's (between MIN_TAB and
// MAX_TAB), the view holds whole tabs only once even the narrowest do not fit, and a tab in view is never scrolled.
// Owns: these assertions only. Never: the DOM.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellFit, hasGhosts, MAX_TAB, MIN_TAB, NEW_TAB_CELL, placeSlots, revealTarget } from '../../../src/ui/workspace/strip-slots.ts';

const keys = (list: Array<{ key: string; ghost?: true }>) => list.map((slot) => `${slot.key}${slot.ghost ? '*' : ''}`);

test('a tab closed while the pointer is on the strip leaves an empty place; letting go removes it', () => {
  const start = placeSlots([], ['a', 'b', 'c'], false);
  assert.deepEqual(keys(start), ['a', 'b', 'c']);
  const held = placeSlots(start, ['a', 'c'], true);
  assert.deepEqual(keys(held), ['a', 'b*', 'c'], 'c stays where it was');
  assert.equal(hasGhosts(held), true);
  const closedToo = placeSlots(held, ['a'], true);
  assert.deepEqual(keys(closedToo), ['a', 'b*', 'c*'], 'the next close at the same pointer place moves nothing either');
  const released = placeSlots(closedToo, ['a'], false);
  assert.deepEqual(keys(released), ['a']);
  assert.equal(hasGhosts(released), false);
});

test('when even the narrowest tabs do not fit, the view holds whole tabs only and the strip scrolls', () => {
  const fit = cellFit(194, 2, 8); // the owner's 420 px pane in the title row: 194 px beside the frame's cells
  assert.equal(fit.count, Math.floor((194 - NEW_TAB_CELL - 2 + 2) / (MIN_TAB + 2)), 'whole tabs of at least MIN_TAB');
  assert.ok(fit.count < 8);
  assert.ok(fit.width >= MIN_TAB && fit.width < MIN_TAB + 2 + MIN_TAB);
  assert.equal(cellFit(60, 2, 3).count, 1, 'one tab when even one narrow tab hardly fits');
});
