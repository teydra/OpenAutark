// Work started from a chat works for that chat too (runtime/chat/live.ts handedChat; owner 20.11.2026, FCMWNRKJ: Konrad
// wrote "Felix setzt jetzt um" in the person's chat and nothing there showed Felix working): a run on a task started from a
// chat – its origin `chat:<id>` (rebuild tasks P2: the task lives in its own room, never in that chat) – and a split part of a
// group on such a task show in that chat as well as where they run, until they end; a task from nowhere else shows only
// where it runs.
// Owns: these assertions only. Never: engines, timers or sleeps (liveGapMs 0).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { chatOrigin } from '../../../src/shared/model/origin.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { allActivity, chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_konrad', 'Konrad'));
  h.org.add(agent('ag_felix', 'Felix'));
  const asked = h.chats.create({ agentIds: ['ag_konrad'], createdBy: 'human', title: 'Konrad' });
  const active = (list: AgentActivity[]) => h.bus.emit('agent.activity', { active: list });
  return { h, asked, active };
}

const shown = (h: ReturnType<typeof setup>['h'], chatId: string) => chatLiveOf(h.bus)!.of(chatId).map((run) => [run.agentId, run.runId]);

test('a run on a task started from a chat shows in that chat too, until it ends', () => {
  const { h, asked, active } = setup();
  const task = h.tasks.create({ conversationId: asked.id, title: 'Release 0.3.15 signed', assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_konrad' });
  assert.equal(task.origin?.source, `chat:${asked.id}`);
  const felix: AgentActivity = { agentId: 'ag_felix', runId: 'run_felix', conversationId: task.id, taskId: task.id, note: '', startedAt: 10 };
  active([felix]);
  assert.deepEqual(shown(h, asked.id), [['ag_felix', 'run_felix']], 'the chat it was started from shows Felix working');
  assert.deepEqual(shown(h, task.id), [['ag_felix', 'run_felix']], 'and the task\'s room, where it runs');
  assert.deepEqual(allActivity(h.bus, [felix])[0]!.chats, [task.id, asked.id], 'windows and phones hear both with the run');
  active([]);
  assert.deepEqual(shown(h, asked.id), [], 'it leaves with its run');
});

test('a split part of a group on such a task shows in the chat it was started from', () => {
  const { h, asked, active } = setup();
  const task = h.tasks.create({ origin: chatOrigin(asked.id, 'Konrad'), title: 'Release 0.3.15 signed', assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_konrad' });
  h.db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_felix', 'Felix', '{}', 'human', 0, 0)`); // the group's row needs its agent's
  new SplitRepo(h.db).saveGroup({ id: 'sgr_1', agentId: 'ag_felix', parentRunId: 'run_parent', conversationId: task.id, taskId: task.id, thread: 'main', goal: 'Sign', ultra: false, status: 'running', parts: 2, createdAt: 1 });
  active([{ agentId: 'ag_felix', runId: 'run_part', conversationId: task.id, note: '', startedAt: 20, split: { id: 'spl_1', groupId: 'sgr_1', idx: 1, of: 2, parentRunId: 'run_parent', title: 'Hook' } }]);
  assert.deepEqual(shown(h, asked.id), [['ag_felix', 'run_part']]);
});

test('a task from nowhere else – the Tasks field, its own chat – shows only where it runs', () => {
  const { h, asked, active } = setup();
  const typed = h.tasks.create({ title: 'From the field', assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'human' });
  const plain = h.tasks.create({ title: 'Not given', assigneeKind: 'agent', assigneeId: 'ag_konrad', createdBy: 'ag_konrad' });
  active([
    { agentId: 'ag_felix', runId: 'run_typed', conversationId: typed.id, taskId: typed.id, note: '', startedAt: 10 },
    { agentId: 'ag_konrad', runId: 'run_plain', conversationId: plain.id, taskId: plain.id, note: '', startedAt: 11 },
  ]);
  assert.deepEqual(shown(h, asked.id), []);
  assert.deepEqual(shown(h, typed.id), [['ag_felix', 'run_typed']]);
  assert.deepEqual(shown(h, plain.id), [['ag_konrad', 'run_plain']]);
});
