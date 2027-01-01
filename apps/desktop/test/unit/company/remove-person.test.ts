// 2.1.83 (21.12.2026): a person whose PC joined by Company ID and whose access ended stayed for ever – people.remove
// refused anyone who had joined, and their PC stayed in the company's devices list (device 9 of a revoked person), which
// people.removeDevice did not know (it knew person tokens only). Now: revoking takes their PCs out of the devices list too,
// a revoked person goes for good with people.remove (a stale PC row first), and people.removeDevice removes a PC of theirs
// (and a token of the same device: both, never one in place of the other).
// Real company island and numbers (rig.ts), the real people handlers on the accepting CEO's PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptOn, World, linkedIds, settle, type Dev } from './rig.ts';
import { silentLog } from '../devices/fakes.ts';
import { holdsDevice, setHolds } from '../../../src/runtime/company/rules.ts';
import { deviceKey, leftWith } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/people.ts';
import type { RuntimeServices, SettingsService } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import '../../../src/runtime/contracts/people.ts';
import '../../../src/runtime/contracts/numbers.ts';

/** The CEO's PC `a` with a PeopleService and the people handlers, called as its owner. */
function ceoDesk(a: Dev) {
  const services = {
    db: a.db, numbers: a.numbers, log: silentLog,
    chats: { setMembers() {} }, tasks: { list: () => [] }, org: { list: () => [] },
  } as unknown as RuntimeServices;
  const people = new PeopleService({
    db: a.db, clock: a.clock, bus: a.bus, log: silentLog, services: () => services,
    settings: { get: () => ({ profile: { name: 'Mara' } }) } as unknown as SettingsService,
  });
  people.ensureOwner();
  services.people = people;
  const table = new HandlerTable();
  register(table);
  const extras = { company: { remove: (key: string) => a.company.remove(key), keyOf: () => undefined } } as unknown as RpcExtras;
  const call = async <T>(method: string, params: Record<string, unknown>): Promise<T> => await table.get(method)!.handler(params as never, {
    scope: { kind: 'owner', person: true }, services, extras, topics: new Set(), signal: new AbortController().signal, secure: true,
  } as HandlerContext) as T;
  return { people, call };
}

/** A PC that joins `a`'s company by Company ID as `name` and is accepted there; its person and its row on `a`. */
async function joins(world: World, a: Dev, people: PeopleService, name: string, at: number) {
  const dev = await world.add(`DESKTOP-${at}`, `http://10.0.0.${at}:47812`, { setUp: false });
  await world.ask(dev, a.company.ids().companyId!);
  await dev.remote.joinAs(name);
  await settle();
  acceptOn(a, a.remote.state().incoming[0]!.id);
  await settle(20);
  assert.equal(dev.remote.state().outgoing?.status, 'accepted', `${name}'s PC is in`);
  const user = a.numbers.users().find((entry) => entry.name === name)!;
  const row = a.numbers.devices().find((device) => device.user === user.n)!;
  assert.ok(row?.ref, `${name}'s PC is in the devices list`);
  people.joinedWith(user.ref, { id: row.ref!, name: row.name }); // as remote/service.ts marks them once the link is up
  dev.findable = false;
  return { dev, id: user.ref, user: user.n, row: row.ref!, key: row.key };
}

const listed = (a: Dev, user: number) => a.numbers.devices().filter((device) => device.user === user).map((device) => device.ref);
const removedKeys = (a: Dev) => a.company.state.removals().map((removal) => removal.key);

test('2.1.83: a revoked person whose PC stayed in the devices list goes for good – their PC row with them, signed for the company', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const { people, call } = ceoDesk(a);
  const lukas = await joins(world, a, people, 'Lukas', 2);
  const twice = await joins(world, a, people, 'DESKTOP-7QX2MLN', 3); // a person named like the PC, as a customer got four
  await assert.rejects(call('people.remove', { id: lukas.id }), /has joined: remove their access first/, 'an active member is revoked first');

  people.revoke(twice.id); // as in the field: revoked before 2.1.83 – the access ended, the PC row stayed
  assert.deepEqual(listed(a, twice.user), [twice.row], 'the stale row the customer saw');
  assert.deepEqual(await call('people.remove', { id: twice.id }), { ok: true });
  assert.equal(people.get(twice.id), undefined, 'the person is gone');
  assert.deepEqual(listed(a, twice.user), [], 'and their PC left the devices list');
  assert.ok(removedKeys(a).includes(twice.key), 'by the company\'s signed removal, which reaches every device and the meeting server');
  assert.ok(!linkedIds(a).includes(twice.row), 'its link ended');
  assert.deepEqual(listed(a, lukas.user), [lukas.row], 'nobody else\'s device went');
});

test('2.1.83: removing a person\'s access takes their PC out of the devices list at once; then they can go', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const { people, call } = ceoDesk(a);
  const cid = await joins(world, a, people, 'Cid', 2);
  const after = await call<{ status: string }>('people.revoke', { id: cid.id });
  assert.equal(after.status, 'revoked');
  assert.deepEqual(listed(a, cid.user), [], 'their PC is out with their access');
  assert.ok(removedKeys(a).includes(cid.key));
  await call('people.remove', { id: cid.id });
  assert.equal(people.get(cid.id), undefined, 'an empty person does not stay for ever');
});

test('2.1.83: people.removeDevice removes a PC that joined for the person, not only a phone\'s token', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const { people, call } = ceoDesk(a);
  const dora = await joins(world, a, people, 'Dora', 2);
  const eli = await joins(world, a, people, 'Eli', 3);
  await assert.rejects(call('people.removeDevice', { id: dora.id, deviceId: eli.row }), /Device not found/, 'someone else\'s PC is not hers to remove');
  assert.deepEqual(listed(a, eli.user), [eli.row]);
  await call('people.removeDevice', { id: dora.id, deviceId: dora.row });
  assert.deepEqual(listed(a, dora.user), [], 'her PC left the devices list');
  assert.ok(removedKeys(a).includes(dora.key));
  assert.equal(people.get(dora.id)?.status, 'active', 'her access stays – one device went');
});

test('2.1.83 review: people.removeDevice of a device with a token of the person and a PC row – both end', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const { people, call } = ceoDesk(a);
  const fia = await joins(world, a, people, 'Fia', 2);
  a.db.run(`INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, 'person', ?, ?, ?, ?)`,
    ['tok_fia', fia.row, 'hash_fia', JSON.stringify({ personId: fia.id }), 'Fia', a.clock.now()]);
  await call('people.removeDevice', { id: fia.id, deviceId: fia.row });
  assert.notEqual(a.db.get<{ revoked_at: number | null }>('SELECT revoked_at FROM tokens WHERE id = ?', ['tok_fia'])?.revoked_at ?? null, null, 'its token ended');
  assert.deepEqual(listed(a, fia.user), [], 'and its PC left the devices list as well');
  assert.ok(removedKeys(a).includes(fia.key));
});

test('a PC that is held here is its person\'s all the same: removed by itself, with their access, and before they go for good', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const { people, call } = ceoDesk(a);
  const dora = await joins(world, a, people, 'Dora', 2);
  const eli = await joins(world, a, people, 'Eli', 3);
  const fia = await joins(world, a, people, 'Fia', 4);
  const hold = (one: { key: string; row: string; user: number }) => {
    setHolds(a.numbers, new Map([[one.key, { ref: one.row }]]));
    assert.deepEqual(listed(a, one.user), [], 'held: it has no say here');
  };

  hold(dora);
  assert.equal(holdsDevice(a.numbers, dora.id), true);
  assert.deepEqual(leftWith(a.numbers, dora.user, new Set()), [deviceKey(a.numbers.deviceByKey(dora.key)!)], 'it is what she is left with');
  a.company.setCommOnly(dora.row, true);
  assert.equal(a.numbers.deviceByKey(dora.key)?.commOnly, true, 'a CEO may set it');
  hold(dora);
  await call('people.removeDevice', { id: dora.id, deviceId: dora.row });
  assert.ok(removedKeys(a).includes(dora.key));

  hold(eli);
  await call('people.revoke', { id: eli.id });
  assert.ok(removedKeys(a).includes(eli.key), 'with the access goes the PC');

  people.revoke(fia.id);
  hold(fia);
  assert.throws(() => people.remove(fia.id), /devices are still in the company's devices list/);
  await call('people.remove', { id: fia.id });
  assert.ok(removedKeys(a).includes(fia.key));
  assert.equal(people.get(fia.id), undefined);
});
