// The two calls a phone that reads its local store makes with a line's id instead of a seq (phone-local 02.12.2026: a PC's seq
// is that PC's own, the phone orders by time): messages.list `before` – the page before that line, as this PC orders it – and
// chats.markRead `messageId` – the read mark onto that line's seq here; a line not here (or of another chat) moves nothing.
// Owns: these assertions. Never: a phone (the handlers are called as the phone's scope).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { PHONE, TestClient, rpcFixture } from './s1-helpers.ts';

function setup() {
  const f = rpcFixture();
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const lines = ['one', 'two', 'three', 'four', 'five'].map((body) => f.chats.send({ conversationId: chat.id, authorId: 'ag_ava', authorKind: 'agent', body }));
  return { ...f, chat, lines, phone: new TestClient(f.server, PHONE) };
}

test('messages.list before a line\'s id: the page before it in this PC\'s order; an unknown line is not found', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const page = await f.phone.call<Message[]>('messages.list', { conversationId: f.chat.id, before: f.lines[3].id, limit: 2 });
  assert.deepEqual(page.map((line) => line.body).sort(), ['three', 'two'], 'the two lines right before "four"');
  const other = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  assert.equal((await f.phone.request('messages.list', { conversationId: other.id, before: f.lines[3].id })).error?.code, 'not_found', 'a line of another chat names no place here');
  assert.equal((await f.phone.request('messages.list', { conversationId: f.chat.id, before: 'msg_nowhere' })).error?.code, 'not_found');
  assert.equal((await f.phone.call<Message[]>('messages.list', { conversationId: f.chat.id, beforeSeq: f.lines[3].seq, limit: 2 })).length, 2, 'beforeSeq stays as it was');
});

test('chats.markRead by a line\'s id: the read mark moves onto that line here; a line not here moves nothing', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  assert.equal(f.chats.summary(f.chat.id).unread, 5);
  await f.phone.call('chats.markRead', { id: f.chat.id, messageId: f.lines[2].id });
  assert.equal(f.chats.summary(f.chat.id).unread, 2, 'read up to "three"');
  assert.deepEqual(await f.phone.call('chats.markRead', { id: f.chat.id, messageId: 'msg_not_here_yet' }), { ok: true }, 'a line not here (yet) is no error');
  assert.equal(f.chats.summary(f.chat.id).unread, 2, 'and moves nothing');
  await f.phone.call('chats.markRead', { id: f.chat.id, messageId: f.lines[4].id });
  assert.equal(f.chats.summary(f.chat.id).unread, 0);
});
