// Calls taken out of the person's list across their devices (1.1.33; src/runtime/devices/sync/kinds/calls-cleared.ts): gone on
// their second PC after a sync, also when each PC took out something else while they were apart; a PC whose app is updated
// later still gets it; it outlives a restart; and another person's PC neither gets the record nor loses an entry by it.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { clearCalls, clearedCalls, listedCallIds } from '../../../src/runtime/calls/cleared.ts';
import { POSITION_NS, type Position } from '../../../src/runtime/devices/sync/position.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle, unitsIn, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const list = (pc: Pc) => listedCallIds(pc.h.services, 100);

let n = 0;
/** A call that is over, as calls/call-log.ts writes its row, a minute later than all before it on any PC of the net. */
function called(net: Net, pc: Pc, conversationId: string): string {
  const at = Math.max(...[...net.pcs.values()].map((one) => one.h.clock.now())) + 60_000;
  for (const one of net.pcs.values()) one.h.clock.advance(at - one.h.clock.now());
  const call = { id: `call_${++n}`, participant: 'device:pc', name: 'PC', startedAt: at, endedAt: at + 21_000, lines: [] };
  const text = 'Call from PC';
  return pc.h.chats.send({ conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text }, call } }).id;
}

/** Two PCs of the owner, and a chat with Mara and one with Ben on both. */
async function two() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) for (const [id, name] of [['ag_mara', 'Mara'], ['ag_ben', 'Ben']]) pc.h.org.add(agent(id, name, { deviceId: 'dev_a' }));
  const mara = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' }).id;
  const ben = a.h.chats.create({ agentIds: ['ag_ben'], createdBy: 'human' }).id;
  await settle();
  return { net, a, b, mara, ben };
}

test('taken out on one PC, gone on the other; a new call comes back alone on both, and nothing echoes', async () => {
  const { net, a, b, mara, ben } = await two();
  called(net, a, mara);
  const other = called(net, b, ben);
  await settle();
  assert.equal(list(b).length, 2);
  let told = 0;
  b.h.bus.on('calls.cleared', () => { told++; });
  clearCalls(a.h.services, mara);
  await settle();
  assert.deepEqual([list(a), list(b)], [[other], [other]]);
  assert.equal(told, 1, 'an open page on the other PC hears it');
  const again = called(net, b, mara);
  await settle();
  assert.deepEqual([list(a), list(b)], [[again, other], [again, other]]);
  const calls = net.calls.length;
  await settle();
  assert.equal(net.calls.length, calls, 'nothing echoes');
  for (const pc of [a, b]) pc.restart();
  await a.sync.catchUp('dev_b');
  await b.sync.catchUp('dev_a');
  assert.deepEqual([list(a), list(b)], [[again, other], [again, other]], 'and it stays gone after a restart');
});

test('each PC takes out something else while they are apart: both are gone on both', async () => {
  const { net, a, b, mara, ben } = await two();
  called(net, a, mara);
  called(net, a, ben);
  await settle();
  net.part(a, b);
  clearCalls(a.h.services, ben);
  b.h.clock.advance(5_000);
  clearCalls(b.h.services, mara);
  const later = called(net, b, ben); // a new call on B: what A took out was older
  await settle();
  assert.deepEqual([list(a).length, list(b).length], [1, 2], 'apart, each knows its own');
  net.together(a, b);
  await a.sync.catchUp('dev_b');
  await b.sync.catchUp('dev_a');
  await settle();
  assert.deepEqual([list(a), list(b)], [[later], [later]]);
  assert.deepEqual(clearedCalls(a.h.db), clearedCalls(b.h.db), 'one record on both');
});

test('the later moment of a chat wins, whichever PC wrote last', async () => {
  const { net, a, b, mara } = await two();
  called(net, a, mara);
  await settle();
  net.part(a, b);
  clearCalls(a.h.services, mara); // A knows the first call only
  called(net, b, mara);
  clearCalls(b.h.services, mara);
  const chat = called(net, a, mara); // and one on A that nobody took out
  const wanted = clearedCalls(b.h.db);
  assert.ok(wanted[mara] > clearedCalls(a.h.db)[mara]);
  net.together(a, b);
  await b.sync.catchUp('dev_a');
  await a.sync.catchUp('dev_b');
  await settle();
  assert.deepEqual([clearedCalls(a.h.db), clearedCalls(b.h.db)], [wanted, wanted]);
  assert.deepEqual([list(a), list(b)], [[chat], [chat]]);
});

test('an app updated later asks once for what the older one passed over', async () => {
  const { net, a, b, mara } = await two();
  called(net, a, mara);
  clearCalls(a.h.services, mara);
  await settle();
  // B's older app went past the unit without taking it, and saved its place without this app's mark
  const kv = new KvRepo(b.h.db);
  const { cleared, ...older } = kv.get<Position>(POSITION_NS, 'dev_a')!;
  assert.equal(cleared, true);
  kv.delete('calls-cleared', 'list');
  b.h.db.run(`DELETE FROM feed WHERE kind = 'calls_cleared'`);
  assert.equal(list(b).length, 1);
  await b.sync.catchUp('dev_a');
  assert.equal(list(b).length, 1, 'its place is past the unit: nothing brings it by itself');
  kv.set(POSITION_NS, 'dev_a', older, 0);
  await b.sync.catchUp('dev_a');
  await settle();
  assert.deepEqual(list(b), []);
  assert.equal(kv.get<Position>(POSITION_NS, 'dev_a')!.cleared, true, 'asked once');
});

test('another person of the company keeps their list, and the record never leaves the person\'s own PCs', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const chat = a.h.chats.create({ agentIds: [], people: [LENA], createdBy: 'human', title: 'With Lena' }).id;
  const call = called(net, a, chat);
  await settle();
  assert.deepEqual([list(a), list(e)], [[call], [call]]);
  clearCalls(a.h.services);
  await settle();
  await e.sync.catchUp('dev_a');
  assert.deepEqual([list(a), list(e)], [[], [call]]);
  assert.equal(net.calls.flatMap((one) => unitsIn(one, 'calls_cleared')).length, 0);
  const next = called(net, a, chat);
  await a.sync.receive([{ k: 'calls_cleared', id: 'list', l: 9000, at: 9e12, by: e.id, s: { chats: { [chat]: 9e12 } } }], 'dev_e');
  assert.deepEqual(list(a), [next], 'and nobody else takes a call out of mine');
});

test('a unit this PC cannot read changes nothing', async () => {
  const { net, a, b, mara } = await two();
  const call = called(net, a, mara);
  await settle();
  let l = 9000;
  for (const chats of [undefined, [], 'all', { [mara]: 'now' }, { '': 1 }, { ['x'.repeat(129)]: 1 }]) {
    await b.sync.receive([{ k: 'calls_cleared', id: 'list', l: ++l, at: 9e12, by: a.id, s: { chats } }], 'dev_a');
  }
  await settle();
  assert.deepEqual([list(b), clearedCalls(b.h.db)], [[call], {}]);
});
