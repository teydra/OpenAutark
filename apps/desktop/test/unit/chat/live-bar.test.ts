// Who is working (runtime/chat/live.ts): the running runs are the one source – a run shows in the chat it came from,
// with its model and its current step from the run journal (the agent's own sentence, once it said one, until its
// next); it ends with its run; a step change reaches windows and phones as agent.activity again; a chat's summary carries
// nothing of it. F10: another PC's runs merge in (deviceId) and leave with that PC's next state or its link.
// Owns: these assertions only. Never: engines, timers or sleeps (liveGapMs 0).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity, RunItem } from '../../../src/shared/model/runs.ts';
import { allActivity, chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { doingStep, waitingStep } from '../../../src/runtime/tools/journal.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const home = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human', title: 'Invoices' });
  const other = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Press' });
  const old = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human', title: 'Weekly video' });
  const active = (list: AgentActivity[]) => h.bus.emit('agent.activity', { active: list });
  const tom: AgentActivity = { agentId: 'ag_tom', runId: 'run_tom', conversationId: home.id, note: 'bash', startedAt: 100, modelName: 'Opus 5.5', effort: 'high' };
  const live = chatLiveOf(h.bus)!;
  /** The runs that work for a chat, as windows and phones hear them. */
  const shows = (chatId: string) => live.of(chatId).map((run) => run.runId);
  return { h, home, other, old, active, tom, live, shows };
}

const call = (runId: string, name: string, args: unknown): RunItem => ({ id: `ri_${name}`, runId, seq: 1, kind: 'tool_call', name, data: { callId: 'c1', args }, createdAt: 1 });

test('a run shows in the chat it came from, with its model and current step; not elsewhere; it ends with its run', () => {
  const { h, home, other, old, active, tom, live, shows } = setup();
  active([tom]);
  assert.deepEqual(live.of(home.id), [{ ...tom, chats: [home.id] }]);
  assert.deepEqual(shows(other.id), [], 'another chat of the agent shows nothing');
  assert.deepEqual(shows(old.id), []);

  const heard = h.of('agent.activity').length;
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/data/invoices.pdf' }));
  assert.match(live.of(home.id)[0]!.step ?? '', /^Reading .*invoices\.pdf$/);
  assert.equal(h.of('agent.activity').length, heard + 1, 'a new step is announced as the running runs again');
  assert.match(allActivity(h.bus, [tom])[0]!.step ?? '', /invoices\.pdf/, 'windows and phones hear the step with the run');

  active([]);
  assert.deepEqual(shows(home.id), []);
  assert.deepEqual(allActivity(h.bus, []), [], 'nothing of it stays');
});

test('F10: another PC\'s runs merge in, marked with that PC; they leave with its next state or its link', () => {
  const { h, home, other, active, tom, live, shows } = setup();
  active([tom]);
  const changes: number[] = [];
  live.onChange(() => changes.push(1));
  const lea: AgentActivity = { agentId: 'ag_lea', runId: 'run_lea', conversationId: home.id, note: '', startedAt: 50, modelName: 'GPT-6.1', step: 'Reading a.pdf', chats: [home.id] };
  const heard = h.of('agent.activity').length;
  live.setRemote('pc_b', [lea]);
  assert.deepEqual(live.of(home.id).map((run) => [run.runId, run.deviceId, run.step]), [['run_lea', 'pc_b', 'Reading a.pdf'], ['run_tom', undefined, undefined]]);
  assert.deepEqual(shows(other.id), []);
  assert.equal(h.of('agent.activity').length, heard + 1, 'announced');
  assert.deepEqual(changes, [], 'another PC\'s state is no change of this PC\'s own work');
  assert.deepEqual(live.snapshot().map((run) => run.runId), ['run_tom'], 'only this PC\'s runs travel on');
  assert.deepEqual(allActivity(h.bus, [tom]).map((entry) => [entry.runId, entry.deviceId]), [['run_tom', undefined], ['run_lea', 'pc_b']]);
  active([tom, { ...lea, deviceId: 'pc_b' }]);
  assert.deepEqual(live.snapshot().map((run) => run.runId), ['run_tom'], 'an entry of another PC never counts as this PC\'s');
  const before = h.of('agent.activity').length;
  live.setRemote('pc_b', [lea]);
  assert.equal(h.of('agent.activity').length, before, 'the same state announces nothing');
  live.setRemote('pc_b', undefined);
  assert.deepEqual(shows(home.id), ['run_tom'], 'gone with its link');
  assert.deepEqual(allActivity(h.bus, [tom]).map((entry) => entry.runId), ['run_tom']);
  h.bus.emit('run.item', call('run_tom', 'Read', { file_path: 'C:/x.md' }));
  assert.deepEqual(changes, [1], 'a step of this PC\'s own run is a change');
});

test('a Stop that finds a run over drops it everywhere now and announces it', () => {
  const { h, home, active, tom, live, shows } = setup();
  active([tom]);
  live.setRemote('pc_b', [{ agentId: 'ag_lea', runId: 'run_lea', note: '', startedAt: 50, chats: [home.id] }]);
  const heard = h.of('agent.activity').length;
  live.drop('run_lea');
  live.drop('run_tom');
  assert.deepEqual(shows(home.id), []);
  assert.equal(h.of('agent.activity').length, heard + 2);
});
