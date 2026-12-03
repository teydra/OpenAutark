// A phone whose channel is up before its page is (the iOS Store E2E, run 47117894459, 03.12.2026): the app answers a call of
// the PC with 'unavailable' – "The page on this phone is not open." (apps/ios PageLink.swift serveCall) – while its page has
// no port yet. The units' link-up broke once on that, and nothing followed: no try again, no "linked device caught up", and
// the agent's answer made 23 s later never reached the phone. This test is that sequence on the rig's net, through the bus.
// Owns: these assertions. Never: a real channel (sync-net.ts; the phone is its handlers on the rig's net).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { PhoneUnits, unitHandlers, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { followPhones } from '../../../src/runtime/devices/sync/service.ts';
import { newLink, watchLinkUp } from '../../../src/runtime/devices/sync/link.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { makePc, Net, record, settle, type Pc } from './sync-net.ts';

function memoryBackend(): UnitBackend {
  const data = new Map<string, unknown>();
  return {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('a phone whose page comes after its channel gets its units – and the next line live – once the page is there', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Vom iPhone' });

  // The phone's channel is up, its page not yet: the app answers every call of the PC 'unavailable'.
  let page = false;
  const units = new PhoneUnits(memoryBackend(), () => a.h.clock.now());
  const handlers = new Map(Object.entries(unitHandlers(units)).map(([method, handler]) => [method, (params: unknown) => {
    if (!page) throw new WorkforceError('unavailable', 'The page on this phone is not open.');
    return handler(params);
  }]));
  a.repo.upsert(record('dev_phone', { kind: 'phone' }));
  a.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'iPhone', key: 'key_dev_phone', commOnly: false, addedAt: a.h.clock.now() } });
  net.pcs.set('dev_phone', { id: 'dev_phone', handlers } as unknown as Pc);
  const off = followPhones(a.h.services, { engine: a.sync.engine, refresh: () => {} });
  a.h.bus.emit('device.upserted', a.repo.get('dev_phone') as unknown as Device); // the channel came (connect.ts)
  await settle();
  assert.ok(!a.sync.engine.steady('dev_phone'), 'the first link-up broke on the missing page');

  page = true; // the page got its port – nothing on the PC hears of it
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hallo' });
  await wait(1_300); // past the engine's first try again (PACE.link.first, 1 s)
  await settle();
  assert.ok(a.sync.engine.steady('dev_phone'), 'the link-up ran again once the page was there');
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Echo: Hallo' }); // the agent's answer in the E2E
  await settle();
  assert.deepEqual((await units.read('messages')).map((unit) => unit.s?.body).sort(), ['Echo: Hallo', 'Hallo'], 'both lines reach the phone');
  off();
});

test('a link-up still on its way says once at which step it waits – the step and the device number, no id', async () => {
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log = { info: (message: string, data?: Record<string, unknown>) => { lines.push({ message, data }); } };
  const peer = { id: 'dev_phone', device: { n: 2 } } as unknown as Parameters<typeof newLink>[0];
  const hangs = newLink(peer);
  hangs.step = 'have';
  watchLinkUp(hangs, log, 20);
  const done = newLink(peer);
  watchLinkUp(done, log, 20);
  done.steady = true;
  const stopped = newLink(peer);
  watchLinkUp(stopped, log, 20)();
  await wait(60);
  assert.deepEqual(lines, [{ message: 'sync link-up waits', data: { device: 2, step: 'have', ms: 20 } }]);
  assert.ok(!JSON.stringify(lines).includes('dev_phone'), 'no device id in the line');
});

test('a link-up that broke on the missing page starts again when the channel comes back – even without an offline row between', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const said: string[] = [];
  const info = a.h.services.log.info.bind(a.h.services.log);
  a.h.services.log.info = (message: string, data?: Record<string, unknown>) => { said.push(message); info(message, data); };
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Vom iPhone' });

  let page = false;
  const units = new PhoneUnits(memoryBackend(), () => a.h.clock.now());
  const handlers = new Map(Object.entries(unitHandlers(units)).map(([method, handler]) => [method, (params: unknown) => {
    if (!page) throw new WorkforceError('unavailable', 'The page on this phone is not open.');
    return handler(params);
  }]));
  a.repo.upsert(record('dev_phone', { kind: 'phone' }));
  a.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'iPhone', key: 'key_dev_phone', commOnly: false, addedAt: a.h.clock.now() } });
  const phone = { id: 'dev_phone', handlers } as unknown as Pc;
  net.pcs.set('dev_phone', phone);
  const off = followPhones(a.h.services, { engine: a.sync.engine, refresh: () => {} });
  const upserted = () => a.h.bus.emit('device.upserted', a.repo.get('dev_phone') as unknown as Device); // the row as connect.ts sends it
  upserted();
  await settle();
  assert.ok(said.includes('sync link broke'), 'the first link-up broke on the missing page');

  // The channel is gone for the moment the try again looks (a new channel comes before the old one's close: no 'offline' row).
  net.pcs.delete('dev_phone');
  await wait(1_300);
  assert.ok(said.includes('sync try again waits for the device\'s link'), 'the log tells this wait from a link-up that hangs');

  net.pcs.set('dev_phone', phone);
  page = true;
  upserted(); // the new channel: 'online' again, no 'offline' before it
  await settle();
  assert.ok(a.sync.engine.steady('dev_phone'), 'the link-up ran again when the channel came back');
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Echo: Hallo' });
  await settle();
  assert.ok((await units.read('messages')).some((unit) => unit.s?.body === 'Echo: Hallo'), 'the next line reaches the phone live');
  off();
});
