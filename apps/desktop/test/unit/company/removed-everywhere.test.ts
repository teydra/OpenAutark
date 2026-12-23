// 1.6.1 (22.12.2026): a device that was removed is removed on every PC of the company. Two PCs with their real change
// lists over a real link – the CEO's and a member's – and a phone that pairs with the CEO's PC. The member's STATUS.md
// went on listing six phones as waiting, each with what it still had to get. Here: removed after the update, removed before
// it and never told, a phone paired again under its key, and what a member's PC may say about a device that left.
// Owns: these assertions. Never: a real phone, or a data folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import type { SettingsService } from '../../../src/runtime/contracts.ts';
import { startSync } from '../../../src/runtime/devices/sync/service.ts';
import { sharePcSecurity } from '../../../src/runtime/security/pc-security.ts';
import { PHONE_IN_USE_MS } from '../../../src/shared/model/device-stale.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { phoneKeys } from './phone.ts';
import { company as companyOf, level, pair, phonesOf, row } from './pcs.ts';
import { World } from './rig.ts';
import { gone, status } from './status-page.ts';

const company = () => companyOf(new World({ realNumbers: true }));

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

test('a device that goes is said a few times, not without end, where each changed row is shown again', async () => {
  const { a, b } = await company();
  const phone = await pair(a);
  await level(a, b);
  const settings = { get: () => ({ security: securityDefaults('trust') }), update: () => { throw new Error('nothing changes here'); } } as unknown as SettingsService;
  const off = sharePcSecurity({ db: a.s.db, numbers: a.dev.numbers, bus: a.s.bus, settings, told: (ref) => a.dev.mesh.emit(ref) }); // as compose/services.ts
  let said = 0;
  const offCount = a.s.bus.on('numbers.changed', ({ list, n }) => { if (list === 'devices' && n === phone) said++; });
  a.dev.company.remove(a.dev.numbers.device(phone)!.key!);
  await level(a, b);
  assert.ok(said > 0 && said < 10, `said ${said} times`);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [], `${pc.dev.name}: gone`);

  said = 0; // the other direction: a linked PC that is taken out
  const pc = a.dev.numbers.deviceByRef(b.dev.identity.deviceId)!;
  const offPc = a.s.bus.on('numbers.changed', ({ list, n }) => { if (list === 'devices' && n === pc.n) said++; });
  a.dev.company.remove(pc.key!);
  await level(a);
  assert.ok(said > 0 && said < 10, `said ${said} times`);
  for (const stop of [off, offCount, offPc]) stop();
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

test('a member\'s phone paired again under its key at the member\'s PC keeps one live row on the CEO\'s PC too, and can leave', async () => {
  const { a, b } = await company();
  const keys = phoneKeys();
  const old = await pair(b, { keys });
  await level(a, b);
  assert.deepEqual(phonesOf(a), [old]);
  for (const pc of [a, b]) pc.clock.advance(1000);
  const fresh = await pair(b, { keys });
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [fresh], pc.dev.name);

  void b.pwa.revoke(row(b, fresh)!.id);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [], `${pc.dev.name}: gone after it was removed at the member's PC`);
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
