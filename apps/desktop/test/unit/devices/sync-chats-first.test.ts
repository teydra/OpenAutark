// The chats come first (devices/sync/chats-first.ts) and the list changes once for them (devices/sync/chat-hold.ts): on a PC
// that is new and on one that was away for long, all chats are here before the many other lines, each chat's lines in the
// order of the PC they come from, and the windows hear of them in one event, with the dots that PC shows. A broken link goes
// on where it stopped; a PC whose app does not know this answers as ever; what is written meanwhile does not wait.
// Owns: these assertions, over the fake mesh (sync-net.ts). Never: what one chat's row says, the windows' own order.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Ask, Page } from '../../../src/runtime/devices/sync/serve.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const PAGE = 5;
const hex = (n: number) => n.toString(16).padStart(64, '0');

/** Two PCs of one person: `a` has four chats with six lines each, and ten other lines behind every one of them. */
function company() {
  const net = new Net();
  const a = makePc(net, 'dev_a', { pageSize: PAGE });
  const b = makePc(net, 'dev_b', { pageSize: PAGE });
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chats = ['Garden', 'House', 'Boat', 'Car'].map((title) => { tick(); return a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title }).id; });
  let files = 0;
  function tick() { for (const pc of [a, b]) pc.h.clock.advance(1_000); }
  const says = (chat: string, body: string) => {
    tick();
    const line = a.h.chats.send({ conversationId: chat, authorId: 'ag_mara', authorKind: 'agent', body });
    for (let i = 0; i < 10; i++) a.h.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [hex(++files), 'notes.txt', 'text/plain', 10, a.h.clock.now()]);
    return line;
  };
  const read = (chat: string) => a.h.chats.markRead(chat, 'human', a.h.chats.messages(chat).at(-1)!.seq);
  for (let i = 0; i < 6; i++) for (const chat of chats) says(chat, `Line ${i}`);
  return { net, a, b, chats, says, read };
}

/** The answers `b` got from now on, with what was asked; `meanwhile` runs behind each before it is used, `older`: `a`'s app does not know the chats. */
function answers(a: Pc, b: Pc, options: { older?: boolean; meanwhile?: (page: Page, n: number) => void } = {}) {
  const got: Array<{ ask: Ask; page: Page }> = [];
  const serve = a.handlers.get(PULL_METHOD)!;
  if (options.older) a.handlers.set(PULL_METHOD, async (params, from) => { const { chats: _unknown, ...ask } = params as Ask; return serve(ask, from); });
  const call = b.h.services.devices.call.bind(b.h.services.devices) as (peer: string, method: string, params?: unknown) => Promise<unknown>;
  b.h.services.devices.call = (async (peer: string, method: string, params?: unknown) => {
    const answer = await call(peer, method, params);
    if (method === PULL_METHOD) { got.push({ ask: params as Ask, page: answer as Page }); options.meanwhile?.(answer as Page, got.length); }
    return answer;
  }) as typeof b.h.services.devices.call;
  return got;
}

/** What the windows of `pc` hear of its chat list from now on. */
function heard(pc: Pc) {
  const events: Array<{ event: 'all' | 'one'; chats: ConversationSummary[] }> = [];
  pc.h.bus.on('chats.loaded', ({ chats }) => { events.push({ event: 'all', chats }); });
  pc.h.bus.on('conversation.upserted', (chat) => { events.push({ event: 'one', chats: [chat] }); });
  return events;
}

const bodies = (pc: Pc, chat: string) => pc.h.chats.messages(chat).map((message) => message.body);
const unread = (pc: Pc, chats: string[]) => chats.map((id) => pc.h.chats.summary(id).unread);
const rows = (pages: Array<{ page: Page }>, kind: string) => pages.flatMap(({ page }) => page.rows.filter((row) => row.k === kind));

test('a new PC has all chats before the other lines, in the order they have there, and its list changes once', async () => {
  const { a, b, chats, read } = company();
  const [garden, house, boat] = chats;
  a.h.chats.edit(a.h.chats.messages(garden)[1].id, 'Line 1, edited', 'ag_mara'); // its line in the change list is the newest now
  for (const chat of [garden, house]) read(chat);
  const got = answers(a, b), events = heard(b);
  link(a, b);
  await settle();

  const ordinary = got.findIndex(({ page }) => !page.chats);
  const first = got.slice(0, ordinary);
  assert.equal(rows(first, 'files').length, 0, 'no other line among the chats');
  assert.equal(new Set(rows(first, 'messages').map((row) => row.id)).size, 24, 'every line of every chat came with them');
  assert.equal(rows(first, 'messages').length, 24, 'each once');
  assert.ok(first.length <= 10, `in few answers (${first.length}), not in ${got.length}`);
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat), 'a chat reads the same on both');
  assert.deepEqual(unread(b, chats), unread(a, chats), 'and shows the same dots');
  assert.deepEqual(unread(b, [garden, house, boat]), [0, 0, 6]);

  assert.equal(events.filter(({ event }) => event === 'all').length, 1, 'the list changes once');
  const [all, ...rest] = events;
  assert.equal(all.event, 'all', 'with all chats at once, before any alone');
  assert.deepEqual(new Set(all.chats.map((chat) => chat.id)), new Set(chats));
  assert.deepEqual(chats.map((id) => all.chats.find((chat) => chat.id === id)!.unread), unread(a, chats), 'with their dots already right');
  for (const { chats: [chat] } of rest) assert.deepEqual(chat, all.chats.find(({ id }) => id === chat.id), 'what follows one by one says the same');

  const files = (pc: Pc) => Number(pc.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM files')!.n);
  assert.equal(files(b), files(a), 'and the other lines are all here in the end');
});

test('a PC that was away for long gets what changed in the chats first: new lines, removed ones and what was read', async () => {
  const { net, a, b, chats, says, read } = company();
  const [garden, house, boat, car] = chats;
  for (const chat of chats) read(chat);
  link(a, b);
  await settle();
  assert.deepEqual(unread(b, chats), [0, 0, 0, 0]);

  net.part(a, b);
  for (let i = 6; i < 10; i++) for (const chat of [garden, house]) says(chat, `Line ${i}`);
  a.h.chats.removeMessage(a.h.chats.messages(boat)[2].id, 'human');
  read(garden);
  const got = answers(a, b), events = heard(b);
  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  await settle();

  const first = got.slice(0, got.findIndex(({ page }) => !page.chats));
  assert.equal(rows(first, 'files').length, 0);
  assert.equal(rows(first, 'messages').length, 9, 'the eight new lines and the removed one, nothing it had already');
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat));
  assert.deepEqual(unread(b, chats), [0, 4, 0, 0]);
  assert.equal(events.filter(({ event }) => event === 'all').length, 1, 'the list changes once');
  assert.ok(events.every(({ chats: told }) => told.every((chat) => chat.id !== garden || chat.unread === 0)), 'no dot for what was read on the other PC');
  assert.ok(events.every(({ chats: told }) => told.every((chat) => chat.id !== car)), 'and nothing of a chat that did not change');
});

test('a link that breaks among the chats goes on where it stopped, and shows meanwhile what is here', async () => {
  const { net, a, b, chats } = company();
  const events = heard(b);
  const got = answers(a, b, { meanwhile: (_page, n) => { if (n === 3) net.part(a, b); } });
  link(a, b);
  await settle();
  assert.equal(got.length, 3, 'the third answer was the last');
  const before = events.length;
  assert.ok(before > 0, 'what came is in the list, not held for a link that is gone');

  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  await settle();
  const first = got.slice(0, got.findIndex(({ page }) => !page.chats));
  assert.equal(rows(first, 'messages').length, 24, 'no line of a chat came twice');
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat));
  assert.deepEqual(unread(b, chats), unread(a, chats));
});

test('an app that does not know the chats answers as ever: the list still changes once', async () => {
  const { a, b, chats } = company();
  const got = answers(a, b, { older: true }), events = heard(b);
  link(a, b);
  await settle();
  assert.ok(got.length > 20 && got.every(({ page }) => !('chats' in page)), 'ordinary answers only, also to an app that does not ask for the chats');
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat));
  assert.equal(events.filter(({ event }) => event === 'all').length, 1);
  assert.equal(events[0].event, 'all');
});

test('what is written while the other lines still come does not wait for them', async () => {
  const { a, b, chats, says } = company();
  let written: string | undefined, filesThen = -1;
  const files = () => Number(b.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM files')!.n);
  answers(a, b, { meanwhile: (page) => { if (!page.chats && !written) written = says(chats[1], 'Just now').id; } });
  b.h.bus.on('message.created', (message) => { if (message.id === written) filesThen = files(); });
  link(a, b);
  await settle();
  assert.ok(filesThen >= 0, 'it is here');
  assert.ok(filesThen < files() / 2, `with ${filesThen} of ${files()} other lines`);
});
