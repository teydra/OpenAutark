// 1.6.1 (22.12.2026): a device that was removed is removed on every PC of the company. Two PCs with their real change
// lists over a real link – the CEO's and a member's – and a phone that pairs with the CEO's PC. The member's STATUS.md
// went on listing six phones as waiting, each with what it still had to get. Here: removed after the update, removed before
// it and never told, a phone paired again under its key, and what a member's PC may say about a device that left.
// Owns: these assertions. Never: a real phone, or a data folder.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices, SettingsService } from '../../../src/runtime/contracts.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { endEverywhere, endRemoved } from '../../../src/runtime/devices/removals.ts';
import { startSync, type Sync } from '../../../src/runtime/devices/sync/service.ts';
import { syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { deviceFacts } from '../../../src/runtime/root/status-devices.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { PHONE_IN_USE_MS } from '../../../src/shared/model/device-stale.ts';
import { harness } from '../chat/harness.ts';
import { fakeHost, silentLog } from '../devices/fakes.ts';
import { ask, phoneKeys, type PhoneKeys } from './phone.ts';
import { World, settle, type Dev } from './rig.ts';

interface Pc { dev: Dev; s: RuntimeServices; pwa: PwaService; sync: Sync; clock: { advance(ms: number): void } }
const open: Pc[] = [];
after(() => { for (const pc of open) pc.sync.stop(); });

/** A PC as devices/connect.ts puts it together, with its sync running. */
async function makePc(world: World, name: string, address: string, setUp: boolean): Promise<Pc> {
  const h = harness();
  const s = h.services;
  Object.assign(s.host, fakeHost());
  const settings = { pwa: { bind: 'localhost' as const } };
  const push = new PushService({ db: h.db, clock: h.clock, log: silentLog, vapid: async () => { throw new Error('not in these tests'); } });
  const pwa = new PwaService({
    db: h.db, clock: h.clock, bus: h.bus, log: silentLog, push, port: () => 47811, qr: async () => 'data:image/png;base64,',
    settings: { get: () => settings, update: () => settings } as unknown as SettingsService, interfaces: () => ({}), serveStatus: async () => undefined as unknown as string,
  });
  const repo = new DevicesRepo(h.db);
  let end: (record: { id: string; kind: string }) => void = () => {};
  const dev = await world.add(name, address, {
    setUp,
    on: {
      s, removePhone: (id, at) => { void pwa.revoke(id, undefined, at); },
      remote: (made) => {
        end = (record) => { if (record.kind === 'pc') made.mesh.revoke(record.id); else void pwa.revoke(record.id); };
        return {
          addPhone: (phone) => pwa.pairPhone(phone), twins: (phone) => pwa.twinsOf(phone),
          endPhones: (ids) => endEverywhere(ids, { company: made.company, repo, numbers: () => made.numbers, end, log: silentLog }),
        };
      },
    },
  });
  h.bus.on('numbers.changed', () => queueMicrotask(() => endRemoved(repo, end)));
  const pc: Pc = { dev, s, pwa, sync: startSync({ s, mesh: dev.mesh }), clock: h.clock };
  open.push(pc);
  return pc;
}

/** Until neither PC has anything left to ask the other for. */
async function level(a: Pc, b: Pc): Promise<void> {
  await settle(30);
  for (let i = 0; i < 100 && (a.sync.core!.busy || b.sync.core!.busy); i++) await settle(2);
  await settle(10);
}

/** The CEO's PC and a member's, linked and level with each other. */
async function company(): Promise<{ a: Pc; b: Pc }> {
  const world = new World({ realNumbers: true });
  const a = await makePc(world, 'Alpha', 'http://10.0.0.1:47812', true);
  const b = await makePc(world, 'Beta', 'http://10.0.0.2:47812', false);
  await world.ask(b.dev, a.dev.company.ids().companyId!, 'Bea');
  await a.dev.remote.decide(a.dev.remote.state().incoming[0]!.id, true);
  await level(a, b);
  assert.equal(b.dev.remote.state().outgoing?.status, 'accepted');
  assert.deepEqual([a, b].map((pc) => pc.dev.numbers.user(pc.dev.numbers.self()!.user)?.role), ['ceo', 'member']);
  return { a, b };
}

/** The phone pairs with the My ID of `on`; `replace`: Accept with "Replace the old …" ticked. Its number in the lists. */
async function pair(on: Pc, options: { replace?: boolean; keys?: PhoneKeys } = {}): Promise<number> {
  const before = new Set(on.dev.shown.map((view) => view.id));
  const phone = await ask(on.dev, undefined, true, options.keys);
  await on.dev.remote.decide(on.dev.shown.find((view) => !before.has(view.id))!.id, true, options.replace ? { replace: true } : {});
  assert.equal((await phone.wait()).status, 'accepted');
  return on.dev.numbers.deviceByKey(phone.pub)!.n;
}

const phonesOf = (on: Pc) => on.dev.numbers.devices().filter((device) => device.kind === 'phone').map((device) => device.n);
const row = (on: Pc, n: number) => new DevicesRepo(on.s.db).list({ includeRevoked: true }).find((record) => record.n === n);

/** What STATUS.md on this PC says of its devices and the sync (root/status.ts puts the same facts together). */
function status(on: Pc) {
  const devices = deviceFacts(on.s, on.s.clock.now());
  const sync = syncHealth(on.s);
  const lines = statusLines({ problems: [], devices, sync }).map((line) => `${line.part}: ${line.reason}`);
  return { state: (n: number) => devices.find((fact) => fact.n === n)?.state, counted: sync.map((fact) => fact.n), sync: lines.filter((line) => line.startsWith('Sync')).join('\n'), lines };
}

/** The phone `n` is gone on this PC and `live` is its only phone; STATUS.md counts no changes for the one that went. */
function gone(on: Pc, n: number, live: number, where: string): void {
  assert.deepEqual(phonesOf(on), [live], `${where}: one live phone`);
  assert.equal(row(on, n)?.status, 'revoked', `${where}: the row ended`);
  const page = status(on);
  assert.equal(page.state(n), 'removed', `${where}: STATUS.md says removed`);
  assert.ok(!page.counted.includes(n), `${where}: no sync changes are counted for it`);
  assert.ok(page.sync && !page.sync.includes(`${n} Pixel`), `${where}: the sync line does not name it: ${page.sync}`);
  assert.ok(!page.lines.some((line) => line.includes(`${n} Pixel`) && line.includes('waiting')), `${where}: it waits nowhere`);
}

test('a phone replaced on the CEO\'s PC is removed on the member\'s PC too, and its STATUS counts no sync changes for it', async () => {
  const { a, b } = await company();
  const old = await pair(a);
  await level(a, b);
  assert.deepEqual(phonesOf(b), [old], 'the member\'s PC knows the phone');
  assert.equal(status(b).state(old), 'waiting');
  assert.ok(status(b).sync.includes(`${old} Pixel`), 'and counts for it as long as it is there');

  for (const pc of [a, b]) pc.clock.advance(PHONE_IN_USE_MS + 1000);
  const fresh = await pair(a, { replace: true });
  await level(a, b);
  assert.ok(fresh > old, 'a new row has a new number');
  gone(a, old, fresh, 'the CEO\'s PC');
  gone(b, old, fresh, 'the member\'s PC');
  assert.equal(row(b, old)?.revokedAt, row(a, old)?.revokedAt, 'removed at one time everywhere');
  assert.equal(a.dev.company.state.removals().length, 1, 'signed by the CEO\'s device: its key stays out for good');
});

test('a phone removed before the update and never told is removed on the member\'s PC after it, once and by itself', async () => {
  const { a, b } = await company();
  const old = await pair(a);
  const fresh = await pair(a);
  await level(a, b);
  assert.deepEqual(phonesOf(b), [old, fresh]);

  // as it was before: the row ended on the CEO's PC and nobody was told
  a.sync.stop();
  a.s.db.run('UPDATE devices SET revoked_at = ?, status = ? WHERE n = ?', [a.s.clock.now(), 'revoked', old]);
  assert.deepEqual(phonesOf(a), [fresh]);
  assert.deepEqual(phonesOf(b), [old, fresh], 'the member\'s PC still lists it');
  assert.ok(status(b).sync.includes(`${old} Pixel`), 'and counts for it');

  const stamp = () => a.s.db.get<{ l: number }>('SELECT l FROM feed WHERE kind = ? AND id = ?', ['devices', String(old)])!.l;
  const before = stamp();
  a.sync = startSync({ s: a.s, mesh: a.dev.mesh }); // the update starts
  a.dev.mesh.emit(b.dev.identity.deviceId);
  await level(a, b);
  gone(a, old, fresh, 'the CEO\'s PC');
  gone(b, old, fresh, 'the member\'s PC');
  const told = stamp();
  assert.ok(told > before, 'told now');

  a.sync.stop();
  a.sync = startSync({ s: a.s, mesh: a.dev.mesh });
  a.dev.mesh.emit(b.dev.identity.deviceId);
  await level(a, b);
  assert.equal(stamp(), told, 'the next start says nothing again');
});

test('a phone paired again under its key keeps one live row on both PCs', async () => {
  const { a, b } = await company();
  const keys = phoneKeys();
  await pair(a, { keys });
  await level(a, b);
  for (const pc of [a, b]) pc.clock.advance(1000);
  const fresh = await pair(a, { keys });
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [fresh], pc.dev.name);
  assert.equal(a.dev.company.state.removals().length, 0, 'a key that is in use is never signed away');
});

test('a member\'s PC may say that a phone of the same member left, and nothing more', async () => {
  const { a, b } = await company();
  const own = await pair(b);
  await level(a, b); // so that the next phone gets a number of its own
  const boss = await pair(a);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [own, boss], ` knows both phones`);

  void b.pwa.revoke(row(b, own)!.id);
  await level(a, b);
  assert.equal(row(a, own)?.status, 'revoked', 'its own phone: the CEO\'s PC takes the word');
  assert.deepEqual(phonesOf(a), [boss]);

  void b.pwa.revoke(row(b, boss)!.id);
  await level(a, b);
  assert.deepEqual(phonesOf(a), [boss], 'another person\'s phone stays');

  // a removal that also says something else about the row is not taken
  const next = await pair(b);
  await level(a, b);
  const peer = a.sync.core!.peer(b.dev.identity.deviceId)!;
  const forged: DeviceEntry = { ...b.dev.numbers.device(next)!, name: 'Another name', removedAt: b.s.clock.now() };
  await a.sync.core!.apply([{ k: 'devices', id: String(next), l: 1_000_000, at: b.s.clock.now(), by: peer.id, s: { ...forged } }], peer, false);
  assert.ok(phonesOf(a).includes(next), 'the phone stays');
  assert.equal(a.dev.numbers.device(next)?.name, 'Pixel');
});
