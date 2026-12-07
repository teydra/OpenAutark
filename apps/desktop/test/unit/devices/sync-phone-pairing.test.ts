// A phone right after its pairing (identity-sync P8 × the iOS Store E2E, run 47101474379, 03.12.2026): pairing writes the
// phone's row as 'online' before its channel exists (pwa/service.ts), and the row stays 'online' when the channel comes
// (connect.ts emits it again). The units' link-up follows the channel (sync/service.ts followPhones, the device.upserted
// handler startSync uses): one started at the pairing broke with 'link gone', its retry a second later found no channel
// yet, and the row's second 'online' changed nothing – the agent's answer never reached the phone's page. This test is
// that sequence, on the rig's net, through the bus.
// Owns: these assertions. Never: a real channel (sync-net.ts; the phone is its handlers on the rig's net).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneUnits, unitHandlers, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { followPhones } from '../../../src/runtime/devices/sync/service.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { makePc, Net, record, settle, type Pc } from './sync-net.ts';

function memoryBackend(): UnitBackend {
  const data = new Map<string, unknown>();
  return {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
}

test('a phone paired before its channel exists gets its units – and the next line live – once the channel comes', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Vom iPhone' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hallo' });

  // The pairing: the row is 'online' at once (pwa/service.ts), the phone is not on the net yet (no channel).
  const units = new PhoneUnits(memoryBackend(), () => a.h.clock.now());
  const handlers = new Map(Object.entries(unitHandlers(units)).map(([method, handler]) => [method, (params: unknown) => handler(params)]));
  a.repo.upsert(record('dev_phone', { kind: 'phone' }));
  a.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'iPhone', key: 'key_dev_phone', commOnly: false, addedAt: a.h.clock.now() } });
  const off = followPhones(a.h.services, { engine: a.sync.engine, refresh: () => {} });
  const upserted = () => a.h.bus.emit('device.upserted', a.repo.get('dev_phone') as unknown as Device); // the row as mesh.emit sends it
  upserted();
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 1_300)); // past the engine's first link retry (PACE.link.first, 1 s)

  // The channel comes: the phone is on the net, and connect.ts sends its row again – still 'online'.
  net.pcs.set('dev_phone', { id: 'dev_phone', handlers } as unknown as Pc);
  upserted();
  await settle();
  assert.ok(a.sync.engine.steady('dev_phone'), 'the link-up ran when the channel came');
  assert.deepEqual((await units.read('messages')).map((unit) => unit.s?.body), ['Hallo'], 'the chat line is on the phone');

  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Echo: Hallo' }); // the next line (the agent's answer in the E2E) goes live
  await settle();
  assert.ok((await units.read('messages')).some((unit) => unit.s?.body === 'Echo: Hallo'), 'the next line reaches the phone live');
  off();
});
