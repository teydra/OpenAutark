// A phone in the version-vector sync end to end (identity-sync P6 engine × P8's phone side): the PC's engine links up with
// the phone's own store (ui/pwa/units.ts, the calls its link serves) – the lists first (the phone gives none), its vector,
// the units of its window (shared/window.ts: a recent line, not one from weeks ago; no secrets or settings), the claim
// last – and the phone's next link-up starts from the vector that claim raised, so what it holds does not travel again.
// Owns: these assertions. Never: a real channel (sync-net.ts; the phone is its handlers on the rig's net).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneUnits, unitHandlers, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { WINDOW_MS } from '../../../src/shared/window.ts';
import { makePc, Net, record, settle, unitsIn, type Pc } from './sync-net.ts';

function memoryBackend(): UnitBackend {
  const data = new Map<string, unknown>();
  return {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
}

/** The owner's phone on `net`, known to `pc` as device 2 of user 1: its store and the calls its link answers. */
function phoneOf(net: Net, pc: Pc) {
  const units = new PhoneUnits(memoryBackend(), () => pc.h.clock.now());
  const handlers = new Map(Object.entries(unitHandlers(units)).map(([method, handler]) => [method, (params: unknown) => handler(params)]));
  net.pcs.set('dev_phone', { id: 'dev_phone', handlers } as unknown as Pc);
  pc.repo.upsert(record('dev_phone', { kind: 'phone' }));
  pc.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'Pixel', key: 'key_dev_phone', commOnly: false, addedAt: pc.h.clock.now() } });
  return units;
}

test('the PC\'s engine links up with the phone\'s store: its window arrives, the claim raises its vector, the next link-up sends nothing again', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Plans' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'weeks ago' });
  a.h.clock.advance(WINDOW_MS + 60_000);
  const today = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'today' });
  const units = phoneOf(net, a);

  a.sync.engine.online('dev_phone');
  await settle();
  assert.ok(a.sync.engine.steady('dev_phone'), 'the link-up went to its end');
  assert.deepEqual((await units.read('messages')).map((unit) => unit.s?.body), ['today'], 'only the window: the older line comes by RPC');
  assert.ok((await units.read('conversations')).some((unit) => unit.id === chat.id), 'with its chat');
  assert.equal((await units.read('secrets')).length + (await units.read('settings')).length, 0, 'never the company\'s secrets or settings');
  const own = a.sync.engine.own();
  assert.deepEqual(await units.vector(), own, 'the claim raised the phone\'s vector to everything the PC holds');

  const before = net.calls.length;
  a.sync.engine.offline('dev_phone');
  a.sync.engine.online('dev_phone');
  await settle();
  const again = net.calls.slice(before).filter((call) => call.to === 'dev_phone' && call.method === 'sync.units').flatMap((call) => unitsIn(call, 'messages'));
  assert.deepEqual(again, [], 'its next link-up starts from its vector: no line travels twice');
  assert.equal(a.h.chats.message(today.id)?.body, 'today');
});
