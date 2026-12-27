// The two calls a phone that reads its local store makes with a line's id instead of a seq (phone-local 02.12.2026: a PC's seq
// is that PC's own, the phone orders by time): messages.list `before` – the page before that line, as this PC orders it – and
// chats.markRead `messageId` – the read mark onto that line's seq here; a line not here (or of another chat) moves nothing.
// Migration 150: each read records the device it was read on (rpc/actor.ts readerDevice) – the phone's own, this PC for its
// window (a read or a send there), none for a plain launch token (the run stays, the cursor moves).
// Owns: these assertions. Never: a phone (the handlers are called as the phone's scope).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from './s1-helpers.ts';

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

test('14.1.8: a chat an agent has open in the app on its own screen stays unread for the person', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const before = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  await f.phone.call('chats.markRead', { id: before.id, seq: 0 });
  const kept = () => f.db.get<{ value: string }>(`SELECT value FROM kv WHERE value LIKE ?`, [`%${before.id}%`]);
  assert.ok(kept(), 'the chat the person had open last');
  const aside = new TestClient(f.server, { kind: 'device', deviceId: 'dev_phone', aside: true }); // PHONE's own scope, from the agent's screen
  for (const mark of [{ messageId: f.lines[4].id }, { seq: f.lines[4].seq }]) {
    assert.deepEqual(await aside.call('chats.markRead', { id: f.chat.id, ...mark }), { ok: true }, 'no error: the page would send its mark again and again');
    assert.equal(f.chats.summary(f.chat.id).unread, 5, 'the person read none of it');
  }
  assert.ok(kept(), 'and their last chat is still theirs');
  await f.phone.call('chats.markRead', { id: f.chat.id, messageId: f.lines[4].id });
  assert.equal(f.chats.summary(f.chat.id).unread, 0, 'on their own screen it counts');
});

test('a chat opened on the phone\'s own screen is read there, also right after an agent\'s step', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const after = new TestClient(f.server, { kind: 'device', deviceId: 'dev_phone', agentTap: true });
  assert.deepEqual(await after.call('chats.markRead', { id: f.chat.id, messageId: f.lines[4].id }), { ok: true });
  assert.equal(f.chats.summary(f.chat.id).unread, 0);
});

test('migration 150: a read records its device – the phone\'s own, this PC for its window, none for a plain launch token', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, self) VALUES ('dev_self', 'PC', 'pc', 'home', 'fp_self', 1)`);
  const where = () => f.db.get<{ read_seq: number; read_device: string | null; read_device_from: number | null; read_device_to: number | null }>(
    `SELECT read_seq, read_device, read_device_from, read_device_to FROM members WHERE conversation_id = ? AND member_id = 'human'`, [f.chat.id])!;
  const start = where().read_seq;
  assert.equal(where().read_device, null, 'nothing read yet');
  await f.phone.call('chats.markRead', { id: f.chat.id, messageId: f.lines[1].id });
  assert.deepEqual({ ...where() }, { read_seq: f.lines[1].seq, read_device: 'dev_phone', read_device_from: start, read_device_to: f.lines[1].seq }, 'read on the phone');
  const window = new TestClient(f.server, OWNER);
  await window.call('chats.markRead', { id: f.chat.id, seq: f.lines[3].seq });
  assert.deepEqual({ ...where() }, { read_seq: f.lines[3].seq, read_device: 'dev_self', read_device_from: f.lines[1].seq, read_device_to: f.lines[3].seq }, 'then in this PC\'s window');
  const reply = await window.call<{ seq: number }>('messages.send', { conversationId: f.chat.id, body: 'Thanks' });
  assert.deepEqual({ ...where() }, { read_seq: reply.seq, read_device: 'dev_self', read_device_from: f.lines[1].seq, read_device_to: reply.seq }, 'a send in the window reads up to it: the same run goes on');
  const six = f.chats.send({ conversationId: f.chat.id, authorId: 'ag_ava', authorKind: 'agent', body: 'six' });
  const shell = new TestClient(f.server, { kind: 'owner' });
  await shell.call('chats.markRead', { id: f.chat.id, messageId: six.id });
  assert.deepEqual({ ...where(), read_seq: 0 }, { read_seq: 0, read_device: 'dev_self', read_device_from: f.lines[1].seq, read_device_to: reply.seq }, 'a launch token names no device: the run stays');
  assert.equal(f.chats.summary(f.chat.id).unread, 0, 'and the cursor moved all the same');
});
