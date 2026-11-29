// The one waiting rule (src/shared/flow/again.ts, Einfach-Runde 29.11.2026): first × 2^(tries−1), capped at the pace's
// max, a longer hint from the other side wins, a try count below 1 counts as 1.
// Owns: these assertions only. Never: a timer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { againIn, PACE } from '../../../src/shared/flow/again.ts';

test('the wait doubles from the pace\'s first', () => {
  assert.deepEqual([1, 2, 3, 4].map((tries) => againIn(tries, PACE.link)), [1_000, 2_000, 4_000, 8_000]);
  assert.deepEqual([1, 2, 3].map((tries) => againIn(tries, PACE.send)), [5_000, 10_000, 20_000]);
});

test('it never exceeds the pace\'s max, however many tries', () => {
  assert.equal(againIn(6, PACE.link), 30_000);
  assert.equal(againIn(1_000, PACE.page), 10_000);
  assert.equal(againIn(Number.MAX_SAFE_INTEGER, PACE.work), 30 * 60_000);
  assert.equal(againIn(6, PACE.work), 30 * 60_000, 'work: 60 s × 32 = 32 min, capped at 30');
});

test('a hint wins only when it is longer than the wait', () => {
  assert.equal(againIn(1, PACE.link, 5_000), 5_000);
  assert.equal(againIn(3, PACE.link, 1_000), 4_000, 'a shorter hint changes nothing');
  assert.equal(againIn(3, PACE.link, 4_000), 4_000);
  assert.equal(againIn(10, PACE.link, 120_000), 120_000, 'a hint may pass the cap');
  assert.equal(againIn(2, PACE.link, Number.NaN), 2_000, 'a hint that is no number is ignored');
});

test('tries of 0, below 0 or no number count as the first', () => {
  for (const tries of [0, -3, Number.NaN, Number.NEGATIVE_INFINITY]) assert.equal(againIn(tries, PACE.page), 500, String(tries));
  assert.equal(againIn(2.9, PACE.page), 1_000, 'a fraction rounds down to the second try');
});
