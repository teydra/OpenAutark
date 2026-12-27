// Chat numbers can be reused while a page, a hidden chat or a reconnect snapshot is on the way.
// Owns: the real signal store and event handlers against delayed RPC answers. Never: a socket or device.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import {
  conversationMap, conversations, ensureConversation, historyComplete, loadAll, loadMessages, loadOlder, markRead, messagesFor, upsertChat,
} from '../../../src/ui/lib/store.ts';
import { wireChatEvents } from '../../../src/ui/lib/store-events.ts';

const chat = (id: string, chatRef?: string, last?: Message) => ({
  id, chatRef, last, title: id, members: [], settings: {}, unread: 0, createdAt: 1, updatedAt: 1,
} as unknown as ConversationSummary);
const line = (conversationId: string, id: string, seq = 1): Message => ({
  conversationId, id, seq, body: id, createdAt: seq, authorId: 'ag_1', authorKind: 'agent', kind: 'text',
  priority: 'normal', state: 'final', silent: false, attachments: [], mentions: [], meta: {},
});
const ids = (id: string) => messagesFor(id).peek().map((row) => row.id);
const heard = new Map<string, (payload: unknown) => void>();
const tell = (event: string, payload: unknown) => heard.get(event)!(payload);
const live = (row: ConversationSummary) => tell('conversation.upserted', row);
Object.assign(rpc, { on: (event: string, listener: (payload: unknown) => void) => heard.set(event, listener) });
wireChatEvents();

function delayed<T>() {
  let release!: (value: T) => void;
  const answer = new Promise<T>((resolve) => { release = resolve; });
  return { answer, release };
}

test('reusing a number detaches both pages and their cursors, without losing the next chat’s in-flight edits', async () => {
  const id = 'ch_pages';
  const recent = delayed<Message[]>(), older = delayed<Message[]>(), fresh = delayed<Message[]>();
  const pages = [recent, older, fresh];
  const refs: string[] = [];
  Object.assign(rpc, { call: (method: string, params: { chatRef: string }) => {
    refs.push(params.chatRef);
    return method === 'messages.list' ? pages.shift()!.answer : Promise.resolve({});
  } });
  live(chat(id, 'A', line(id, 'held', 100)));
  const oldList = messagesFor(id);
  const oldPage = loadMessages(id), history = loadOlder(id);
  live(chat(id, 'B'));
  assert.deepEqual(oldList.peek(), []);
  assert.deepEqual(ids(id), []);
  const next = loadMessages(id);
  recent.release([line(id, 'stale')]);
  older.release([line(id, 'earlier')]);
  await oldPage;
  assert.equal(await history, 0);
  assert.equal(historyComplete.has(id), false);
  assert.equal(loadMessages(id), next, 'the old finally does not retire the replacement request');
  tell('message.created', { ...line(id, 'new', 2), chatRef: 'B' });
  fresh.release([{ ...line(id, 'historic'), meta: { chatRef: 'at-send' } }]);
  await next;
  assert.deepEqual(ids(id), ['historic', 'new']);
  await markRead(id);
  assert.deepEqual(refs, ['A', 'A', 'B', 'B']);
});

test('the event parent, not a send receipt or an address, controls live edits and removals', () => {
  const id = 'ch_live';
  live(chat(id, 'B', line(id, 'kept')));
  for (const chatRef of [undefined, 'A']) {
    tell('message.created', { ...line(id, 'wrong'), chatRef, meta: { chatRef: 'B' } });
    tell('message.updated', { ...line(id, 'kept'), chatRef, body: 'wrong' });
    tell('message.removed', { conversationId: id, chatRef, id: 'kept' });
    tell('messages.oldRemoved', { conversationId: id, chatRef, before: 99 });
    tell('conversation.removed', { id, chatRef });
  }
  assert.equal(conversationMap.peek().get(id)?.chatRef, 'B');
  assert.deepEqual(messagesFor(id).peek().map((row) => row.body), ['kept']);
  tell('messages.oldRemoved', { conversationId: id, chatRef: 'B', before: 99 });
  assert.deepEqual(ids(id), []);
});

test('a late hidden chat answer cannot replace a live summary; a legacy PC still reads without the new parameter', async () => {
  const id = 'ch_hidden';
  const slow = delayed<ConversationSummary>();
  Object.assign(rpc, { call: () => slow.answer });
  const first = ensureConversation(id);
  live(chat(id, 'B', line(id, 'now')));
  slow.release(chat(id, 'A', line(id, 'before')));
  assert.equal((await first)?.chatRef, 'B');
  assert.equal(upsertChat(chat(id, 'A'))?.chatRef, 'B');
  assert.deepEqual(ids(id), ['now']);
  const hidden = 'ch_legacy';
  conversations.value = [chat(hidden)];
  let calls = 0;
  Object.assign(rpc, { call: async () => { calls++; return []; } });
  await loadMessages(hidden);
  assert.equal(calls, 0, 'a legacy cache is not proof of the number on this PC');
  conversations.value = [];
  Object.assign(rpc, { call: async (method: string, params: object) => {
    assert.equal('chatRef' in params, false);
    return method === 'chats.get' ? chat(hidden) : [line(hidden, 'legacy')];
  } });
  await ensureConversation(hidden);
  await loadMessages(hidden);
  assert.deepEqual(ids(hidden), ['legacy']);
});

test('a snapshot reconciles after replay and never seeds the previous chat’s preview', async () => {
  const id = 'ch_snapshot';
  live(chat(id, 'A', line(id, 'old')));
  const other = 'ch_same_parent';
  live(chat(other, 'C', line(other, 'deleted')));
  const asked = delayed<void>(), snapshot = delayed<ConversationSummary[]>();
  Object.assign(rpc, { call: async (method: string) => {
    if (method === 'chats.list') { asked.release(); return snapshot.answer; }
    if (method === 'ui.state') return { drafts: {} };
    if (method === 'settings.get' || method === 'system.info') return {};
    return [];
  } });
  const load = loadAll();
  await asked.answer;
  live(chat(id, 'B', line(id, 'right')));
  tell('message.removed', { conversationId: other, chatRef: 'C', id: 'deleted' });
  snapshot.release([chat(id, 'A', line(id, 'wrong', 55)), chat(other, 'C', line(other, 'deleted'))]);
  await load;
  assert.deepEqual(ids(id), ['right']);
  assert.deepEqual(ids(other), [], 'an older snapshot cannot undo a removal');
  await loadAll(); // no intervening event this time: the returned chat replaces B
  assert.deepEqual(ids(id), ['wrong']);
});
