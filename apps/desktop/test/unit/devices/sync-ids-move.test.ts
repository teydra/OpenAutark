// Ids move to a new device number (runtime/numbers) while the sync is under way: an answer that names the old ids is asked for
// once more (devices/sync/pull.ts), a chat whose new id stands on the other side of a chat of the very same time still arrives
// whole (feed.ts renamed), a read mark that waits for its line waits under the chat's new id, and a chat kept back while the
// list is held stays kept back (chat-hold.ts).
// Owns: these assertions, over the fake mesh (sync-net.ts). Never: who gives out numbers and when they change (numbers/*).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { chatChanged, heldBack, holdChats } from '../../../src/runtime/devices/sync/chat-hold.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Page } from '../../../src/runtime/devices/sync/serve.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const LINES = 12;

/** Two PCs of one person whose answers hold five lines each; `chat` makes a chat on `a`, `fill` gives it twelve lines whose ids are stamps of the chat's device, as in the app. */
function pair() {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a', { pageSize: 5 }), makePc(net, 'dev_b', { pageSize: 5 })];
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  let count = 1_000;
  const fill = (id: string) => {
    for (let i = 0; i < LINES; i++) {
      a.h.clock.advance(1_000);
      const line = a.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: `${id} line ${i}` });
      const stamp = `${id.slice(0, id.lastIndexOf('.'))}.${count++}`;
      for (const table of ['feed', 'messages']) a.h.db.run(`UPDATE ${table} SET id = ? WHERE id = ?`, [stamp, line.id]);
    }
  };
  const chat = (id: string) => a.h.chats.create({ id, agentIds: ['ag_mara'], createdBy: 'human', title: id });
  return { net, a, b, chat, fill };
}

/** The ids device `from` made become ones of device `to`, as a new number does it (numbers/restamp.ts, lists.ts). */
function move(pcs: Pc[], from: number, to: number): void {
  for (const pc of pcs) pc.sync.core.feed.renamed([...pc.h.db.tx(() => restamp(pc.h.db, new Map(), new Map([[from, to]]))).moved]);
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
    move([a, b], 1, 6);
  });
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(once, 'they moved meanwhile');
  assert.deepEqual(chats(b), ['1.6.100', '1.6.101']);
  assert.equal(lines(a).length, 2 * LINES);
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
    move([a, b], 1, 6); // 1.1.100 was still to come, 1.6.100 stands before 1.2.5
  });
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(inside >= 2, 'they moved meanwhile');
  assert.deepEqual(chats(b), ['1.2.5', '1.6.100']);
  assert.equal(lines(a).length, 2 * LINES);
  assert.deepEqual(lines(b), lines(a));
});

test('a read mark that waits for its line waits under the new id of its chat, also when another chat takes the old one', async () => {
  const { net, a, b, chat } = pair();
  for (const id of ['1.1.100', '1.6.100']) { a.h.clock.advance(1_000); chat(id); }
  link(a, b);
  for (let i = 0; i < 2; i++) await settle();
  net.part(a, b);
  const says = (id: string) => { a.h.clock.advance(1_000); return a.h.chats.send({ conversationId: id, authorId: 'ag_mara', authorKind: 'agent', body: `News in ${id}` }); };
  const [first, second] = ['1.1.100', '1.6.100'].map(says);
  const mark = (id: string, line: string, l: number) => ({ k: 'reads', id, l, at: a.h.clock.now(), by: a.id, s: { reads: [['human', line]] } });
  await b.sync.receive([mark('1.1.100', first.id, 9_000), mark('1.6.100', second.id, 9_001)], a.id);
  for (const pc of [a, b]) pc.sync.core.feed.renamed([...pc.h.db.tx(() => restamp(pc.h.db, new Map(), new Map([[6, 7], [1, 6]]))).moved]);
  assert.deepEqual(chats(b).sort(), ['1.6.100', '1.7.100']);
  const waiting = b.h.db.all<{ key: string; value: string }>("SELECT key, value FROM kv WHERE ns = 'sync.read' ORDER BY key").map((row) => [row.key, JSON.parse(row.value) as string]);
  assert.deepEqual(waiting, [['1.6.100/human', first.id], ['1.7.100/human', second.id]]);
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
  move([a], 1, 6);
  a.h.bus.emit('ids.moved', { sources: [['1.1', '1.6']] });
  assert.ok(heldBack(a.h.services, '1.6.100'));
  a.h.chats.markRead('1.6.100', 'human', a.h.chats.messages('1.6.100').at(-1)!.seq);
  assert.deepEqual(heard, [], 'nothing of it while the list is held');
  release();
  assert.deepEqual([...new Set(heard)].sort(), ['1.6.100', '1.6.101']);
});
