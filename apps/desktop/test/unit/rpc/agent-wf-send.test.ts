// B-085 – messages.send from an agent's own wf (owner scope with agentId, http/ws.ts) posts as that agent (13.11.2026: no
// chat.send any more – ChatService.send under the agent's member rules, no self-wake) with its level, mentions and reply,
// under the agent's running main turn (else none), and returns the stored message; a chat it is no member of, an archived
// agent and the person's own extras (model, pin, speech …) are refused; a plain owner socket still writes as the person.
// 04.12.2026: an ask block that became nothing comes back as `repair` notes.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

function setup() {
  const f = rpcFixture();
  f.org.add(agent('ag_ava', 'Ava', { mode: 'research' }));
  f.org.add(agent('ag_old', 'Old', { archivedAt: 1 }));
  const run = (patch: Partial<AgentActivity>): AgentActivity => ({ agentId: 'ag_ava', runId: 'run_x', note: '', startedAt: 0, ...patch });
  return { ...f, run, ava: new TestClient(f.server, { kind: 'owner', agentId: 'ag_ava' }), owner: new TestClient(f.server, OWNER) };
}

test("an agent's wf send posts as the agent: its level and mentions, under its running main turn, the stored message back", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  f.dispatcher.active = [
    f.run({ runId: 'run_split', conversationId: chat.id, split: { id: 's', groupId: 'g', idx: 0, of: 2, parentRunId: 'run_main', title: 'x' } }),
    f.run({ runId: 'run_here', conversationId: chat.id }),
  ];
  const sent = await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: 'Done with the report', priority: 'important', mentions: ['human'], clientId: 'wf-1' });
  assert.deepEqual([sent.authorId, sent.authorKind, sent.priority, sent.runId], ['ag_ava', 'agent', 'important', 'run_here'], 'the main turn, never a split');
  assert.ok(sent.mentions.includes('human'));
  const quiet = await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: 'Quiet one', silent: true });
  assert.equal(quiet.silent, true);
  f.dispatcher.active = [];
  const idle = await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: 'Idle' });
  assert.equal(idle.runId, undefined, 'no running turn: no run');
});

test("25.12.2026: an agent's wf send carries the marks of its text as chat.send does (shared/text/chat-marks.ts)", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const done = await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: ':finished: The report is sent.' });
  assert.deepEqual([done.body, done.meta.finished], ['✅ The report is sent.', true]);
  assert.equal(f.chats.summary(chat.id).finished, true, 'the chat list shows the green sign');
  const quiet = await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: 'I read the numbers. Then I compare them.', silent: true });
  assert.deepEqual([quiet.silent, quiet.meta.level], [true, 'quiet'], 'a silent message the agent chose: it folds');
  for (const wrong of [{ body: ':finished: Sent.', silent: true }, { body: ':finished: Sent.\n\n```ui\n{"type":"choice","id":"next","question":"Shall I send the next one?","options":["Yes","No"]}\n```' }]) {
    const before = f.chats.messages(chat.id, { limit: 20 }).length;
    assert.equal((await f.ava.request('messages.send', { conversationId: chat.id, ...wrong })).error?.code, 'bad_request', wrong.body);
    assert.equal(f.chats.messages(chat.id, { limit: 20 }).length, before, 'nothing was sent');
  }
});

test("25.12.2026: a finished mark is refused while a to-do of the agent in that chat waits on the person", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const other = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', title: 'Another room' });
  await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: 'The invoice run for October is ready: 14 invoices. With a yes I send them today.\n\n```ui\n{"type":"choice","id":"send","question":"Shall I send the October invoices today?","options":["Yes","No"],"todo":true}\n```' });
  const todo = f.tasks.list({}).find((task) => task.assigneeKind === 'human');
  assert.ok(todo, 'the rig: the block became a to-do');
  const refused = await f.ava.request('messages.send', { conversationId: chat.id, body: ':finished: The report is sent.' });
  assert.equal(refused.error?.code, 'bad_request');
  assert.ok(refused.error!.message.includes(todo.id), refused.error!.message);
  const there = await f.ava.call<Message>('messages.send', { conversationId: other.id, body: ':finished: The report is sent.' });
  assert.equal(there.meta.finished, true, 'the open question stands in another chat');
  f.tasks.finish(todo.id, { status: 'done', summary: 'Yes' }, 'human');
  const now = await f.ava.call<Message>('messages.send', { conversationId: chat.id, body: ':finished: The invoices are sent.' });
  assert.equal(now.meta.finished, true, 'answered: nothing is left');
});

test("04.12.2026: an ask block that would become the person's to-do without question and context comes back as a repair note", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const thin = '```ui\n{"type":"choice","id":"go","question":"Ok?","options":["Yes","No"],"todo":true}\n```';
  const sent = await f.ava.call<Message & { repair?: string[] }>('messages.send', { conversationId: chat.id, body: thin });
  assert.equal(sent.repair?.length, 1, JSON.stringify(sent.repair));
  assert.match(sent.repair![0], /"go"/);
  const full = 'The invoice run for October is ready: 14 invoices, 3 of them to new customers. With a yes I send them today; with a no I hold them until you looked.\n\n```ui\n{"type":"choice","id":"send","question":"Shall I send the October invoices today?","options":["Yes","No"],"todo":true}\n```';
  const fine = await f.ava.call<Message & { repair?: string[] }>('messages.send', { conversationId: chat.id, body: full });
  assert.equal(fine.repair, undefined, 'a whole ask needs no note');
});

test("refusals: a chat it is not in, an archived agent, the person's extras; a plain owner socket writes as the person", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const foreign = f.chats.create({ agentIds: [], createdBy: 'human' });
  const refused = await f.ava.request('messages.send', { conversationId: foreign.id, body: 'not mine' });
  assert.equal(refused.error?.code, 'forbidden');
  for (const extra of [{ model: 'auto' }, { pin: true, model: 'auto' }, { ultra: true }, { speech: { live: true } }]) {
    const answer = await f.ava.request('messages.send', { conversationId: chat.id, body: 'x', ...extra });
    assert.equal(answer.error?.code, 'bad_request', JSON.stringify(extra));
  }
  const old = new TestClient(f.server, { kind: 'owner', agentId: 'ag_old' });
  assert.equal((await old.request('messages.send', { conversationId: chat.id, body: 'x' })).error?.code, 'forbidden');
  const gone = new TestClient(f.server, { kind: 'owner', agentId: 'ag_nobody' });
  assert.equal((await gone.request('messages.send', { conversationId: chat.id, body: 'x' })).error?.code, 'forbidden');
  const mine = await f.owner.call<Message>('messages.send', { conversationId: chat.id, body: 'From me' });
  assert.equal(mine.authorId, 'human');
});
