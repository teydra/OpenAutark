// The one waiting rule (src/shared/flow/again.ts, Einfach-Runde 29.11.2026): first × 2^(tries−1), capped at the pace's
// max, a longer hint from the other side wins, a try count below 1 counts as 1.
// Owns: these assertions only. Never: a timer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { againIn, jittered, PACE } from '../../../src/shared/flow/again.ts';
import { pullAgainIn } from '../../../src/runtime/devices/sync/pull.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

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

test('jittered spreads a wait by ±20 %, a bad random counts as the middle', () => {
  assert.equal(jittered(10_000, () => 0), 8_000);
  assert.equal(jittered(10_000, () => 1), 12_000);
  assert.equal(jittered(10_000, () => 0.5), 10_000);
  assert.equal(jittered(10_000, () => Number.NaN), 10_000);
  assert.equal(jittered(10_000, () => -4), 8_000, 'clamped below');
  assert.equal(jittered(10_000, () => 7), 12_000, 'clamped above');
  const seen = new Set<number>();
  for (let i = 0; i < 200; i++) {
    const ms = jittered(30_000);
    assert.ok(ms >= 24_000 && ms <= 36_000, String(ms));
    seen.add(ms);
  }
  assert.ok(seen.size > 20, 'Math.random really spreads the waits');
});

test('a sync pull goes again at the link pace after a drop, at the work pace after a refusal (17.12.2026: 921× every 30 s)', () => {
  const middle = () => 0.5;
  assert.equal(pullAgainIn(1, new Error('The phone did not answer in time'), middle), 1_000);
  assert.equal(pullAgainIn(10, undefined, middle), 30_000, 'a drop caps at 30 s');
  const refused = new WorkforceError('forbidden', 'That device placed this one in the company, but it may not place this device.');
  assert.equal(pullAgainIn(1, refused, middle), 60_000, 'a refusal waits a minute first');
  assert.equal(pullAgainIn(3, refused, middle), 240_000);
  assert.equal(pullAgainIn(50, refused, middle), 30 * 60_000, 'and at most 30 min');
  assert.equal(pullAgainIn(1, new WorkforceError('timeout', 'slow'), middle), 1_000, 'another code is a drop');
});
