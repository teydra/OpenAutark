// The plans of the phone's top row as numbers (ui/shell/plan-rings.ts): whose turn it is, what is left before a plan stops
// and when it is back, and the one plan the closed icon shows.
// Owns: these assertions. Never: draws.

import test from 'node:test';
import assert from 'node:assert/strict';
import { planNow, planTurns, waitInOne } from '../../../src/ui/shell/plan-rings.ts';
import type { UsageSummary } from '../../../src/shared/model/providers.ts';

const NOW = Date.parse('2026-12-26T20:00:00Z');
const plan = (id: string, provider: UsageSummary['provider'], week: number | undefined, more: Partial<UsageSummary> = {}): UsageSummary =>
  ({ accountId: id, provider, label: id, active: false, ...(week === undefined ? {} : { weeklyRemainingPercent: week }), ...more });
const fiveHours = (left: number, resetsAt = NOW + 3_600_000) => ({ readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 100 - left, resetsAt }] });

test('the plan in use is its provider\'s first turn, the others follow in the order they came in', () => {
  const turns = planTurns([plan('a', 'claude', 10), plan('b', 'claude', 60, { active: true }), plan('c', 'codex', 90, { active: true }), plan('d', 'claude', 80)], NOW);
  assert.deepEqual(turns.map((one) => [one.entry.accountId, one.turn]), [['b', 0], ['c', 0], ['a', 1], ['d', 2]]);
});

test('a plan shows what is left before the plan stops: the smaller of the 5-hour and the weekly share', () => {
  const [both, week, five] = planTurns([
    plan('both', 'claude', 80, { active: true, limits: fiveHours(30) }),
    plan('week', 'codex', 45, { active: true }),
    plan('five', 'gemini' as UsageSummary['provider'], undefined, { active: true, limits: fiveHours(70) }),
  ], NOW);
  assert.deepEqual([both!.left, week!.left, five!.left], [30, 45, 70]);
});

test('no reading is no plan; a passed reset is no number', () => {
  assert.deepEqual(planTurns([plan('none', 'claude', undefined)], NOW), []);
  const [old] = planTurns([plan('old', 'claude', 5, { weeklyResetsAt: NOW - 1 })], NOW);
  assert.equal(old!.left, undefined);
  assert.equal(old!.resetsAt, undefined);
  const [blank] = planTurns([plan('blank', 'claude', undefined, { limits: fiveHours(NaN) })], NOW);
  assert.equal(blank!.left, undefined, 'a window without its share is unknown, not NaN');
});

test('the reset is the one of the limit that stops the plan first; on a tie the later one, for the plan is not back before it', () => {
  const week = NOW + 3 * 86_400_000;
  const five = NOW + 3_600_000;
  const resets = (weekLeft: number, fiveLeft: number, weeklyResetsAt: number | undefined = week) =>
    planTurns([plan('one', 'claude', weekLeft, { weeklyResetsAt, limits: fiveHours(fiveLeft, five) })], NOW)[0]!.resetsAt;
  assert.equal(resets(80, 30), five);
  assert.equal(resets(20, 30), week);
  assert.equal(resets(0, 0), week);
  assert.equal(resets(0, 0, NOW + 900_000), five, 'the week is back first, the plan only with its 5 hours');
  const [open] = planTurns([plan('open', 'claude', 0, { limits: fiveHours(0, five) })], NOW);
  assert.deepEqual([open!.left, open!.resetsAt], [0, undefined], 'one reset unknown: no time is promised');
  const [full] = planTurns([plan('full', 'claude', 100, { weeklyResetsAt: week, limits: { readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 0 }] } })], NOW);
  assert.deepEqual([full!.left, full!.resetsAt], [100, week], 'nothing is used up: the known reset stands');
});

test('the closed icon shows one plan: the first in use with a known share, else the first in turn', () => {
  const shown = (list: UsageSummary[]) => planNow(planTurns(list, NOW))?.entry.accountId;
  assert.equal(shown([plan('next', 'claude', 90), plan('used', 'claude', 20, { active: true }), plan('other', 'codex', 50, { active: true })]), 'used');
  assert.equal(shown([plan('unknown', 'claude', 5, { active: true, weeklyResetsAt: NOW - 1 }), plan('known', 'codex', 50, { active: true })]), 'known');
  assert.equal(shown([plan('first', 'claude', 40), plan('second', 'claude', 90)]), 'first');
  assert.equal(shown([]), undefined);
});

test('after the plan in use the turns follow the router\'s order (rank), whatever the order of the list', () => {
  const turns = planTurns([plan('late', 'claude', 80, { rank: 2 }), plan('used', 'claude', 60, { active: true, rank: 1 }), plan('soon', 'claude', 10, { rank: 0 })], NOW);
  assert.deepEqual(turns.map((one) => [one.entry.accountId, one.turn]), [['used', 0], ['soon', 1], ['late', 2]]);
});

test('the time to a reset is one rounded unit, none once it has passed', () => {
  const [minute, hour] = [60_000, 3_600_000];
  const said = [-1, 42 * minute, 2 * hour + 5 * minute, 2 * hour + 55 * minute, 23 * hour + 40 * minute, 61 * hour].map((ms) => waitInOne(NOW + ms, NOW));
  assert.deepEqual(said, [undefined, '42m', '2h', '3h', '1d', '3d']);
});
