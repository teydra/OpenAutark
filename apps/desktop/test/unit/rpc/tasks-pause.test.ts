// tasks.pause (src/runtime/rpc/handlers/tasks.ts pauseWork, people/rpc-tasks.ts; 27.12.2026): one agent has five jobs
// from one chat and the person pauses one. Only that task waits and only its turn stops; the other four, a part of the paused
// one that is at work, and the chat's own turn go on. Resume opens it again. A person pauses only work they may change.
// Owns: these assertions only. Never: a real engine – the dispatcher here only notes which run it was told to stop.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { agent } from '../chat/harness.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, TestClient, rpcFixture, settle } from './s1-helpers.ts';

function setup() {
  const f = rpcFixture();
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const ids = ['Home page', 'Contact form', 'Price list', 'Photos', 'Newsletter']
    .map((title) => f.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' }).id);
  const run = (runId: string, patch: Partial<AgentActivity>): AgentActivity => ({ agentId: 'ag_ava', runId, note: '', startedAt: 5, ...patch });
  const stopped: string[] = [];
  Object.assign(f.dispatcher, { cancelRun: async (runId: string) => {
    stopped.push(runId);
    f.dispatcher.active = f.dispatcher.active.filter((entry) => entry.runId !== runId);
    return true;
  } });
  f.dispatcher.active = [
    run('run_chat', { conversationId: chat.id }),
    ...ids.map((taskId, i) => run(`run_${i}`, { taskId, conversationId: taskId })),
    run('run_part', { taskId: ids[2], conversationId: ids[2], split: { id: 'sp_1', groupId: 'g_1', idx: 0, of: 1, parentRunId: 'run_2', title: 'Rows' } }),
  ];
  return { ...f, ids, stopped, owner: new TestClient(f.server, OWNER), states: () => ids.map((id) => f.tasks.get(id)!.waitingOn?.on ?? f.tasks.get(id)!.status) };
}

test('one of five jobs is paused: its turn alone stops, the others, its part at work and the chat\'s own turn go on', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const view = await f.owner.call<TaskView>('tasks.pause', { id: f.ids[2] });
  await settle();
  assert.deepEqual([view.id, view.status, view.waitingOn?.on], [f.ids[2], 'waiting', 'paused']);
  assert.deepEqual(f.stopped, ['run_2']);
  assert.deepEqual(f.dispatcher.interrupts, [], 'the agent itself is never interrupted');
  assert.deepEqual(f.states(), ['open', 'open', 'paused', 'open', 'open']);
  assert.deepEqual(f.dispatcher.active.map((entry) => entry.runId), ['run_chat', 'run_0', 'run_1', 'run_3', 'run_4', 'run_part']);
});

test('Resume opens the paused job alone; a job with no turn at work is paused as well', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.dispatcher.active = [];
  await f.owner.call('tasks.pause', { id: f.ids[0] });
  await f.owner.call('tasks.pause', { id: f.ids[1] });
  await f.owner.call('tasks.update', { id: f.ids[0], patch: { status: 'open' } });
  await settle();
  assert.deepEqual(f.states(), ['open', 'paused', 'open', 'open', 'open']);
  assert.deepEqual(f.stopped, []);
});

test('a Pause that comes after the job is over stops nothing: its last turn ends by itself', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.tasks.finish(f.ids[2]!, { status: 'done', summary: 'All prices are in' }, 'ag_ava');
  await f.owner.request('tasks.pause', { id: f.ids[2] });
  await settle();
  assert.equal(f.tasks.get(f.ids[2]!)!.status, 'done');
  assert.deepEqual(f.stopped, []);
});

test('an unknown task is not found, and nothing stops', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  assert.equal((await f.owner.request('tasks.pause', { id: 'task_missing' })).error?.code, 'not_found');
  assert.deepEqual(f.stopped, []);
});

test('a person pauses the work they gave, in their own name, and not a colleague\'s', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg', { scopes: { spaces: ['sp_company'], startChats: true, assignAgents: true } });
  const ben = await r.join('Ben Vogt');
  const chat = r.chats.create({ agentIds: ['ag_research'], people: [anna.person.id, ben.person.id], createdBy: 'human', title: 'Team' });
  const own = await anna.client.call<TaskView>('tasks.create', { conversationId: chat.id, title: 'Write the brief', to: 'ag_research' });
  await assert.rejects(ben.client.call('tasks.pause', { id: own.id }));
  assert.notEqual(r.tasks.get(own.id)!.waitingOn?.on, 'paused', 'Ben\'s press changed nothing');
  const paused = await anna.client.call<TaskView>('tasks.pause', { id: own.id });
  assert.equal(paused.waitingOn?.on, 'paused');
  assert.equal(r.tasks.get(own.id)!.waitingOn?.on, 'paused');
});
