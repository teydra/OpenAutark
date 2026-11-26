// B-054 RPC (handlers/tasks.ts): a task without a chat – tasks.create without conversationId makes one
// (a client cannot send an origin); the owner and her phones list, open and change it. The owner sees every task, the
// people's own chats included.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from './s1-helpers.ts';

function setup() {
  const f = rpcFixture();
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const theirs = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'ag_ava', humans: false, settings: { peopleChat: true } });
  return { ...f, chat, theirs, owner: new TestClient(f.server, OWNER), phone: new TestClient(f.server, PHONE) };
}


test('a client cannot set the origin – it is runtime-written', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const refused = await f.owner.request('tasks.create', { title: 'x', origin: { source: 'app:mail', label: 'New mail' } });
  assert.equal(refused.error?.code, 'bad_request');
});

test("the owner lists and opens every task, those of the people's own chats too", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const theirs = f.tasks.create({ conversationId: f.theirs.id, title: 'Their work', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  const free = f.tasks.create({ title: 'Morning check', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  const listed = (await f.owner.call<TaskView[]>('tasks.list')).map((entry) => entry.id);
  assert.ok(listed.includes(theirs.id));
  assert.ok(listed.includes(free.id));
  assert.equal((await f.owner.call<TaskView>('tasks.get', { id: theirs.id })).id, theirs.id);
});
