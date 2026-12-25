// What SWE-rebench would roughly cost for a model it has not measured (25.12.2026, Stanislaus: "cost per solved task" is
// really helpful, its column stays): the rules of scripts/model-priors/estimates.mts and their way through the feed into the
// scores agents read – always in a field of their own, never among the measured figures. Invented models, no network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedCopy } from '../../../src/runtime/models/priors-feed.ts';
import type { Effort } from '../../../src/shared/model/providers.ts';
import { estimatesOf } from '../../../../../scripts/model-priors/estimates.mts';
import { buildFeed, readJudgment, SHIPPED } from '../../../../../scripts/model-priors/generate.mts';
import type { Row } from '../../../../../scripts/model-priors/table.mts';

const cost = (test: 'arena' | 'swerebench', dollars: number, effort: Effort = 'high') => ({ test, effort, dollars });
const row = (name: string, overall: number, more: object): Row => ({ key: name.toLowerCase().replace(/[^a-z0-9]/g, ''), name, overall, effort: 'high', sources: ['epoch', 'arena'], taskCosts: [], solved: [], ...more }) as Row;
/** Measured by both tests: $1 in Arena, `factor` in SWE-rebench, which saw this share of its tasks solved. */
const both = (name: string, overall: number, factor: number, share: number) => row(name, overall, { taskCosts: [cost('arena', 1), cost('swerebench', factor)], solved: [cost('swerebench', factor / share)] });
/** Known to Arena alone. */
const only = (name: string, overall: number, dollars: number, effort: Effort = 'high') => row(name, overall, { effort, taskCosts: [cost('arena', dollars, effort)] });
/** Five models both tests know: middle factor 0.3, and 40 % of the tasks solved at an overall score of 40, 10 more with every 5 points. */
const OTHERS = ['A', 'B', 'C', 'D', 'E'].map((name, index) => both(`${name} 1`, 40 + 5 * index, 0.1 * (index + 1), 0.4 + 0.1 * index));
const estimateOf = (...rows: Row[]) => estimatesOf(rows)[0];

test('per task: its cost in Arena times what the two tests differ by – for the version before it, else for the middle of five models', () => {
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 2), ...OTHERS)?.taskCosts, [cost('swerebench', 0.6)], 'the middle factor, 0.3');
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 2), both('Nova 6.2', 50, 0.5, 0.6), ...OTHERS)?.taskCosts, [cost('swerebench', 1)], 'the version before it is the better guide');
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 0.123), ...OTHERS)?.taskCosts, [cost('swerebench', 0.037)], 'two digits: it is rough');
  const atMax = OTHERS.map((other) => ({ ...other, taskCosts: [cost('arena', 1, 'max'), other.taskCosts[1]] }));
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 2, 'max'), ...atMax)?.taskCosts, [cost('swerebench', 0.6)], "from Arena's cost at max to SWE-rebench at high, named by the effort it is for");
});

test('per solved task: that cost by the share of tasks a model of this overall score solves, as the measured ones show it', () => {
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 2), ...OTHERS)?.solved, [cost('swerebench', 1)], '$0.6 at 60 % solved');
  assert.deepEqual(estimateOf(only('Nova 6.3', 90, 2), ...OTHERS)?.solved, [cost('swerebench', 0.75)], 'above the best measured one: its share, 80 %, and not more');
  const weak = estimateOf(only('Nova 6.3', 39, 2), ...OTHERS);
  assert.deepEqual([weak?.taskCosts, weak?.solved], [[cost('swerebench', 0.6)], []], 'below the weakest measured one nobody knows how much it solves');
  const upside = OTHERS.map((other, index) => both(other.name, 60 - 5 * index, 0.1 * (index + 1), 0.4 + 0.1 * index));
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 2), ...upside)?.solved, [], 'the better the model the less it solves: the score says nothing here');
  assert.deepEqual(estimateOf(only('Nova 6.3', 50, 2), ...OTHERS.map((other) => ({ ...other, overall: 50 })))?.solved, [], 'one score for all is no line');
  assert.deepEqual(estimateOf(only('Nova 6.3', 90, 2), ...OTHERS, both('Odd 1', 90, 0.3, 1.25))?.solved, [cost('swerebench', 0.75)], 'a solved task cheaper than a task is no measurement: left out');
});

test('no estimate where the test measured the model, where too few models are compared, or without a cost in Arena', () => {
  assert.equal(estimateOf(both('Nova 6.3', 50, 0.5, 0.6), ...OTHERS), undefined, 'measured');
  assert.equal(estimateOf(only('Nova 6.3', 50, 2), ...OTHERS.slice(1)), undefined, 'four models are too few');
  assert.equal(estimateOf(only('Nova 6.3', 50, 2, 'max'), ...OTHERS), undefined, 'nobody was measured at max in Arena');
  assert.equal(estimateOf(row('Nova 6.3', 50, {}), ...OTHERS), undefined);
});

test('the way to the agents: `estimated` in the feed and in the scores, the measured lists stay as they are', () => {
  const rows = [only('Nova 6.3', 50, 2), ...OTHERS].map((own, index, all) => ({ ...own, estimated: estimatesOf(all)[index] }));
  const { feed } = buildFeed({ judgment: readJudgment(SHIPPED), table: { $source: 'x', built: '2026-12-25', rows, notes: {} } });
  const estimated = { taskCosts: [cost('swerebench', 0.6)], solved: [cost('swerebench', 1)] };
  const { taskCosts, solved } = feed.scores!.nova63;
  assert.deepEqual([feed.scores!.nova63.estimated, taskCosts, solved], [estimated, [cost('arena', 2)], []]);
  assert.ok(!('estimated' in feed.scores!.a1), 'a measured model has none');
  const copy = feedCopy(feed)!;
  assert.deepEqual(copy.scoresOf('nova-6-3')?.estimated, estimated, 'the app takes it over');
  assert.ok(!('estimated' in copy.scoresOf('a-1')!));
  const odd = feedCopy({ ...feed, scores: { nova63: { ...feed.scores!.nova63, estimated: { taskCosts: 'x', solved: [{ test: 'swerebench', dollars: -1 }, { test: 'nope', dollars: 1 }] } } } })!;
  assert.ok(!('estimated' in odd.scoresOf('nova-6-3')!), 'odd values are dropped');
});
