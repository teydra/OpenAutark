// Ids move to a new device number (runtime/numbers) while the sync is under way: an answer that names the old ids is asked for
// once more (devices/sync/pull.ts), a chat whose new id stands on the other side of a chat of the very same time still arrives
// whole (feed.ts renamed), a read mark that waits for its line waits on under the new ids of both, and the list stays held until
// all is here, with the chats kept back under the ids they have now; only a chat that comes under the old id of another one here
// is told at once (chat-hold.ts), also when the numbers moved with a join and not with an answer of the sync (lists.ts followMoves).
// Owns: these assertions, over the fake mesh (sync-net.ts). Never: who gives out numbers and when they change (numbers/*).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { chatChanged, heldBack, holdChats } from '../../../src/runtime/devices/sync/chat-hold.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Page } from '../../../src/runtime/devices/sync/serve.ts';
import { tellMoved } from '../../../src/runtime/numbers/index.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import { joinToday, link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';

const LINES = 12;

/** Two PCs of one person whose answers hold five lines each; `chat` makes a chat on `a`, `fill` gives it twelve lines; `stamped` gives a line a stamp of its chat's device as its id, as in the app. */
function pair() {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a', { pageSize: 5 }), makePc(net, 'dev_b', { pageSize: 5 })];
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  let count = 1_000;
  const stamped = (id: string, line: { id: string }): string => {
    const stamp = `${id.slice(0, id.lastIndexOf('.'))}.${count++}`;
    for (const table of ['feed', 'messages']) a.h.db.run(`UPDATE ${table} SET id = ? WHERE id = ?`, [stamp, line.id]);
    return stamp;
  };
  const fill = (id: string) => {
    for (let i = 0; i < LINES; i++) {
      a.h.clock.advance(1_000);
      stamped(id, a.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: `${id} line ${i}` }));
    }
  };
  const chat = (id: string) => a.h.chats.create({ id, agentIds: ['ag_mara'], createdBy: 'human', title: id });
  return { net, a, b, chat, fill, stamped };
}

/** The ids each device `from` made become ones of device `to`, as a new number does it (numbers/restamp.ts, index.ts). */
function move(pcs: Pc[], ...devices: Array<[from: number, to: number]>): void {
  for (const pc of pcs) {
    const { moved } = pc.h.db.tx(() => restamp(pc.h.db, new Map(), new Map(devices)));
    tellMoved(pc.h.db, [...moved]);
  }
}

/** Runs `then` behind every answer `b` gets, before it is used. */
function behind(b: Pc, then: (page: Page) => void): void {
  const call = b.h.services.devices.call.bind(b.h.services.devices) as (peer: string, method: string, params?: unknown) => Promise<unknown>;
  b.h.services.devices.call = (async (peer: string, method: string, params?: unknown) => {
    const answer = await call(peer, method, params);
    if (method === PULL_METHOD) then(answer as Page);
    return answer;
  }) as typeof b.h.services.devices.call;
}

const chats = (pc: Pc) => pc.h.db.all<{ id: string }>('SELECT id FROM conversations ORDER BY id').map((row) => row.id);
const lines = (pc: Pc) => pc.h.db.all<{ chat: string; body: string }>('SELECT conversation_id AS chat, body FROM messages ORDER BY chat, body').map((row) => `${row.chat}: ${row.body}`);

test('the ids move while an answer that names the old ones is in hand: no chat and no line stays under an old id', async () => {
  const { a, b, chat, fill } = pair();
  for (const id of ['1.1.100', '1.1.101']) { a.h.clock.advance(1_000); chat(id); fill(id); }
  let once = false;
  behind(b, (page) => {
    if (once || !page.rows.some((row) => row.k === 'messages')) return;
    once = true;
    move([a, b], [1, 6]);
  });
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(once, 'they moved meanwhile');
  assert.deepEqual(chats(b), ['1.6.100', '1.6.101']);
  assert.equal(lines(a).length, 2 * LINES);
  assert.deepEqual(lines(b), lines(a));
});

test('the ids move while the last answer of the chats is in hand: the list changes once, when all lines are here', async () => {
  const { a, b, chat, fill } = pair();
  for (const id of ['1.1.100', '1.1.101']) { a.h.clock.advance(1_000); chat(id); fill(id); }
  let once = false;
  behind(b, (page) => {
    if (once || !page.chats || page.chats.next) return;
    once = true;
    move([a, b], [1, 6]);
  });
  const told: Array<[chats: string[], lines: number]> = [];
  b.h.bus.on('chats.loaded', (event) => { told.push([event.chats.map((one) => one.id).sort(), lines(b).length]); });
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(once, 'they moved meanwhile');
  assert.deepEqual(told, [[['1.6.100', '1.6.101'], 2 * LINES]]);
  assert.deepEqual(lines(b), lines(a));
});

test('an answer thrown away because the ids moved still counts as an agreement: a later disagreement is settled again, not refused', async () => {
  const { a, b, chat, fill } = pair();
  chat('1.1.100');
  fill('1.1.100');
  let answers = 0;
  behind(b, (page) => {
    answers++;
    if (answers === 1 || answers === 3) (page as { who?: unknown }).who = undefined; // the two do not say the same
    if (answers === 2) move([a, b], [1, 6]);
  });
  link(a, b);
  assert.equal(await b.sync.core.pull(a.id), true, 'that run came to its end'); // false: refused, and only a later run goes on
  assert.ok(answers > 3, `it went on after the second disagreement (${answers} answers)`);
  assert.deepEqual(chats(b), ['1.6.100']);
  assert.equal(lines(a).length, LINES);
  assert.deepEqual(lines(b), lines(a));
});

test('two chats of the very same time, and the ids of one move while the other is on its way: both arrive whole', async () => {
  const { a, b, chat, fill } = pair();
  a.h.clock.advance(1_000);
  chat('1.1.100');
  chat('1.2.5');
  for (const id of ['1.1.100', '1.2.5']) fill(id);
  let inside = 0;
  behind(b, ({ chats: place }) => {
    if (place?.next?.[2] !== '1.2.5' || !(Number(place.next[3]) > 0) || place.next[3] === Number.MAX_SAFE_INTEGER || ++inside !== 2) return; // asked for from inside that chat, and still inside it
    move([a, b], [1, 6]); // 1.1.100 was still to come, 1.6.100 stands before 1.2.5
  });
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(inside >= 2, 'they moved meanwhile');
  assert.deepEqual(chats(b), ['1.2.5', '1.6.100']);
  assert.equal(lines(a).length, 2 * LINES);
  assert.deepEqual(lines(b), lines(a));
});

test('a read mark that waits for its line waits on under the new ids of the chat and the line, also when another chat takes the old one', async () => {
  const { net, a, b, chat, stamped } = pair();
  for (const id of ['1.1.100', '1.6.100']) { a.h.clock.advance(1_000); chat(id); }
  link(a, b);
  for (let i = 0; i < 2; i++) await settle();
  net.part(a, b);
  const says = (id: string) => { a.h.clock.advance(1_000); return stamped(id, a.h.chats.send({ conversationId: id, authorId: 'ag_mara', authorKind: 'agent', body: `News in ${id}` })); };
  const [first, second] = ['1.1.100', '1.6.100'].map(says);
  const mark = (id: string, line: string, l: number) => ({ k: 'reads', id, l, at: a.h.clock.now(), by: a.id, s: { reads: [['human', line]] } });
  await b.sync.receive([mark('1.1.100', first, 9_000), mark('1.6.100', second, 9_001)], a.id);
  move([a, b], [6, 7], [1, 6]);
  assert.deepEqual(chats(b).sort(), ['1.6.100', '1.7.100']);
  const waiting = b.h.db.all<{ key: string; value: string }>("SELECT key, value FROM kv WHERE ns = 'sync.read' ORDER BY key").map((row) => [row.key, JSON.parse(row.value) as string]);
  assert.deepEqual([first, second], ['1.1.1000', '1.6.1001']);
  assert.deepEqual(waiting, [['1.6.100/human', '1.6.1000'], ['1.7.100/human', '1.7.1001']]);
  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  for (let i = 0; i < 2; i++) await settle();
  assert.deepEqual(lines(b), lines(a));
  assert.deepEqual(['1.6.100', '1.7.100'].map((id) => b.h.chats.summary(id).unread), [0, 0], 'read as soon as they are here');
});

test('a chat kept back while the list is held stays kept back under its new id, and the windows hear of it at the end', () => {
  const { a, chat, fill } = pair();
  a.h.clock.advance(1_000);
  for (const id of ['1.1.100', '1.1.101']) chat(id);
  fill('1.1.100');
  const heard: string[] = [];
  const hear = (list: ConversationSummary[]) => { heard.push(...list.map((one) => one.id)); };
  a.h.bus.on('chats.loaded', (event) => hear(event.chats));
  a.h.bus.on('conversation.upserted', (one) => hear([one]));
  const release = holdChats(a.h.services);
  for (const id of ['1.1.100', '1.1.101']) chatChanged(a.h.services, id);
  move([a], [1, 6]);
  assert.ok(heldBack(a.h.services, '1.6.100'));
  a.h.chats.markRead('1.6.100', 'human', a.h.chats.messages('1.6.100').at(-1)!.seq);
  assert.deepEqual(heard, [], 'nothing of it while the list is held');
  release();
  assert.deepEqual([...new Set(heard)].sort(), ['1.6.100', '1.6.101']);
});

test('a chat that comes under the old id of one here is told at once, though the list is held: the windows still show the other one there', async () => {
  const { a, b, chat, fill } = pair();
  b.h.chats.create({ id: '1.1.100', agentIds: ['ag_mara'], createdBy: 'human', title: 'Mine' });
  move([b], [1, 6]);
  for (const id of ['1.1.100', '1.1.101']) { a.h.clock.advance(1_000); chat(id); fill(id); }
  const told: Array<[what: string, all: boolean]> = [];
  const hear = (what: string) => { told.push([what, lines(b).length === 2 * LINES]); };
  b.h.bus.on('chats.loading', ({ loading }) => hear(loading ? 'loading' : 'loaded'));
  b.h.bus.on('conversation.upserted', (one) => hear(`${one.id} ${one.title}`));
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(b.h.chats.summary('1.6.100').title, 'Mine');
  assert.deepEqual(told.slice(0, 2), [['loading', false], ['1.1.100 1.1.100', false]], 'whose id it is now, before its lines are here');
  assert.deepEqual(told.slice(2, -1).sort(), [['1.1.100 1.1.100', true], ['1.1.101 1.1.101', true]], 'and all else once, at the end');
  assert.deepEqual(told.at(-1), ['loaded', true]);
});

test('the numbers move with a join: the company\'s chat that comes under the old id of one here is told before the next answer is asked for', async () => {
  const { net, a, b, chat, fill } = pair();
  chat('1.1.100');
  a.h.chats.update('1.1.100', { title: 'Company' }, 'human');
  fill('1.1.100');
  b.h.clock.advance(1_000); // independent chats: same number before the join, different beginnings (chatRefOf)
  b.h.chats.create({ id: '1.1.100', agentIds: ['ag_mara'], createdBy: 'human', title: 'Local' });
  assert.notEqual(a.h.chats.get('1.1.100')!.chatRef, b.h.chats.get('1.1.100')!.chatRef);
  let shown = 'Local';
  b.h.bus.on('conversation.upserted', (one) => { if (one.id === '1.1.100') shown = one.title; });
  b.h.bus.on('conversation.removed', (one) => { if (one.id === '1.1.100') shown = ''; });
  const seen: string[] = [];
  const call = b.h.services.devices.call.bind(b.h.services.devices) as (peer: string, method: string, params?: unknown) => Promise<unknown>;
  b.h.services.devices.call = (async (peer: string, method: string, params?: unknown) => {
    if (method === PULL_METHOD && b.h.chats.get('1.1.100')?.title === 'Company') seen.push(shown);
    return call(peer, method, params);
  }) as typeof b.h.services.devices.call;
  joinToday(a, b);
  assert.equal(b.h.chats.get('1.2.100')?.title, 'Local');
  relink(net);
  await settle();
  assert.ok(seen.length > 0, 'it asked on after the chat was here');
  assert.deepEqual([...new Set(seen)], ['Company']);
});

test('two device numbers swap: a new PC takes both chats with their own lines before either PC restarts', async () => {
  const { a, b, chat, fill } = pair();
  const x = '1.2.1', y = '1.3.1';
  chat(x);
  fill(x);
  chat(y);
  fill(y);
  const versions = [x, y].map(id => a.sync.core.feed.get('conversations', id)!.l);
  move([a], [2, 3], [3, 2]);
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  for (const pc of [a, b]) {
    assert.deepEqual([y, x].map(id => pc.sync.core.feed.get('conversations', id)?.l), versions);
    assert.deepEqual([y, x].map(id => pc.h.chats.get(id)?.title), [x, y]);
    assert.deepEqual(lines(pc), [x, y].flatMap(id => Array.from({ length: LINES }, (_, i) => `${id}: ${id === x ? y : x} line ${i}`)).sort());
  }
});
