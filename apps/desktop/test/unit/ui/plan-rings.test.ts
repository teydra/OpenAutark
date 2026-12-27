// The phone header's plan rings as numbers (ui/shell/plan-rings.ts). Stanislaus 26.12.2026: the plans in use outside, their
// arcs over each other with the largest underneath, the plans that come after them on the rings inside.
// Owns: these assertions. Never: draws.

import test from 'node:test';
import assert from 'node:assert/strict';
import { planArcs, planTurns, RINGS } from '../../../src/ui/shell/plan-rings.ts';
import type { UsageSummary } from '../../../src/shared/model/providers.ts';

const NOW = Date.parse('2026-12-26T20:00:00Z');
const plan = (id: string, provider: UsageSummary['provider'], week: number | undefined, more: Partial<UsageSummary> = {}): UsageSummary =>
  ({ accountId: id, provider, label: id, active: false, ...(week === undefined ? {} : { weeklyRemainingPercent: week }), ...more });
const fiveHours = (left: number, resetsAt = NOW + 3_600_000) => ({ readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 100 - left, resetsAt }] });

test('the plan in use is its provider\'s first turn, the others follow in the order they came in', () => {
  const turns = planTurns([plan('a', 'claude', 10), plan('b', 'claude', 60, { active: true }), plan('c', 'codex', 90, { active: true }), plan('d', 'claude', 80)], NOW);
  assert.deepEqual(turns.map((one) => [one.entry.accountId, one.turn]), [['b', 0], ['c', 0], ['a', 1], ['d', 2]]);
});

test('an arc shows what is left before the plan stops: the smaller of the 5-hour and the weekly share', () => {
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
  assert.deepEqual(planArcs([old!]), [[]], 'the ring is drawn, with no arc');
});

test('a ring\'s arcs are painted largest first, and one that would hide the arc underneath is drawn narrower', () => {
  const [outer] = planArcs(planTurns([
    plan('low', 'claude', 30, { active: true }),
    plan('high', 'codex', 70, { active: true }),
    plan('near', 'gemini' as UsageSummary['provider'], 66, { active: true }),
  ], NOW));
  assert.deepEqual(outer!.map((arc) => arc.plan.entry.accountId), ['high', 'near', 'low']);
  assert.equal(outer![0]!.width, RINGS[0].width);
  assert.ok(outer![1]!.width < outer![0]!.width, '66 over 70: narrower, so both show');
  assert.equal(outer![2]!.width, RINGS[0].width, '30 over 66: far enough apart');
});

test('later turns sit on the rings inside; more turns than rings stay in the list alone; no plans, no rings', () => {
  const turns = planTurns(['one', 'two', 'three', 'four'].map((id, i) => plan(id, 'claude', 90 - i * 10, { active: i === 0 })), NOW);
  assert.deepEqual(planArcs(turns).map((arcs) => arcs.map((arc) => arc.plan.entry.accountId)), [['one'], ['two'], ['three']]);
  assert.deepEqual(turns.map((one) => one.turn), [0, 1, 2, 3]);
  assert.deepEqual(planArcs([]), []);
});

test('after the plan in use the turns follow the router\'s order (rank), whatever the order of the list', () => {
  const turns = planTurns([plan('late', 'claude', 80, { rank: 2 }), plan('used', 'claude', 60, { active: true, rank: 1 }), plan('soon', 'claude', 10, { rank: 0 })], NOW);
  assert.deepEqual(turns.map((one) => [one.entry.accountId, one.turn]), [['used', 0], ['soon', 1], ['late', 2]]);
});
