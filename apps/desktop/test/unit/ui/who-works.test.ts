// Who is working, over all chats (ui/team/who-works.ts): one block per agent, who needs the person first, the parts an agent
// split into under it, an agent with only a job still there, and the entry's short line. Made-up agents only.
// Owns: these assertions only. The view itself, on a phone's screen, is test/ui/who-works-window.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HeldWork, OpenWork } from '../../../src/shared/api/events.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { AgentJob } from '../../../src/ui/lib/agent-jobs.ts';
import { countParts, groupWork, heldWord, partsText, rests, shortCounts, type Work, type WorkInput } from '../../../src/ui/team/who-works.ts';

const run = (agentId: string, startedAt: number, extra: Partial<AgentActivity> = {}): AgentActivity => ({ agentId, runId: `run_${agentId}_${startedAt}`, note: '', startedAt, ...extra });
const part = (agentId: string, idx: number, extra: Partial<AgentActivity> = {}): AgentActivity => run(agentId, 100 + idx, {
  runId: `part_${agentId}_${idx}`, split: { id: `sp_${idx}`, groupId: 'g1', idx, of: 3, parentRunId: 'x', title: `Piece ${idx}` }, ...extra,
});
const job = (agentId: string, extra: Partial<AgentJob> = {}): AgentJob => ({ id: `job_${agentId}`, agentId, kind: 'command', label: 'Building the app', startedAt: 50, state: 'running', ...extra });
const held = (agentId: string, why: Partial<HeldWork> = {}): OpenWork => ({ agentId, open: 1, held: { why: 'Every plan is used up.', taskIds: [], ...why } });
const group = (input: Partial<WorkInput>): Work => groupWork({ runs: [], jobs: [], open: [], needsYou: () => false, ...input });
const ids = (list: Work['atWork']) => list.map((one) => one.agentId);
const line = (work: Work) => countParts(work).map((one) => one.text).join(' · ');

test('one block per agent in the order they began; the order stays while a step waits', () => {
  const runs = [run('bo', 20), run('ada', 10), run('ada', 30), run('cy', 40)];
  const before = group({ runs });
  assert.deepEqual(ids(before.atWork), ['ada', 'bo', 'cy']);
  assert.deepEqual(before.atWork[0]!.runs.map((one) => one.startedAt), [10, 30], 'both of its runs, oldest first');
  const after = group({ runs: runs.map((one) => (one.agentId === 'ada' ? { ...one, waiting: true as const } : one)) });
  assert.deepEqual(ids(after.atWork), ['ada', 'bo', 'cy'], 'nothing moves');
  assert.equal(after.atWork[0]!.state, 'waiting');
  assert.equal(line(before), '3 working');
  assert.equal(line(after), '2 working · 1 waiting');
});

test('who waits for the person stands first, also when it is one of an agent\'s parts', () => {
  const work = group({ runs: [run('ada', 1), run('bo', 2), part('bo', 1), part('bo', 2)], needsYou: (one) => one.runId === 'part_bo_2' });
  assert.deepEqual([ids(work.needs), ids(work.atWork)], [['bo'], ['ada']]);
  assert.equal(line(work), '1 needs you · 1 working');
  assert.equal(line(group({ runs: [run('ada', 1), run('bo', 2)], needsYou: () => true })), '2 need you');
});

test('an agent whose turn is over but whose job goes on is still there; a job that has not begun waits', () => {
  const work = group({ jobs: [job('ada')] });
  assert.deepEqual(ids(work.atWork), ['ada']);
  assert.equal(line(work), '1 working');
  assert.equal(line(group({ jobs: [job('ada', { state: 'queued' })] })), '1 waiting');
  assert.equal(line(group({ jobs: [job('ada', { state: 'stopping' })] })), '1 working', 'until it has ended');
  assert.equal(line(group({ jobs: [job('ada')], runs: [run('ada', 1)] })), '1 working', 'one agent, counted once');
});
