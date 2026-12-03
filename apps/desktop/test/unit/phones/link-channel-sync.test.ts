// Follow-up of link-channel-bound.test.ts (Juri #192/#193, 03.12.2026, local experiment – no CI): that test holds a synthetic
// 'sync.units' call; this one runs the real thing. The PC's SyncEngine (devices/sync/engine.ts) links up with a phone whose
// real PhoneLinks connection (rendezvous bridge, secure channels, frames) has two channels: the link-up's call of the numbers
// lists ('sync.lists') – or of the vectors ('sync.have') – went out on the older channel A, a second channel B of the same
// phone came up, and A closed before the page answered. Expected: only that call ends (LINK_DROPPED, at once, not at its 120 s
// deadline), the engine's link-up breaks and links up again after its first pause (PACE.link, 1 s) – the phone is still
// online through B – and that link-up runs through B to the end (steady, the claim raised the phone's vector); A is not
// asked again and B is asked once per step.
// Owns: these assertions. Never: a product change – when no retry happens, this test says so and stops there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneUnits, unitHandlers, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { makePc, Net, record } from '../devices/sync-net.ts';
import { link, pairedPhone, pc, until, PHONE_ID } from './rig.ts';

function memoryBackend(): UnitBackend {
  const data = new Map<string, unknown>();
  return {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
}

/** The sync PC (the engine under test) whose calls to PHONE_ID go through the real phone links of `desk`; the phone's store answers on its channels. */
function syncPc(desk: Awaited<ReturnType<typeof pc>>) {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  a.repo.upsert(record(PHONE_ID, { kind: 'phone', publicKey: 'key_phone', pairedAt: 1 }));
  a.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'Pixel', key: 'key_phone', commOnly: false, addedAt: a.h.clock.now() } });
  const devices = a.h.services.devices as unknown as { online(id: string): boolean; call(id: string, method: string, params: unknown): Promise<unknown> };
  const mesh = { online: devices.online, call: devices.call };
  devices.online = (id) => (id === PHONE_ID ? desk.links.online(id) : mesh.online(id));
  devices.call = (id, method, params) => (id === PHONE_ID ? desk.links.call(id, method, params) : mesh.call(id, method, params));
  const store = new PhoneUnits(memoryBackend(), () => a.h.clock.now());
  return { a, store, handlers: unitHandlers(store) };
}

for (const held of ['sync.lists', 'sync.have'] as const) {
  test(`the link-up waits on ${held} of the older channel, which closes while a newer one is up: the engine links up again through the newer one and gets steady`, async (t) => {
    const desk = await pc();
    const { a, store, handlers } = syncPc(desk);
    t.after(() => { a.detach(); desk.stop(); });
    const handset = await pairedPhone(desk);

    const heard: Array<{ channel: string; method: string }> = [];
    const serve = (channel: string, hold: boolean) => Object.fromEntries(Object.entries(handlers).map(([method, handler]) => [method, (params: unknown) => {
      heard.push({ channel, method });
      return hold && method === held ? new Promise<never>(() => undefined) : handler(params); // the older channel never answers that call
    }]));
    const older = await link(desk, handset, serve('A', true));
    const engine = a.sync.engine;

    engine.online(PHONE_ID);
    await until(() => heard.some((entry) => entry.channel === 'A' && entry.method === held), `the ${held} call reached the older channel`);
    assert.equal(engine.steady(PHONE_ID), false, 'the link-up waits');
    const stuck = engine.links.get(PHONE_ID);
    assert.ok(stuck?.alive, 'its link-up is on its way');

    const newer = await link(desk, handset, serve('B', false));
    assert.equal(await newer.call('test.who').then(() => 'control reply'), 'control reply', 'the control reply on the newer channel arrives');
    assert.equal(desk.links.devices().length, 1, 'one link of the phone');
    const closedAt = Date.now();
    older.channel.close(); // before the page's answer for the call was sent

    await until(() => stuck.alive === false, 'the older channel\'s call ended and broke the link-up (not at its 120 s deadline)', 1_500);
    assert.ok(Date.now() - closedAt < 1_500, 'it broke at once');
    assert.equal(desk.links.online(PHONE_ID), true, 'the phone stays online through the newer channel');

    await until(() => engine.steady(PHONE_ID), 'the link-up again, through the newer channel, to its end', 4_000);
    assert.notEqual(engine.links.get(PHONE_ID), stuck, 'it is a new link-up, not the old one revived');
    const onB = heard.filter((entry) => entry.channel === 'B').map((entry) => entry.method);
    assert.equal(onB[0], 'sync.lists', 'it starts over from the lists');
    assert.ok(onB.includes('sync.have'), 'reaches sync.have on the survivor');
    assert.ok(onB.indexOf('sync.have') < onB.indexOf('sync.units'), 'then the units and the claim (the steady link-up; gossip may follow)');
    assert.equal(onB.filter((method) => method === 'sync.lists' || method === 'sync.have').length, 2, 'each of the two first steps once on the survivor');
    assert.deepEqual(heard.filter((entry) => entry.channel === 'A').map((entry) => entry.method), held === 'sync.lists' ? ['sync.lists'] : ['sync.lists', 'sync.have'], 'the closed channel is not asked again');
    assert.deepEqual(await store.vector(), engine.own(), 'the claim raised the phone\'s vector: the retry was a whole link-up');
  });
}
