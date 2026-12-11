// The version-vector sync over simulated devices (identity-sync §3.5, P6; devices/sync/engine.ts, apply.ts, vector.ts,
// units.ts, tombstones.ts, receipts.ts): offline edits on two devices meet later and agree (the newer `at`, then the larger
// stamp); a third device bridges two that never linked, and its vector reaches the first as the receipt; a batch cut by a
// crash raises no vector and the next link-up resends from it (equal versions skipped); a unit that cannot be applied is
// answered as failed and comes again; a removed device takes nothing and holds no tombstone back; a removal leaves the
// index once every device passed it; a new entry of the numbers lists travels like any unit.
// Owns: these assertions. Never: a real channel (sync-net.ts passes JSON like it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { lineReceipts } from '../../../src/runtime/devices/sync/receipts.ts';
import { link, makePc, Net, settle, unitCalls, type Pc } from './sync-net.ts';

const source = (pc: Pc) => `${pc.device.user}.${pc.device.n}`;
const count = (pc: Pc, chat: string) => pc.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', [chat])?.n ?? 0;

test('offline edits on two devices meet later: each gets what the other made, one task agrees, both vectors hold everything', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  const task = a.h.tasks.create({ title: 'Draft', createdBy: 'human' });
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Plans' });
  await settle();
  assert.equal(b.h.tasks.get(task.id)?.title, 'Draft');

  net.up = false;
  const apart = a.h.clock.now();
  a.h.clock.set(apart + 60_000);
  b.h.clock.set(apart + 120_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'from A, offline' });
  b.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'from B, offline' });
  a.h.tasks.update(task.id, { title: 'A\'s title' }, 'human');
  b.h.tasks.update(task.id, { title: 'B\'s title' }, 'human'); // the later change
  await settle();
  net.up = true;
  assert.ok(await a.sync.catchUp('dev_b'));
  assert.ok(await b.sync.catchUp('dev_a'));
  await settle();
  for (const pc of [a, b]) {
    assert.deepEqual(pc.h.chats.messages(chat.id).map((line) => line.body).sort(), ['from A, offline', 'from B, offline'], `${pc.id} has both lines`);
    assert.equal(pc.h.tasks.get(task.id)?.title, 'B\'s title', `${pc.id}: the newer change wins`);
  }
  for (const pc of [a, b]) {
    const own = pc.sync.engine.own();
    assert.equal(own[source(a)], a.numbers.counter(), `${pc.id} holds everything A stamped`);
    assert.equal(own[source(b)], b.numbers.counter(), `${pc.id} holds everything B stamped`);
  }
});

test('a third device bridges two that never linked, and its vector comes back to the first as the receipt', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const c = makePc(net, 'dev_c');
  link(a, b);
  link(b, c); // A and C never link
  for (const pc of [a, b, c]) pc.h.org.add(agent('ag_cleo', 'Cleo', { deviceId: 'dev_c' }));
  const chat = a.h.chats.create({ agentIds: ['ag_cleo'], createdBy: 'human' });
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'for Cleo on C' });
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(c.h.chats.message(line.id), 'the line is on C through B');
  const version = a.sync.engine.units.get('messages', line.id)!;
  assert.ok(a.sync.engine.vectors.holds(c.device.n, version.v), 'A knows C holds it – C was never linked to A');
  // A knows C's number, not yet which mesh id is C (agents name their home by it until P4): the device names say it.
  assert.deepEqual(lineReceipts(a.h.services, chat.id, [line.id])[line.id]?.on, ['dev_b', 'dev_c'], 'the receipt: on B and on C');
  assert.deepEqual(lineReceipts(b.h.services, chat.id, [line.id])[line.id]?.members, ['ag_cleo', 'human'], 'B, linked to C, sees it reached Cleo where she runs');
  assert.deepEqual([a, b, c].map((pc) => pc.h.wakes.pending('ag_cleo')), [0, 0, 1], 'and she wakes once, on C');
});

test('3.1.185: an agent counts as reached only on the PC where it runs – no deviceId = the PC that answers, another PC once its vector holds the line', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) {
    pc.h.org.add(agent('ag_near', 'Near')); // no deviceId: it runs where this store is
    pc.h.org.add(agent('ag_far', 'Far', { deviceId: 'dev_b' })); // its lease is B's
  }
  const chat = a.h.chats.create({ agentIds: ['ag_near', 'ag_far'], createdBy: 'human' });
  const other = a.h.chats.create({ agentIds: [], createdBy: 'human' });
  await settle();
  net.up = false; // B cannot get the line yet
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'for both' });
  await settle();
  assert.deepEqual(lineReceipts(a.h.services, chat.id, [line.id])[line.id]?.members, ['ag_near', 'human'], 'A holds it for the agent that runs on A; Far\'s PC (B) does not hold it yet');
  net.up = true;
  assert.ok(await a.sync.catchUp('dev_b'));
  assert.ok(await b.sync.catchUp('dev_a'));
  await settle();
  assert.deepEqual(lineReceipts(a.h.services, chat.id, [line.id])[line.id]?.members, ['ag_far', 'ag_near', 'human'], 'B holds it now: Far has it where it runs');
  assert.deepEqual(lineReceipts(a.h.services, other.id, [line.id]), {}, 'a line id of another chat gets no receipt');
});

test('3.1.185: an agent leased to this very PC (its own device id, not NULL) counts as running here', () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  a.h.org.add(agent('ag_self', 'Self', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: ['ag_self'], createdBy: 'human' });
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'hi' });
  assert.deepEqual(lineReceipts(a.h.services, chat.id, [line.id])[line.id]?.members, ['ag_self', 'human']);
});

test('a batch cut by a crash raises no vector: the next link-up sends again from it, and nothing is there twice', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Big' });
  for (let i = 0; i < 450; i++) a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: `line ${i}` }); // two pages
  const receive = b.handlers.get('sync.units')!;
  let pages = 0;
  b.handlers.set('sync.units', async (params, from) => {
    const answer = await receive(params, from);
    if ((params as { units?: Array<{ k: string }> }).units?.some((unit) => unit.k === 'messages') && ++pages === 1) {
      net.up = false; // B crashes right after it wrote the first page of lines: its answer and the rest never come
    }
    return answer;
  });
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(count(b, chat.id) >= 1 && count(b, chat.id) < 450, `part of the lines arrived (${count(b, chat.id)})`);
  assert.equal(b.sync.engine.own()[source(a)], undefined, 'no claim came: B\'s vector holds nothing of A');

  const sync = b.restart(); // the process starts again on the same data
  net.up = true;
  assert.ok(await sync.catchUp('dev_a'));
  assert.ok(await a.sync.catchUp('dev_b'));
  await settle();
  assert.equal(count(b, chat.id), 450, 'every line once');
  assert.deepEqual(b.h.chats.messages(chat.id, { limit: 500 }).map((line) => line.body), a.h.chats.messages(chat.id, { limit: 500 }).map((line) => line.body), 'in the same order');
  assert.equal(b.sync.engine.own()[source(a)], a.numbers.counter(), 'and its vector holds all of A now');
});

test('a unit that cannot be applied is answered as failed, no claim passes it, and the next link-up brings it again', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Notes' });
  await settle();
  const kind = b.sync.engine.kinds.get('messages')!;
  const write = kind.write;
  kind.write = () => { throw new Error('disk full'); }; // B cannot write lines for a while
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'written while B is full' });
  await settle();
  const counter = Number(a.sync.engine.units.get('messages', line.id)!.v.split('.')[2]);
  assert.equal(b.h.chats.message(line.id), undefined);
  assert.ok((b.sync.engine.own()[source(a)] ?? 0) < counter, 'B\'s vector stays below the line');
  a.h.tasks.create({ title: 'a later change from A', createdBy: 'human' }); // its push claims more – still not past the line
  await settle();
  assert.ok((b.sync.engine.own()[source(a)] ?? 0) < counter, 'no later claim passes it either');
  assert.ok(!b.sync.engine.vectors.holds(b.device.n, a.sync.engine.units.get('messages', line.id)!.v), 'so no receipt says it is on B');
  kind.write = write; // the disk has room again
  assert.ok(await a.sync.catchUp('dev_b'), 'the next link-up');
  await settle();
  assert.equal(b.h.chats.message(line.id)?.body, 'written while B is full', 'it came again');
  assert.equal(b.sync.engine.own()[source(a)], a.numbers.counter(), 'and now B\'s vector holds all of A');
});
test('a removed device takes nothing and sends nothing that is taken; it holds no tombstone back', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const d = makePc(net, 'dev_d');
  link(a, b);
  link(a, d);
  const task = a.h.tasks.create({ title: 'Short-lived', createdBy: 'human' });
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(d.h.tasks.get(task.id));
  net.up = false;
  for (const pc of [a, b]) pc.numbers.put({ list: 'devices', entry: { ...d.device, removedAt: pc.h.clock.now() } }); // a CEO removed D
  net.up = true;
  a.h.db.run('DELETE FROM tasks WHERE id = ?', [task.id]);
  a.h.bus.emit('task.removed', { id: task.id });
  await assert.rejects(a.handlers.get('sync.units')!({ units: [] }, 'dev_d'), /takes no sync/, 'D is refused');
  d.h.tasks.update(task.id, { title: 'From the removed device' }, 'human');
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(a.h.tasks.get(task.id), undefined, 'nothing D sends is taken');
  assert.ok(await a.sync.catchUp('dev_b'));
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(b.h.tasks.get(task.id), undefined, 'the removal reached B');
  assert.equal(a.sync.engine.units.get('tasks', task.id), undefined, 'every device that counts passed it: the tombstone went');
  assert.equal(a.sync.engine.units.counts().tombstones, 0);
});

test('a tombstone stays while a device has not passed it, and goes once it has', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  const task = a.h.tasks.create({ title: 'Gone soon', createdBy: 'human' });
  await settle();
  net.up = false;
  a.h.db.run('DELETE FROM tasks WHERE id = ?', [task.id]);
  a.h.bus.emit('task.removed', { id: task.id });
  await settle();
  assert.equal(a.sync.engine.units.get('tasks', task.id)?.gone, true, 'B has not passed it: the removal stays');
  net.up = true;
  assert.ok(await a.sync.catchUp('dev_b'));
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(b.h.tasks.get(task.id), undefined);
  assert.equal(a.sync.engine.units.get('tasks', task.id), undefined, 'both passed it: gone from A\'s index');
  assert.equal(b.sync.engine.units.get('tasks', task.id), undefined, 'and from B\'s');
});

test('a new device entry made on one device reaches the others\' numbers lists like any unit', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  await settle();
  const phone = { n: 9, user: 1, kind: 'phone' as const, name: 'Pixel', key: 'key_pixel', commOnly: true, addedBy: a.device.n, addedAt: a.h.clock.now() };
  a.numbers.put({ list: 'devices', entry: phone }); // A accepted a phone (P5's pairing writes it so)
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(b.numbers.device(9), phone);
  assert.equal(b.sync.engine.units.get('devices', '9')?.v, a.sync.engine.units.get('devices', '9')?.v, 'one version on both');
  assert.ok(unitCalls(net, 'devices').includes('dev_a>dev_b'));
});
