// What a window shows while its PC catches up with another one (devices/sync/chat-hold.ts, chats-run.ts, ui/lib/store.ts,
// ui/chat/row-preview.ts, catch-up.ts): two fake PCs (sync-net.ts), and the window's real store fed by the events of one of them.
// Owns: these assertions. Never: a real window (test/ui/calm-chat-list-window.test.mjs), or which lines go first (sync-chats-first.test.ts).

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { unreadHere } from '../../../src/ui/chat/catch-up.ts';
import { orderChats } from '../../../src/ui/chat/list-order.ts';
import { rowPreview } from '../../../src/ui/chat/row-preview.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { chatsLoading, conversationMap, conversations, messages, messagesFor, putMessage, readWhileLoading, upsertChat, upsertChats } from '../../../src/ui/lib/store.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const row = (id: string): ConversationSummary => conversationMap.value.get(id)!;
const shown = (id: string): string => rowPreview(row(id), () => 'Mara');

beforeEach(() => {
  conversations.value = [];
  messages.clear();
  chatsLoading.value = false;
  (rpc as unknown as { call: unknown }).call = async (_method: string, params: { conversationId: string }) => messages.get(params?.conversationId)?.peek() ?? [];
});

/** Two PCs with two read chats; b is away while each chat gets eight new lines on a. */
async function away() {
  const net = new Net();
  const a = makePc(net, 'dev_a', { pageSize: 5 }), b = makePc(net, 'dev_b', { pageSize: 5 });
  const tick = () => { for (const pc of [a, b]) pc.h.clock.advance(1_000); };
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chats = ['Garden', 'House'].map((title) => { tick(); return a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title }).id; });
  const says = (chat: string, body: string) => { tick(); a.h.chats.send({ conversationId: chat, authorId: 'ag_mara', authorKind: 'agent', body }); };
  for (const chat of chats) says(chat, 'Old line');
  for (const chat of chats) a.h.chats.markRead(chat, 'human', a.h.chats.messages(chat).at(-1)!.seq);
  link(a, b);
  await settle();
  net.part(a, b);
  for (let i = 0; i < 8; i++) for (const chat of chats) says(chat, `New ${i}`);
  const back = async () => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); await settle(); };
  return { a, b, chats, back };
}

/** The window of `pc`: its store, fed as ui/lib/store-events.ts does; `each` runs behind every event. */
function windowOf(pc: Pc, each: () => void): void {
  for (const chat of pc.h.chats.list()) upsertChat(chat);
  pc.h.bus.on('message.created', (message: Message) => { putMessage(structuredClone(message), true); each(); });
  pc.h.bus.on('message.updated', (message: Message) => { putMessage(structuredClone(message)); each(); });
  pc.h.bus.on('conversation.upserted', (chat) => { upsertChat(structuredClone(chat)); each(); });
  pc.h.bus.on('chats.loaded', ({ chats }) => { upsertChats(structuredClone(chats)); each(); });
  pc.h.bus.on('chats.loading', ({ loading }) => { chatsLoading.value = loading; each(); });
  each();
}

/** Runs behind each answer of the other PC, before this one writes it. */
function behind(pc: Pc, run: () => void): void {
  const call = pc.h.services.devices.call.bind(pc.h.services.devices) as (peer: string, method: string, params?: unknown) => Promise<unknown>;
  pc.h.services.devices.call = (async (peer: string, method: string, params?: unknown) => {
    const answer = await call(peer, method, params);
    if (method === PULL_METHOD) run();
    return answer;
  }) as typeof pc.h.services.devices.call;
}

test('each row changes once, from its old line to its newest', async () => {
  const { b, chats, back } = await away();
  const said = new Map(chats.map((chat) => [chat, [] as string[]]));
  windowOf(b, () => { for (const chat of chats) if (said.get(chat)!.at(-1) !== shown(chat)) said.get(chat)!.push(shown(chat)); });
  await back();
  for (const chat of chats) assert.deepEqual(said.get(chat), ['Old line', 'New 7']);
  assert.equal(chatsLoading.value, false);
});

test('a chat the person reads while the others still come in has no dot afterwards, on the other PC neither', async () => {
  const { a, b, chats, back } = await away();
  let open: string | undefined, read: string | undefined;
  const view = () => { // as ui/chat/ChatView.tsx for the open chat, at each change of its lines or its row
    if (!open) return;
    const lines = messagesFor(open).peek();
    if (unreadHere(row(open), lines, chatsLoading.value)) b.h.chats.markRead(open, 'human', lines.at(-1)!.seq);
  };
  windowOf(b, view);
  const has = (chat: string) => b.h.chats.messages(chat).length;
  behind(b, () => {
    if (!read) open ??= chats.find((chat) => has(chat) > 1); // the first chat with missed lines: the person opens it and stays while they come
    if (open && has(open) === 9) { view(); read = open; open = undefined; } // all here and read: the person goes elsewhere
  });
  await back();
  assert.ok(read, 'one was read while the others came');
  const other = chats.find((chat) => chat !== read)!;
  assert.deepEqual([row(read).unread, row(other).unread], [0, 8]);
  assert.deepEqual([a.h.chats.summary(read).unread, a.h.chats.summary(other).unread], [0, 8], 'the read mark went there');
});

test('the chat the person opens while the others still come in keeps its place until all are here', async () => {
  const { a, b, chats: [garden], back } = await away();
  const orders: string[] = [];
  let read = 0;
  const look = () => {
    const now = orderChats(conversations.value).map((chat) => chat.title).join();
    if (orders.at(-1) !== now) orders.push(now);
  };
  const view = () => { // it is lower in the list; its read mark goes with each line that comes, a moment behind it as a call does
    const lines = messagesFor(garden).peek();
    if (lines.length < 2 || !unreadHere(row(garden), lines, chatsLoading.value)) return;
    if (chatsLoading.value) read++;
    b.h.chats.markRead(garden, 'human', lines.at(-1)!.seq);
  };
  windowOf(b, () => { look(); queueMicrotask(view); });
  await back();
  assert.ok(read, 'it was read while the others came');
  assert.deepEqual(orders, ['House,Garden']);
  assert.deepEqual([row(garden).unread, a.h.chats.summary(garden).unread], [0, 0]);
});

test('its dot goes as it is opened; when nothing is loading the PC says it', async () => {
  const { b, chats: [garden] } = await away();
  windowOf(b, () => undefined);
  upsertChat({ ...row(garden), unread: 2 });
  readWhileLoading(garden);
  assert.equal(row(garden).unread, 2);
  chatsLoading.value = true;
  readWhileLoading(garden);
  assert.equal(row(garden).unread, 0);
});