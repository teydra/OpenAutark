// The chat list while a linked device's chats come in (owner 25.12.2026, src/ui/lib/store.ts upsertChats and chatsLoading,
// lib/store-events.ts, chat/row-preview.ts rowLine): however many chats arrive, the list changes once; the single events after
// it change nothing; until then a row keeps its line and time, and a line the person sends shows at once.
// Owns: these assertions only. Never: a real socket or runtime (rpc.call is a fake), which chats the PC holds back (test/unit/devices/chat-hold.test.ts).

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { rowLine, rowPreview } from '../../../src/ui/chat/row-preview.ts';
import {
  chatsLoading, conversationMap, conversations, dropMessage, loadAll, loadError, loadingSign, messages, messagesFor, putMessage, readWhileLoading, upsertChat, upsertChats,
} from '../../../src/ui/lib/store.ts';

const line = (conversationId: string, id: string, seq: number, extra: Partial<Message> = {}): Message => ({
  id, conversationId, seq, authorId: 'ag_mira', authorKind: 'agent', kind: 'text', body: id, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000 + seq, ...extra,
});
const summary = (id: string, last: Message, unread = 0): ConversationSummary => ({
  id, title: id, members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_mira', kind: 'agent' }], settings: {}, createdAt: 0,
  unread, working: [], lastMessageAt: last.createdAt, last,
} as unknown as ConversationSummary);
const row = (id: string): ConversationSummary => conversationMap.value.get(id)!;
const shown = (id: string): string => rowPreview(row(id), () => 'Mira');
const ids = (id: string): string[] => messagesFor(id).peek().map((message) => message.id);
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

let asked: string[] = [];
beforeEach(() => {
  conversations.value = [];
  messages.clear();
  chatsLoading.value = false;
  asked = [];
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { conversationId: string }) => {
    if (method === 'messages.list') asked.push(params.conversationId);
    return messages.get(params.conversationId)?.peek() ?? [];
  };
});

test('the chats a linked device brought change the list once, and the single events after them change nothing', () => {
  upsertChat(summary('ch_a', line('ch_a', 'a1', 1)));
  upsertChat(summary('ch_b', line('ch_b', 'b1', 2)));
  let lists = 0, rows = 0;
  const stops = [effect(() => { void conversations.value; lists += 1; }), effect(() => { void messagesFor('ch_a').value; rows += 1; })];
  [lists, rows] = [0, 0];

  const brought = [summary('ch_a', line('ch_a', 'a9', 9), 3), summary('ch_new', line('ch_new', 'n1', 5), 1), summary('ch_new2', line('ch_new2', 'o1', 6))];
  upsertChats(brought);
  assert.equal(lists, 1, 'one change for three chats');
  assert.deepEqual(conversations.value.map((chat) => [chat.id, chat.unread]), [['ch_a', 3], ['ch_b', 0], ['ch_new', 1], ['ch_new2', 0]], 'known chats in their place, new ones added, one it did not name kept');
  assert.equal(conversations.value.some((chat) => 'last' in chat), false, 'no row keeps a copy of its line');
  assert.deepEqual([shown('ch_a'), shown('ch_b'), shown('ch_new')], ['a9', 'b1', 'n1']);

  [lists, rows] = [0, 0];
  for (const chat of structuredClone(brought)) upsertChat(chat);
  assert.deepEqual([lists, rows], [0, 0], 'the same said again draws nothing');
  upsertChat(summary('ch_a', line('ch_a', 'a9', 9), 0));
  assert.deepEqual([lists, row('ch_a').unread], [1, 0], 'a read chat still arrives');
  for (const stop of stops) stop();
});

test('a quiet note and the time of the line before it change together when the batch comes', () => {
  const withNote = (seq: number) => ({
    ...summary('ch_a', line('ch_a', 'm' + seq, seq)),
    note: line('ch_a', 'n' + seq, seq + 1, { silent: true, meta: { level: 'quiet' } }),
  });
  const preview = () => [shown('ch_a'), rowLine(row('ch_a'))?.createdAt];
  upsertChat(withNote(1));
  assert.deepEqual(preview(), ['n1', 1001]);
  chatsLoading.value = true;
  const next = withNote(3);
  putMessage(next.last!, true);
  putMessage(next.note, true);
  assert.deepEqual(preview(), ['n1', 1001]);
  upsertChats([next]);
  assert.deepEqual(preview(), ['n3', 1003]);
  assert.equal('note' in row('ch_a') || 'last' in row('ch_a'), false);
  assert.deepEqual(ids('ch_a'), ['m1', 'n1', 'm3', 'n3']);
  chatsLoading.value = false;
  upsertChat({ ...next, unread: 1 });
  assert.deepEqual(preview(), ['m3', 1003]);
});

test('a batch replaces the lines with their chat, not just its number, and no late reply can put the old one back', () => {
  const old = { ...summary('ch_a', line('ch_a', 'before', 9), 1), chatRef: 'ref_old' };
  const next = { ...summary('ch_a', line('ch_a', 'after', 1), 1), chatRef: 'ref_next' };
  upsertChat(old);
  const former = messagesFor('ch_a');
  assert.equal(shown('ch_a'), 'before');
  chatsLoading.value = true;
  upsertChats([next, summary('ch_b', line('ch_b', 'b1', 1))]);
  assert.notEqual(messagesFor('ch_a'), former);
  assert.deepEqual(ids('ch_a'), ['after']);
  assert.equal(shown('ch_a'), 'after');
  upsertChat(old);
  assert.equal(row('ch_a').chatRef, 'ref_next');
  assert.deepEqual(ids('ch_a'), ['after']);
});

test('what comes in while the window reads its lists stays: the list it gets was read before', async (t) => {
  const before = [summary('ch_a', line('ch_a', 'a1', 1)), summary('ch_b', line('ch_b', 'b1', 2), 4), summary('ch_c', line('ch_c', 'c1', 3), 1)];
  let arrive = (): void => {};
  const timers = globalThis.setTimeout; // the clocks of the day must not hold this file open
  t.after(() => { globalThis.setTimeout = timers; loadError.value = null; });
  globalThis.setTimeout = ((fn: () => void, ms: number) => timers(fn, ms).unref()) as typeof setTimeout;
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { conversationId: string }) => {
    if (method === 'messages.list') return messages.get(params.conversationId)?.peek() ?? [];
    if (method === 'chats.list') return new Promise((resolve) => { arrive = () => resolve(before); });
    return method === 'settings.get' ? { profile: { name: 'Alex' } } : method === 'ui.state' ? { drafts: {} } : method === 'system.info' ? {} : [];
  };
  upsertChats(before);
  chatsLoading.value = true;
  const loading = loadAll();
  await new Promise((resolve) => timers(resolve, 5));
  readWhileLoading('ch_b');
  upsertChats([summary('ch_a', line('ch_a', 'a9', 9), 3), summary('ch_new', line('ch_new', 'n1', 8), 1)]);
  upsertChat(summary('ch_c', line('ch_c', 'c1', 3), 0));
  arrive();
  await loading;
  assert.equal(loadError.value, null);
  assert.deepEqual(conversations.value.map((chat) => [chat.id, chat.unread]), [['ch_a', 3], ['ch_b', 0], ['ch_c', 0], ['ch_new', 1]]);
  assert.deepEqual([row('ch_a').lastMessageAt, ids('ch_a').at(-1)], [1009, 'a9']);
});

test('lists that lack the newest line catch up, at most twenty of them, the newest first', async () => {
  const chats = Array.from({ length: 30 }, (_, i) => `ch_${i}`);
  for (const id of chats) messagesFor(id).value = [line(id, `${id}_old`, 1)];
  upsertChats(chats.map((id, i) => summary(id, line(id, `${id}_new`, 100 + i))));
  await pause();
  assert.deepEqual([...asked].sort(), chats.slice(10).sort(), 'the twenty with the newest lines');
});

test('while chats come in a row keeps its line and time until its place changes too', () => {
  upsertChat(summary('ch_a', line('ch_a', 'a1', 1)));
  assert.equal(shown('ch_a'), 'a1');
  chatsLoading.value = true;
  putMessage(line('ch_a', 'a2', 2), true); // the lines come one by one, ahead of the chat's place
  putMessage(line('ch_a', 'a3', 3), true);
  assert.deepEqual(ids('ch_a'), ['a1', 'a2', 'a3'], 'the open chat shows them at once');
  assert.deepEqual([shown('ch_a'), rowLine(row('ch_a'))?.createdAt], ['a1', 1001], 'its row waits');

  upsertChats([summary('ch_a', line('ch_a', 'a3', 3), 2), summary('ch_b', line('ch_b', 'b1', 2))]);
  assert.deepEqual([shown('ch_a'), rowLine(row('ch_a'))?.createdAt, row('ch_a').unread], ['a3', 1003, 2], 'line, time, place and dot in one step');
  chatsLoading.value = false;
  assert.equal(shown('ch_a'), 'a3', 'the end of the loading changes nothing');
});

test('a row keeps its line also when a page loaded meanwhile lacks it, and shows it as it is now', () => {
  upsertChat(summary('ch_a', line('ch_a', 'a1', 1)));
  assert.equal(shown('ch_a'), 'a1');
  chatsLoading.value = true;
  putMessage(line('ch_a', 'a1', 1, { body: 'corrected' }));
  assert.equal(shown('ch_a'), 'corrected');
  messagesFor('ch_a').value = Array.from({ length: 60 }, (_, i) => line('ch_a', `new${i}`, 100 + i)); // the newest page
  assert.notEqual(shown('ch_a'), '', 'never empty');
  assert.equal(rowLine(row('ch_a'))?.id, 'a1');
  chatsLoading.value = false;
  assert.equal(shown('ch_a'), 'new59');
});

test('a chat whose newest item is a call, which does not move the chat, keeps showing it', () => {
  upsertChat(summary('ch_a', line('ch_a', 'a1', 1)));
  const call = { id: 'call_1', participant: 'device:pc', name: 'PC', startedAt: 5000, endedAt: 9000, lines: [] };
  putMessage(line('ch_a', 'item', 2, { authorId: 'system', authorKind: 'system', kind: 'status', silent: true, body: 'Call from PC', createdAt: 5000, meta: { status: { type: 'note', text: 'Call from PC' }, call } } as unknown as Partial<Message>), true);
  const before = [shown('ch_a'), rowLine(row('ch_a'))?.id];
  assert.equal(before[1], 'item');
  chatsLoading.value = true;
  assert.deepEqual([shown('ch_a'), rowLine(row('ch_a'))?.id], before);
});

test('a line that was not sent after all leaves the row again', () => {
  upsertChat(summary('ch_a', line('ch_a', 'a1', 1)));
  chatsLoading.value = true;
  putMessage(line('ch_a', 'mine', 0, { authorId: 'human', authorKind: 'human', body: 'on my way', state: 'sending', createdAt: 9000 }), true);
  assert.equal(shown('ch_a'), 'on my way');
  dropMessage('ch_a', 'mine');
  assert.equal(shown('ch_a'), 'a1');
});

test('what the person sends meanwhile stands in the row at once', () => {
  upsertChat(summary('ch_a', line('ch_a', 'a1', 1)));
  chatsLoading.value = true;
  const mine = line('ch_a', 'mine', 0, { authorId: 'human', authorKind: 'human', body: 'on my way', state: 'sending', createdAt: 9000 });
  putMessage(mine, true);
  assert.equal(shown('ch_a'), 'on my way');
  upsertChat(summary('ch_a', { ...mine, seq: 2, state: 'final' })); // the PC has it: its chat moves up as always
  assert.equal(shown('ch_a'), 'on my way');
  assert.equal(row('ch_a').lastMessageAt, 9000);
});

test('the window hears of it by the PC\'s events, and a lost connection takes the sign away', async (t) => {
  const page = globalThis as unknown as Record<string, unknown>;
  const real = { on: rpc.on, subscribe: rpc.subscribe, unsubscribe: rpc.unsubscribe, onOpen: rpc.onOpen, window: page.window, status: rpc.status.peek() };
  t.after(() => { Object.assign(rpc, { on: real.on, subscribe: real.subscribe, unsubscribe: real.unsubscribe, onOpen: real.onOpen }); page.window = real.window; rpc.status.value = real.status; });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] }); // what wireEvents() sets for the day and the to-dos
  const heard = new Map<string, (payload: unknown) => void>();
  Object.assign(rpc, { on: (name: string, fn: (payload: unknown) => void) => { heard.set(name, fn); return () => undefined; }, subscribe: () => undefined, unsubscribe: () => undefined, onOpen: () => () => undefined });
  page.window ??= { addEventListener: () => undefined };
  const { SIGN_AFTER_MS, wireEvents } = await import('../../../src/ui/lib/store-events.ts');
  rpc.status.value = 'open';
  wireEvents();

  heard.get('chats.loading')!({ loading: true });
  assert.deepEqual([chatsLoading.value, loadingSign.value], [true, false], 'the rows hold still at once, the sign waits');
  t.mock.timers.tick(SIGN_AFTER_MS);
  assert.equal(loadingSign.value, true);
  heard.get('chats.loaded')!({ chats: [summary('ch_a', line('ch_a', 'a1', 1), 1), summary('ch_b', line('ch_b', 'b1', 2))] });
  assert.deepEqual(conversations.value.map((chat) => chat.id), ['ch_a', 'ch_b']);
  rpc.status.value = 'closed';
  assert.deepEqual([chatsLoading.value, loadingSign.value], [false, false], 'the PC of the next connection says it anew');
  rpc.status.value = 'open';
  heard.get('chats.loading')!({ loading: true });
  heard.get('chats.loading')!({ loading: false });
  t.mock.timers.tick(SIGN_AFTER_MS);
  assert.deepEqual([chatsLoading.value, loadingSign.value], [false, false], 'no sign for what is over at once');
  rpc.status.value = real.status; // while the clocks are still held
});
