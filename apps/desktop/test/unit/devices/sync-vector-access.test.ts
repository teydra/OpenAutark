// Who gets what in the version-vector sync (identity-sync §3.5 Access, P6; devices/sync/access.ts, backfill.ts): a phone
// keeps a window – recent lines only – and forwards only its own entries, so its claim never stands for anyone else's
// changes; a member's device holds only its person's part, so its claim covers only its user's changes and a CEO device
// never takes an incomplete vector from it; a member who joins a chat that shares its history gets its earlier lines once.
// Owns: these assertions. Never: a real channel (sync-net.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WINDOW_MS } from '../../../src/runtime/devices/sync/access.ts';
import { link, makePc, Net, settle, unitsIn, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const source = (pc: Pc) => `${pc.device.user}.${pc.device.n}`;
const bodies = (pc: Pc, chat: string) => pc.h.chats.messages(chat).map((line) => line.body);

test('a phone keeps a window: recent lines come, older ones stay on the PC; its own line goes everywhere, others\' never through it', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const phone = makePc(net, 'dev_phone', 0, { kind: 'phone' });
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Plans' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'weeks ago' });
  for (const pc of [a, b, phone]) pc.h.clock.advance(WINDOW_MS + 60_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'today' });
  link(a, phone);
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(bodies(phone, chat.id), ['today'], 'only the window: older lines come by RPC (P8)');

  link(phone, b); // B and A never link: the phone sits between them
  const line = phone.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'from my phone' });
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(a.h.chats.message(line.id)?.body, 'from my phone', 'its own line reaches A');
  assert.equal(b.h.chats.get(chat.id), undefined, 'A\'s chat does not reach B through the phone');
  assert.equal(b.h.chats.message(line.id), undefined, '… and so neither does the line that needs it');
  assert.ok(net.calls.filter((call) => call.from === 'dev_phone' && call.to === 'dev_b').flatMap((call) => unitsIn(call, 'messages')).every((row) => row?.id === line.id), 'the phone sends B only its own entries');
  assert.equal(b.sync.engine.own()[source(a)], undefined, 'and its claim stands for none of A\'s changes');
  assert.equal(a.sync.engine.own()[source(phone)], phone.numbers.counter(), 'A holds everything the phone made');
});

test('a member\'s device claims only its person\'s changes: a CEO device never takes an incomplete vector from it', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const e = makePc(net, 'dev_e');
  link(a, b);
  link(b, e, LENA);
  for (const pc of [a, b]) pc.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const chat = b.h.chats.create({ agentIds: [], people: [LENA], createdBy: 'human', title: 'With Lena' });
  for (let i = 0; i < 3; i++) await settle();
  net.part(a, b); // A and B are apart
  b.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'from B while A is away' });
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(bodies(e, chat.id).includes('from B while A is away'), 'Lena has B\'s line');
  assert.ok(!bodies(a, chat.id).includes('from B while A is away'), 'A has not');
  const fromB = b.sync.engine.own()[source(b)];

  link(a, e, LENA); // A meets Lena's device before it meets B again
  const hers = e.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'her answer' });
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(a.h.chats.message(hers.id)?.authorId, LENA, 'her own line reaches A');
  assert.ok((a.sync.engine.own()[source(b)] ?? 0) < fromB, 'her claim did not stand for B\'s line, which A does not have');
  net.together(a, b);
  assert.ok(await a.sync.catchUp('dev_b'), 'A meets B again');
  assert.ok(await b.sync.catchUp('dev_a'));
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(bodies(a, chat.id).includes('from B while A is away'), 'so B still sends it');
});

test('a member who joins a chat that shares its history gets its earlier lines once; one that does not, from the join on', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const shared = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Shared' });
  const closed = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Closed' });
  a.h.db.run(`UPDATE conversations SET settings = '{"history":"full"}' WHERE id = ?`, [shared.id]);
  a.h.chats.send({ conversationId: shared.id, authorId: 'human', body: 'before she joined (shared)' });
  a.h.chats.send({ conversationId: closed.id, authorId: 'human', body: 'before she joined (closed)' });
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(e.h.chats.get(shared.id), undefined, 'nothing of chats she is not in');
  for (const pc of [a, e]) pc.h.clock.advance(60_000);
  a.h.chats.setMembers(shared.id, { add: [LENA] }, 'human');
  a.h.chats.setMembers(closed.id, { add: [LENA] }, 'human');
  for (let i = 0; i < 4; i++) await settle();
  assert.ok(bodies(e, shared.id).includes('before she joined (shared)'), 'the shared history came once she joined');
  assert.ok(!bodies(e, closed.id).includes('before she joined (closed)'), 'the closed chat: from her join on');
  a.h.chats.send({ conversationId: closed.id, authorId: 'human', body: 'after she joined' });
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(bodies(e, closed.id).includes('after she joined'));
  const sent = net.calls.filter((call) => call.to === 'dev_e').flatMap((call) => unitsIn(call, 'messages')).filter((row) => row?.body === 'before she joined (shared)');
  assert.equal(sent.length, 1, 'once');
});
