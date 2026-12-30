import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { callStops } from '../../../src/ui/calls/call-stops.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { activity } from '../../../src/ui/lib/store.ts';

const ada = { agentId: 'a', name: 'Ada' };
const ben = { agentId: 'b', name: 'Ben' };
const chat: AgentActivity = { agentId: 'a', runId: 'one', note: '', startedAt: 1, chats: ['here'] };
const task: AgentActivity = { ...chat, runId: 'two', taskId: '1.2.3', startedAt: 2 };

test('call Stop: only this agent’s own work for this chat, while allowed', (t) => {
  const prior = session.value, before = activity.value;
  t.after(() => { session.value = prior; activity.value = before; });
  session.value = { kind: 'device', secure: true, allowedMethods: ['runs.cancel'] };
  const other: AgentActivity[] = [
    { ...chat, agentId: 'b', runId: 'ben' },
    { ...chat, runId: 'away', chats: ['elsewhere'] },
    { ...chat, runId: 'part', split: { id: 's', groupId: 'g', idx: 1, of: 2, parentRunId: 'p', title: 'read' } },
    { ...chat, runId: '' },
  ];
  activity.value = other;
  assert.deepEqual(callStops(ada, 'here'), []);
  activity.value = [...other, chat];
  assert.deepEqual(callStops(ada, 'here'), [
    { runId: 'one', name: 'Ada', shown: { agentId: 'a', chatId: 'here' }, label: undefined },
  ]);
  assert.equal(callStops(ben, 'here')[0]?.runId, 'ben');
  session.value = { kind: 'device', secure: true, allowedMethods: [] };
  assert.deepEqual(callStops(ada, 'here'), []);
  session.value = { kind: 'owner', secure: true, allowedMethods: [] };
  assert.equal(callStops(ada, 'here')[0]?.runId, 'one');
  activity.value = other;
  assert.deepEqual(callStops(ada, 'here'), []);
  assert.equal(callStops(ben, 'here')[0]?.runId, 'ben');
});

test('call Stop: simultaneous jobs keep distinct buttons; a task cannot stop the next chat turn', (t) => {
  const prior = session.value, before = activity.value;
  t.after(() => { session.value = prior; activity.value = before; });
  session.value = { kind: 'owner', secure: true, allowedMethods: [] };
  activity.value = [task, chat];
  assert.deepEqual(callStops(ada, 'here'), [
    { runId: 'one', name: 'Ada: Chat', label: 'Chat', shown: { agentId: 'a', chatId: 'here' } },
    { runId: 'two', name: 'Ada: Task 1.2.3', label: 'Task 1.2.3', shown: undefined },
  ]);
  activity.value = [task];
  assert.deepEqual(callStops(ada, 'here'), [
    { runId: 'two', name: 'Ada', label: undefined, shown: undefined },
  ]);
  activity.value = [];
  assert.deepEqual(callStops(ada, 'here'), []);
});
