// When a company that stands still may end itself (shared/model/company-rest.ts): 30 minutes without a break, nothing
// that keeps it awake, and its next event far enough away.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REST_AFTER_MS, REST_GAP_MS, REST_MARGIN_MS, restStep, type RestFacts, type Still } from '../../../src/shared/model/company-rest.ts';

const T0 = Date.UTC(2026, 11, 23, 12);
const MINUTE = 60_000;
const quiet: RestFacts = { busy: [], next: null, mark: 'a' };

/** Looks once a minute from T0 for `minutes`; `at` names what a look finds. The minute of the first rest, or undefined. */
function restsAfter(minutes: number, at: (minute: number) => RestFacts | undefined = () => quiet): number | undefined {
  let still: Still | undefined;
  for (let minute = 0; minute <= minutes; minute++) {
    const step = restStep(still, at(minute), T0 + minute * MINUTE);
    if (step.rest) return minute;
    still = step.still;
  }
  return undefined;
}

test('a still company rests after 30 minutes, not before', () => {
  assert.equal(REST_AFTER_MS, 30 * MINUTE);
  assert.equal(restsAfter(29), undefined);
  assert.equal(restsAfter(60), 30);
});

test('anything that keeps it awake starts the 30 minutes again', () => {
  assert.equal(restsAfter(60, (minute) => (minute === 20 ? { ...quiet, busy: ['call'] } : quiet)), 51);
  assert.equal(restsAfter(120, () => ({ ...quiet, busy: ['window'] })), undefined);
});

test('work between two looks starts the time again: the pulse changed', () => {
  assert.equal(restsAfter(60, (minute) => ({ ...quiet, mark: minute < 20 ? 'a' : 'b' })), 50);
});

test('no answer counts as busy', () => {
  assert.deepEqual(restStep({ since: 0, mark: 'a', seen: T0 }, undefined, T0), { rest: false, why: ['unknown'] });
  assert.equal(restsAfter(60, (minute) => (minute === 10 ? undefined : quiet)), 41);
});

test('a look that came too late proves nothing about the time between', () => {
  const before: Still = { since: T0 - 2 * REST_AFTER_MS, mark: 'a', seen: T0 };
  assert.equal(restStep(before, quiet, T0 + REST_GAP_MS).rest, true);
  assert.equal(restStep(before, quiet, T0 + REST_GAP_MS + 1).rest, false);
  assert.equal(restStep(before, quiet, T0 - 1).rest, false, 'the clock was set back');
});

test('the next event must be further away than the margin', () => {
  const before: Still = { since: T0 - REST_AFTER_MS, mark: 'a', seen: T0 };
  const next = (at: number) => restStep(before, { ...quiet, next: at }, T0);
  assert.equal(next(T0 + REST_MARGIN_MS + 1).rest, true);
  assert.deepEqual(next(T0 + REST_MARGIN_MS), { rest: false, why: ['next'] });
  assert.deepEqual(next(T0 - 1), { rest: false, why: ['next'] }, 'an event that is due now');
  assert.deepEqual(next(Number.NaN), { rest: false, why: ['next'] }, 'an unreadable time');
});
