// The chats come first (devices/sync/chats-first.ts) and the list changes once for them (devices/sync/chat-hold.ts): on a PC
// that is new and on one that was away for long, all chats are here before the many other lines, each chat's lines in the
// order of the PC they come from, and the windows hear of them in one event, with the dots that PC shows. A broken link goes
// on where it stopped; a PC whose app does not know this answers as ever, and so does a member's to a company's; what is
// written meanwhile does not wait; nothing comes twice and nothing gets lost on the way.
// Owns: these assertions, over the fake mesh (sync-net.ts). Never: what one chat's row says, the windows' own order.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { placeOf } from '../../../src/runtime/devices/sync/chats-first.ts';
import { POSITION_NS, PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { Ask, Page } from '../../../src/runtime/devices/sync/serve.ts';
import { COMPANY_ROOM_ID, createCompanyRoom } from '../../../src/runtime/chat/company-room.ts';
import { gate, link, makePc, Net, settle, type Pc } from './sync-net.ts';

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
function answers(a: Pc, b: Pc, options: { older?: boolean; meanwhile?: (page: Page, n: number) => void | Promise<void> } = {}) {
  const got: Array<{ ask: Ask; page: Page }> = [];
  const serve = a.handlers.get(PULL_METHOD)!;
  if (options.older) a.handlers.set(PULL_METHOD, async (params, from) => { const { chats: _unknown, chatsFirst: _too, ...ask } = params as Ask; return serve(ask, from); });
  const call = b.h.services.devices.call.bind(b.h.services.devices) as (peer: string, method: string, params?: unknown) => Promise<unknown>;
  b.h.services.devices.call = (async (peer: string, method: string, params?: unknown) => {
    const answer = await call(peer, method, params);
    if (method === PULL_METHOD) { got.push({ ask: params as Ask, page: answer as Page }); await options.meanwhile?.(answer as Page, got.length); }
    return answer;
  }) as typeof b.h.services.devices.call;
  return got;
}

/** Runs `write` on a PC and waits until the other one was told of it, as in a real answer's time. */
async function told(net: Net, write: () => void): Promise<void> {
  const calls = net.calls.length;
  write();
  for (let i = 0; i < 100 && net.calls.length === calls; i++) await new Promise((resolve) => setTimeout(resolve, 1));
}

/** What the windows of `pc` hear of its chat list from now on. */
function heard(pc: Pc) {
  const events: Array<{ event: 'all' | 'one'; chats: ConversationSummary[] }> = [];
  pc.h.bus.on('chats.loaded', ({ chats }) => { events.push({ event: 'all', chats }); });
  pc.h.bus.on('conversation.upserted', (chat) => { events.push({ event: 'one', chats: [chat] }); });
  return events;
}

const files = (pc: Pc) => Number(pc.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM files')!.n);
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

  assert.equal(rows(got, 'messages').length, 24, 'the ordinary run does not send them again');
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

test('the PC that was here all along does not hold its list for the one that comes back: that one has nothing new for it', async () => {
  const { net, a, b, chats, says } = company();
  link(a, b);
  await settle();
  net.part(a, b);
  for (let i = 6; i < 10; i++) for (const chat of chats) says(chat, `Line ${i}`);
  const got = answers(b, a), signs = { a: [] as boolean[], b: [] as boolean[] };
  a.h.bus.on('chats.loading', ({ loading }) => { signs.a.push(loading); });
  b.h.bus.on('chats.loading', ({ loading }) => { signs.b.push(loading); });
  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  await settle();

  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat));
  assert.ok(got.some(({ page }) => page.chats?.next && !page.rows.length), 'it did go through what the other one took in, in empty answers');
  assert.deepEqual(rows(got, 'messages'), [], 'its own lines did not come back');
  assert.deepEqual(signs, { a: [], b: [true, false] }, 'only the one that takes them in says that it loads');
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
  const { net, a, b, chats, says } = company();
  let written: string | undefined, filesThen = -1;
  answers(a, b, { meanwhile: async (page) => {
    if (page.chats || written) return;
    await told(net, () => { written = says(chats[1], 'Just now').id; });
  } });
  b.h.bus.on('message.created', (message) => { if (message.id === written) filesThen = files(b); });
  link(a, b);
  await settle();
  assert.ok(filesThen >= 0, 'it is here');
  assert.ok(filesThen < files(b) / 2, `with ${filesThen} of ${files(b)} other lines`);
  assert.equal(files(b), files(a), 'and they all come too');
});

test('what is written in a chat that is through, while others still come, does not wait for the other lines either', async () => {
  const { net, a, b, chats, says } = company();
  let written: string | undefined, filesThen = -1;
  answers(a, b, { meanwhile: async (page) => {
    if (written || page.chats?.next?.[2] !== chats[1]) return; // the newest chat comes first
    await told(net, () => { written = says(chats[3], 'Just now').id; });
  } });
  b.h.bus.on('message.created', (message) => { if (message.id === written) filesThen = files(b); });
  link(a, b);
  await settle();
  assert.ok(filesThen >= 0, 'it is here');
  assert.ok(filesThen < files(b) / 2, `with ${filesThen} of ${files(b)} other lines`);
});

test('a chat read again before its turn shows no dot in the first list, including its new line', async () => {
  const { net, a, b, chats, says, read } = company();
  const [oldest, , , newest] = chats;
  read(oldest);
  const events = heard(b);
  let written = false;
  answers(a, b, { meanwhile: async (page) => {
    if (written || page.chats?.next?.[2] !== newest) return;
    written = true;
    await told(net, () => { says(oldest, 'Seventh line'); read(oldest); });
  } });
  link(a, b);
  await settle();
  const first = events.find(({ event }) => event === 'all')?.chats.find(({ id }) => id === oldest);
  assert.equal(first?.last?.body, 'Seventh line', 'the round reached the chat after the write');
  assert.equal(first?.unread, 0, 'its read mark came with it, not in a later round');
});

test('agents that write all the time do not hold back the other lines', async () => {
  const { net, a, b, chats } = company();
  const UNTIL = 40;
  let filesThen = -1;
  const got = answers(a, b, { meanwhile: async (_page, n) => {
    if (n === UNTIL) filesThen = files(b);
    if (n >= UNTIL) return;
    await told(net, () => {
      a.h.clock.advance(1_000);
      a.h.chats.send({ conversationId: chats[n % chats.length], authorId: 'ag_mara', authorKind: 'agent', body: `Meanwhile ${n}` });
    });
  } });
  link(a, b);
  await settle();
  const through = got.slice(0, UNTIL).flatMap(({ page }, n) => (page.chats && !page.chats.next ? [n] : []));
  assert.ok(through.length >= 8, `the chats go on coming (${through.length} rounds)`);
  for (const n of through) assert.ok(!got[n + 1].page.chats, 'behind each round through the chats the other lines have an answer');
  assert.ok(filesThen >= 30, `so the files come meanwhile (${filesThen} of ${files(a)})`);
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat), 'and the chats are the same');
  assert.equal(files(b), files(a));
});

test('a full page written between answers in the newest chat cannot starve the older chats or the other lines', async () => {
  const { net, a, b, chats, read } = company();
  const [oldest, , , newest] = chats;
  read(oldest);
  let writing = false, pages = 0, reached = false;
  answers(a, b, { meanwhile: async (page) => {
    if (!writing && page.chats?.next?.[2] !== newest) return;
    if (pages >= 8) return;
    if (!page.chats && bodies(b, oldest).length === 6) reached = true;
    await told(net, () => {
      if (!writing) {
        writing = true;
        a.h.chats.edit(a.h.chats.messages(oldest)[1].id, 'Edited during the round', 'ag_mara');
      }
      for (let i = 0; i < PAGE; i++) {
        a.h.clock.advance(1_000);
        a.h.chats.send({ conversationId: newest, authorId: 'ag_mara', authorKind: 'agent', body: `Page ${pages}, line ${i}` });
      }
      pages++;
    });
  } });
  link(a, b);
  await settle();
  assert.equal(pages, 8);
  assert.ok(reached, 'the oldest chat arrived and an ordinary page followed while the writer was still busy');
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat), 'including the edit in place and the new lines');
  assert.deepEqual(unread(b, chats), unread(a, chats));
  assert.equal(files(b), files(a));
});

test('they go on too when the link breaks after every answer: that they are next is kept with the position', async () => {
  const { net, a, b, chats } = company();
  let breaks = true;
  const got = answers(a, b, { meanwhile: () => { if (breaks) net.part(a, b); } });
  const back = async () => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); await settle(); };
  link(a, b);
  await settle();
  for (let n = 0; n < 30; n++) {
    a.h.clock.advance(1_000);
    a.h.chats.send({ conversationId: chats[n % chats.length], authorId: 'ag_mara', authorKind: 'agent', body: `Meanwhile ${n}` });
    await back();
  }
  assert.equal(got.length, 31, 'one answer each time');
  const filesThen = files(b), ends = got.flatMap(({ page }, n) => (page.chats && !page.chats.next ? [n] : []));
  assert.ok(ends.length >= 8, `the chats go on coming (${ends.length} rounds)`);
  for (const n of ends.filter((end) => end < 30)) assert.ok(!got[n + 1].page.chats, 'behind each round the other lines have an answer');
  assert.ok(filesThen >= 30, `so the files come meanwhile (${filesThen} of ${files(a)})`);

  breaks = false;
  await back();
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat));
  assert.equal(files(b), files(a));
});

test('an answer with the other lines that never comes holds the chats back for one run at most', async () => {
  const { net, a, b, chats } = company();
  link(a, b);
  await settle();
  const all = files(b);
  let broken = 0, breaks = true;
  const serve = a.handlers.get(PULL_METHOD)!;
  a.handlers.set(PULL_METHOD, async (params, from) => {
    const page = await serve(params, from) as Page;
    if (!breaks || page.chats) return page;
    broken++;
    net.part(a, b);
    throw new Error('the link broke');
  });
  const back = async () => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); await settle(); };
  net.part(a, b);
  // More than one answer holds: with less to send there is one answer for everything.
  for (let n = 0; n < 3 * PAGE; n++) a.h.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [hex(1_000 + n), 'notes.txt', 'text/plain', 10, a.h.clock.now()]);
  for (let n = 0; n < 8; n++) {
    a.h.clock.advance(1_000);
    a.h.chats.send({ conversationId: chats[n % chats.length], authorId: 'ag_mara', authorKind: 'agent', body: `Meanwhile ${n}` });
    await back();
    assert.equal(broken, n + 1, 'every link broke on the other lines');
    if (n) assert.ok(bodies(b, chats[(n - 1) % chats.length]).includes(`Meanwhile ${n - 1}`), `line ${n - 1} is here with the second link at the latest`);
  }
  assert.equal(files(b), all, 'and none of the other lines came');

  breaks = false;
  await back();
  assert.equal(files(b), files(a));
  for (const chat of chats) assert.deepEqual(bodies(b, chat), bodies(a, chat));
});

test('later rounds pass only the chats where something changed', async () => {
  const { net, a, b, chats, says, read } = company();
  for (let i = 0; i < 20; i++) a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title: `Quiet ${i}` });
  link(a, b);
  await settle();
  net.part(a, b);
  says(chats[0], 'New');
  read(chats[1]);
  const got = answers(a, b);
  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  await settle();
  assert.equal(got.filter(({ page }) => page.chats).length, 1, 'one answer, not one for every five chats');
  assert.deepEqual(got[0].page.rows.map((row) => row.k).sort(), ['conversations', 'messages', 'reads']);
  assert.deepEqual(bodies(b, chats[0]), bodies(a, chats[0]));
  assert.deepEqual(unread(b, chats), unread(a, chats));
});

test('a line that one side cannot read or write now comes later, though its chat is through', async () => {
  const { a, b, chats } = company();
  const [garden, house] = chats;
  const [unread, unwritten] = [a.h.chats.messages(garden)[3].id, a.h.chats.messages(house)[4].id];
  const broken = { on: true };
  const theirs = a.sync.core.kinds.get('messages')!, mine = b.sync.core.kinds.get('messages')!;
  const [read, write] = [theirs.read.bind(theirs), mine.write.bind(mine)];
  theirs.read = (key) => { if (broken.on && key === unread) throw new Error('the row does not parse'); return read(key); };
  mine.write = (key, ...rest) => { if (broken.on && key === unwritten) throw new Error('the disk is full'); return write(key, ...rest); };
  const retry = () => new KvRepo(b.h.db).get<{ retry: Array<[string, string]> }>(POSITION_NS, 'dev_a')!.retry.map(([, id]) => id).sort();
  link(a, b);
  await settle();
  assert.equal(chats.reduce((sum, chat) => sum + bodies(b, chat).length, 0), 22, 'all others are here');
  assert.deepEqual(retry(), [unread, unwritten].sort(), 'both are kept to be asked for');

  broken.on = false;
  await b.sync.core.pull('dev_a');
  await settle();
  for (const chat of chats) assert.deepEqual(bodies(b, chat).sort(), bodies(a, chat).sort());
  assert.deepEqual(retry(), []);
});

test('where only other lines are new there is no answer for the chats, and it says that none is missing', async () => {
  const { net, a, b } = company();
  link(a, b);
  await settle();
  net.part(a, b);
  for (let i = 0; i < 30; i++) a.h.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [hex(1_000 + i), 'notes.txt', 'text/plain', 10, a.h.clock.now()]);
  const got = answers(a, b);
  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  await settle();
  assert.equal(got[0].page.chats, null);
  assert.equal(rows([got[0]], 'files').length, PAGE, 'the first answer brings them already');
  assert.equal(files(b), files(a));
});

test('a member\'s PC sends the company\'s its lines in their order: there they are weighed by what stands there then', async () => {
  const net = new Net();
  const [a, e] = [makePc(net, 'dev_a', { pageSize: PAGE }), makePc(net, 'dev_e', { pageSize: PAGE })];
  link(a, e, 'per_lena000001');
  await settle();
  net.part(a, e);
  const chat = e.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Hers' });
  for (let i = 0; i < 20; i++) e.h.chats.send({ conversationId: chat.id, authorId: 'human', body: `Line ${i}` });
  const [up, down] = [answers(e, a), answers(a, e)];
  net.together(a, e);
  a.sync.core.online(e.id);
  e.sync.core.online(a.id);
  await settle();
  assert.ok(up.length > 1 && up.every(({ ask, page }) => 'who' in ask && !page.chats), 'no chats ahead of the rest');
  assert.ok(up.some(({ ask }) => ask.chatsFirst), 'though they were asked for');
  assert.ok(down.length > 0);
});

/** Two PCs that each make a chat under one id: `a` writes in it and in six newer chats, then `b` makes its own, so that one is the newest. */
function madeOnBoth(chat: string, make: (pc: Pc) => void) {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a', { pageSize: PAGE }), makePc(net, 'dev_b', { pageSize: PAGE })];
  const tick = () => { for (const pc of [a, b]) pc.h.clock.advance(1_000); };
  const says = (pc: Pc, to: string, body: string) => { tick(); pc.h.chats.send({ conversationId: to, authorId: 'human', authorKind: 'human', body }); };
  const newChat = (title: string) => { tick(); return a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title }).id; };
  const madeAt = (pc: Pc) => pc.h.db.get<{ at: number }>('SELECT created_at AS at FROM conversations WHERE id = ?', [chat])!.at;
  const both = () => {
    tick();
    make(a);
    for (let i = 0; i < 12; i++) says(a, chat, `Line ${i}`);
    for (let c = 0; c < 6; c++) { const other = newChat(`Chat ${c}`); for (let i = 0; i < 4; i++) says(a, other, `Line ${c}.${i}`); }
    tick();
    make(b);
    says(b, chat, 'From the other PC');
  };
  /** Links them; `a` gets `b`'s row of the chat only when `b`'s round has passed the place that row's time gives it. */
  const meet = async (connect: () => void) => {
    const held = gate(), serve = b.handlers.get(PULL_METHOD)!;
    b.handlers.set(PULL_METHOD, async (params, from) => { await held.passed; return serve(params, from); });
    const before = madeAt(a), later = madeAt(b);
    let movedAt: Page['chats'];
    answers(a, b, { meanwhile: async ({ chats }) => {
      if (movedAt || chats?.next?.[0] !== 1 || Number(chats.next[1]) >= later) return;
      held.open();
      for (let i = 0; i < 1_000 && madeAt(a) !== later; i++) await new Promise((resolve) => setTimeout(resolve, 1));
      movedAt = chats;
    } });
    connect();
    await settle();
    assert.ok(before < later && madeAt(a) === later, "the other PC's row stands on both, with its later time");
    assert.ok(Number(movedAt?.next?.[1]) > before, 'and came while the round had not reached the chat yet');
    const all = [...Array.from({ length: 12 }, (_, i) => `Line ${i}`), 'From the other PC'].sort();
    for (const pc of [b, a]) assert.deepEqual(bodies(pc, chat).sort(), all, `every line is on ${pc.id}`);
    const calls = net.calls.length;
    await settle();
    assert.equal(net.calls.length, calls, 'and nothing goes to and fro');
  };
  return { net, a, b, says, newChat, both, meet };
}

test('the company room of a PC that was used alone before: its later time moves the chat behind the round, and no line stays behind', async () => {
  const { a, b, both, meet } = madeOnBoth(COMPANY_ROOM_ID, (pc) => createCompanyRoom(pc.h.services));
  a.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  both();
  await meet(() => link(a, b));
});

test('a task\'s room both PCs made while they were apart: no line stays behind either', async () => {
  const { net, a, b, says, newChat, both, meet } = madeOnBoth('task_1', (pc) => pc.h.chats.create({ id: 'task_1', title: '', agentIds: ['ag_mara'], createdBy: 'human', settings: { history: 'full' } }));
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const before = newChat('Before');
  link(a, b);
  await settle();
  net.part(a, b);
  for (let i = 0; i < 60; i++) says(b, before, `On the other PC ${i}`); // more changes there: its row of the room is the newer one
  both();
  await meet(() => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); });
});

test('a move just as the other lines get their turn replays the chats in their own order', async () => {
  const { a, b, chats: [chat], says } = company();
  let before: string | undefined;
  const got = answers(a, b, { meanwhile: (page) => {
    if (before !== undefined || !page.chats || page.chats.next) return;
    before = page.epoch;
    const first = says(chat, 'First');
    says(chat, 'Second');
    a.h.chats.edit(first.id, 'First, edited', 'ag_mara'); // after Second, on a later ordinary page
    a.sync.core.feed.renamed([['1.7.1', '1.8.1']]); // a move outside this chat
  } });
  link(a, b);
  await settle();
  const changed = got.findIndex(({ page }) => page.epoch !== before);
  assert.ok(changed > 0, 'the list changed after a round through the chats');
  assert.equal(got[changed + 1]?.ask.chatsFirst, true, 'the ordinary answer was put aside for the chats');
  assert.deepEqual(bodies(b, chat).slice(-2), ['First, edited', 'Second']);
});

test('the ids of the PC that answers move while a chat is on its way: the rest of that chat comes under its new one', async () => {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a', { pageSize: PAGE }), makePc(net, 'dev_b', { pageSize: PAGE })];
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  for (let c = 0; c < 3; c++) {
    const chat = `1.1.${100 + c}`;
    a.h.clock.advance(1_000);
    a.h.chats.create({ id: chat, agentIds: ['ag_mara'], createdBy: 'human', title: `Chat ${c}` });
    for (let i = 0; i < 12; i++) {
      a.h.clock.advance(1_000);
      const { id } = a.h.chats.send({ conversationId: chat, authorId: 'human', authorKind: 'human', body: `Line ${c}.${i}` }), stamp = `1.1.${200 + c * 12 + i}`;
      a.h.db.run('UPDATE feed SET id = ? WHERE id = ?', [stamp, id]);
      a.h.db.run('UPDATE messages SET id = ? WHERE id = ?', [stamp, id]);
    }
  }
  let place: unknown;
  answers(a, b, { meanwhile: (page) => {
    if (place || !page.chats?.next?.[3]) return; // the first answer that ends inside a chat
    place = page.chats.next;
    for (const pc of [a, b]) pc.sync.core.feed.renamed([...pc.h.db.tx(() => restamp(pc.h.db, new Map(), new Map([[1, 6]]))).moved]);
  } });
  link(a, b);
  await settle();
  await settle();
  assert.match(String((place as unknown[])[2]), /^1\.1\./, 'it stopped in a chat under its old id');
  for (let c = 0; c < 3; c++) assert.deepEqual(bodies(b, `1.6.${100 + c}`).sort(), bodies(a, `1.6.${100 + c}`).sort(), `Chat ${c}`);
  assert.equal(bodies(b, '1.6.102').length, 12);
});

test('a place among the chats counts for that very list only', () => {
  const chats = { epoch: 'e1', since: 40 };
  assert.deepEqual(placeOf({ epoch: 'e1', after: 50, chats }, 50, 'e1', 60), chats);
  assert.deepEqual(placeOf({ epoch: '', after: 0, chats }, 0, 'e1', 60), chats, 'the chats are through, the ordinary run has not begun');
  assert.equal(placeOf({ epoch: 'e2', after: 50, chats }, 50, 'e2', 60), undefined, 'another list');
  assert.equal(placeOf({ epoch: 'e1', after: 50, chats }, 0, 'e1', 45), undefined, 'the list came back from a backup: it starts over, its chats too');
  assert.equal(placeOf({ epoch: '', after: 0, chats }, 0, 'e1', 30), undefined, 'the same before the ordinary run');
  assert.equal(placeOf({ epoch: 'e1', after: 20, chats: { ...chats, upTo: 70, next: [1, 5, 'x', 2] } }, 20, 'e1', 60), undefined, 'and on the way through them');
  for (const odd of [null, 7, 'x', [], {}, { epoch: 'e1', since: -1 }, { epoch: 'e1', since: '40' }]) assert.equal(placeOf({ epoch: 'e1', after: 50, chats: odd as never }, 50, 'e1', 60), undefined);
});
