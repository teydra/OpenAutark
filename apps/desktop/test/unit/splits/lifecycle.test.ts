// B-057 track A: a split group's life with a fake dispatcher – created pending (`ultra` when the person's latest message
// suggested it) and started only
// when the parent's turn ends; parts start on lanes (turnFor / inputFor), at most PARTS_AT_ONCE (100, no setting) per
// agent; 'busy' and 'refused' keep a part queued until a lane frees; a run's end settles the group, which wakes the
// parent ONCE on its thread with reason 'child'; the person's stop of the turn that split means the group never starts.
// Owns: these lifecycle checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type SplitGroupView } from '../../../src/shared/model/splits.ts';
import { CHAT, PARENT, part, splitAndEnd, world } from './fixture.ts';

test('a group waits for the end of the turn that split, then its parts run on lanes', () => {
  const w = world({ ultra: true });
  const view = w.splits.create(w.ctx(), { goal: 'Review the release', parts: [part('Tests'), part('Docs', { context: 'fork', model: 'codex:gpt-6.1-sol', effort: 'low' })] });
  assert.equal(view.status, 'pending');
  assert.equal(view.ultra, true, 'the person\'s latest message suggested Ultra');
  const plain = world().splits.create(w.ctx(), { goal: 'Plain', parts: [part('A')] });
  assert.equal(plain.ultra, false, 'an earlier message\'s suggestion does not count');
  assert.deepEqual(view.splits.map((split) => [split.idx, split.of, split.status]), [[1, 2, 'pending'], [2, 2, 'pending']]);
  assert.equal(view.thread, CHAT);
  assert.equal(w.of('split.upserted').length, 1, 'the new group is announced');
  w.splits.pump();
  assert.deepEqual(w.lanes.started, [], 'nothing starts while the parent turn runs');

  w.splits.afterParentTurn(PARENT, 'done');
  assert.equal(w.lanes.started.length, 2);
  const [first, second] = w.lanes.turns;
  assert.equal(first.turn.idx, 1);
  assert.equal(first.turn.parentRunId, PARENT);
  assert.equal(first.turn.parentThread, CHAT);
  assert.equal(first.turn.parentConversationId, CHAT);
  assert.equal(first.turn.context, 'brief', 'owner 15.11.2026: a part starts fresh from its brief unless it asks for fork');
  assert.equal(first.turn.firstTurn, true);
  assert.equal(first.turn.cwd, 'C:/work/repo', 'parts share the parent folder by default');
  assert.deepEqual([second.turn.model, second.turn.effort, second.turn.context], ['codex:gpt-6.1-sol', 'low', 'fork']);
  assert.equal(first.notes[0].text, 'I have just split myself: I work from my brief.\nMy part #1 of 2 – Tests\nDo tests.\nI bring back: a concise result my origin can merge');
  const running = w.splits.get(w.lanes.started[0])!;
  assert.equal(running.split.status, 'running');
  assert.equal(running.split.attempts, 1);
  assert.equal(running.group.status, 'running');
  assert.equal(running.split.run?.status, 'running', 'the view joins the split run');
});

test('notify parts wake their origin as they end (one coalesced wake while unclaimed); settled once every part ended, cost summed', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('A', { notify: true }), part('B', { notify: true }), part('C')]);
  const [a, b, c] = w.lanes.started;
  w.lanes.end(a, 'done', { answer: 'Result A', costUsd: 0.01 });
  w.lanes.end(b, 'failed', { error: 'The model refused.' });
  assert.equal(w.wakes.list('ag_ava').length, 1, 'both notify parts queue just one wake');
  const runC = w.lanes.end(c, 'done', { answer: 'Result C', costUsd: 0.02 });
  const wakes = w.wakes.list('ag_ava');
  assert.equal(wakes.length, 1, 'still one wake: unclaimed, the returns and the group end coalesce');
  assert.equal(wakes[0].reason, 'child');
  assert.equal(wakes[0].conversationId, CHAT);
  assert.match(wakes[0].note ?? '', /3 parts for "Review the release" ended \(2 done, 1 failed\)/);
  const group = w.splits.list({ groupId })[0];
  assert.equal(group.status, 'settled');
  assert.equal(group.costUsd, 0.03);
  // A late duplicate end changes nothing and wakes nobody again.
  w.splits.onSplitRunEnd(c, { runId: runC, status: 'done' });
  assert.equal(w.wakes.list('ag_ava').length, 1);
  const last = w.of('split.upserted').at(-1) as SplitGroupView;
  assert.equal(last.status, 'settled');
});

test("the person's stop of the turn that split: the group never starts", () => {
  const w = world();
  const view = w.splits.create(w.ctx(), { goal: 'Review', parts: [part('A'), part('B')] });
  w.splits.afterParentTurn(PARENT, 'stopped');
  const group = w.splits.list({ groupId: view.id })[0];
  assert.equal(group.status, 'stopped');
  assert.deepEqual(group.splits.map((split) => split.status), ['stopped', 'stopped']);
  assert.match(group.splits[0].error ?? '', /person stopped the turn that split/);
  assert.equal(w.lanes.started.length, 0);
  assert.equal(w.wakes.list('ag_ava').length, 0);
  w.splits.afterParentTurn(PARENT, 'done');
  assert.equal(w.lanes.started.length, 0, 'a second report changes nothing');
});
