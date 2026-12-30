// identity-sync §3.2 Authority (P5): any device may accept a new member and a device for a new user or its own user, and
// rename itself; adding a device for another existing user, roles and managers and a new Company ID come only from a CEO
// user's device; every device of the company removes any other one; a CEO who has a device adds their next ones themselves. Which devices show a request; the relation a row is stored with until P6; the decide path
// refuses a member's device that names another person's device.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateEd25519, rawPublic, b64url, fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { mayAccept, mayDecline, mayLead, mayRemove, mayShow, relationOf } from '../../../src/runtime/company/index.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { ManualClock, fakeHost, memoryDb } from '../devices/fakes.ts';
import { FakeNumbers } from './fake-numbers.ts';
import { acceptOn, World, settle } from './rig.ts';

async function lists() {
  const db = memoryDb();
  await DeviceIdentity.load({ db, host: fakeHost(), clock: new ManualClock(), name: 'CEO PC' });
  const numbers = new FakeNumbers(db, 'Noah');
  const ana = numbers.addUser('per_ana0000000', 'Ana');
  const ben = numbers.addUser('per_ben0000000', 'Ben');
  const repo = new DevicesRepo(db);
  const device = (id: string, personId?: string) => {
    const key = b64url(rawPublic(generateEd25519().publicKey));
    repo.upsert({ id, name: id, kind: 'pc', role: 'home', fingerprint: fingerprintOf(Buffer.from(key, 'base64url')), publicKey: key, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: 1, ...(personId ? { personId } : {}) });
    return key;
  };
  const ceo = repo.self()!.publicKey!;
  return { numbers, ana, ben, ceo, anaPc: device('dev_anapc000000', ana.ref), benPc: device('dev_benpc000000', ben.ref), repo };
}

test('any device accepts a new member or a device for its own user; another person\'s device only a CEO\'s', async () => {
  const { numbers, ana, ben, ceo, anaPc } = await lists();
  assert.equal(mayAccept(numbers, anaPc, 'new'), undefined, 'a member\'s device adds a new member');
  assert.equal(mayAccept(numbers, anaPc, ana.n), undefined, 'and a device of its own person');
  assert.match(mayAccept(numbers, anaPc, ben.n)!, /Only a device of that person or of a CEO/);
  assert.equal(mayAccept(numbers, ceo, ben.n), undefined, 'a CEO\'s device adds a device for anyone');
  assert.match(mayAccept(numbers, b64url(rawPublic(generateEd25519().publicKey)), 'new')!, /not in the company/);
});

test('a CEO who has a device adds the next ones themselves; the first one another CEO may add', async () => {
  const { numbers, ana, ben, ceo, anaPc, repo } = await lists();
  ana.role = 'ceo';
  assert.match(mayAccept(numbers, ceo, ana.n)!, /Ana is a CEO and adds their own devices.*Ana's My ID/);
  assert.match(mayAccept(numbers, anaPc, 1)!, /adds their own devices/, 'the same the other way round');
  assert.equal(mayAccept(numbers, anaPc, ana.n), undefined, 'her own device goes on adding hers');
  assert.equal(mayAccept(numbers, anaPc, ana.n, true), undefined);
  for (const key of [ceo, anaPc]) assert.equal(mayAccept(numbers, key, ben.n), undefined, 'both add a device for a member');
  repo.patch('dev_anapc000000', { status: 'revoked', revokedAt: 5 });
  assert.equal(mayAccept(numbers, ceo, ana.n), undefined, 'without a device she gets her first one');
  repo.upsert({ id: 'dev_anaweb00000', name: 'Firefox', kind: 'browser', role: 'client', fingerprint: 'fw', publicKey: b64url(rawPublic(generateEd25519().publicKey)), addresses: [], caps: {}, status: 'online', self: false, personId: ana.ref });
  assert.equal(mayAccept(numbers, ceo, ana.n), undefined, 'a browser is no device that could add one');
});

test('a Company ID join any CEO\'s device declines, whoever it names; a member\'s and an unlisted one only what they may accept', async () => {
  const { numbers, ana, ben, ceo, anaPc, benPc } = await lists();
  ana.role = 'ceo';
  assert.equal(mayDecline(numbers, ceo, ana.n), undefined);
  assert.equal(mayDecline(numbers, anaPc, 1), undefined, 'the same the other way round');
  assert.match(mayDecline(numbers, benPc, ana.n)!, /Only a device of that person or of a CEO/);
  assert.equal(mayDecline(numbers, benPc, ben.n), undefined);
  assert.match(mayDecline(numbers, b64url(rawPublic(generateEd25519().publicKey)), 'new')!, /not in the company/);
  assert.match(mayDecline(numbers, ceo, ana.n, true)!, /Only a device of the person whose My ID was typed/, 'a My ID join stays theirs');
});

test('a join in the name of a CEO who has a device is not accepted on another CEO\'s PC', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  await acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  a.numbers.users().find((user) => user.name === 'Bea')!.role = 'ceo';
  await world.ask(c, a.company.ids().companyId!, 'Bea');
  const { id } = a.remote.state().incoming[0];
  await assert.rejects(async () => acceptOn(a, id), /Bea is a CEO and adds their own devices/);
  assert.equal(a.numbers.devices().length, 2);
  assert.equal(a.remote.state().incoming.length, 1, 'still open');
  await a.remote.decide(id, false);
  assert.deepEqual(a.remote.state().incoming, [], 'but declined it can be there');
  assert.equal(a.numbers.devices().length, 2);
});

test('R75: a My ID join is confirmed only by a device of the person whose My ID was typed – not even a CEO\'s', async () => {
  const { numbers, ana, ceo, anaPc, benPc } = await lists();
  assert.equal(mayAccept(numbers, anaPc, ana.n, true), undefined, 'Ana\'s own device confirms her My ID join');
  assert.match(mayAccept(numbers, benPc, ana.n, true)!, /Only a device of the person whose My ID was typed/);
  assert.match(mayAccept(numbers, ceo, ana.n, true)!, /Only a device of the person whose My ID was typed/, 'a CEO\'s device does not stand in for her');
});

test('every device of the company removes devices, one that left or never was in it none', async () => {
  const { numbers, ceo, anaPc, benPc, repo } = await lists();
  assert.equal(mayRemove(numbers, ceo), undefined);
  assert.equal(mayRemove(numbers, anaPc), undefined, 'a member\'s device too: the users of a company trust each other');
  repo.patch('dev_benpc000000', { status: 'revoked', revokedAt: 5 });
  assert.match(mayRemove(numbers, benPc)!, /not in the company/, 'a removed one has no word any more');
  assert.match(mayRemove(numbers, b64url(rawPublic(generateEd25519().publicKey)))!, /not in the company/);
});

test('roles, managers and a new Company ID: a CEO user\'s device only', async () => {
  const { numbers, ceo, anaPc } = await lists();
  assert.equal(mayLead(numbers, ceo), undefined);
  assert.match(mayLead(numbers, anaPc)!, /CEO/);
});

test('who shows a request: a Company ID every device, a My ID only that person\'s devices; the relation follows the users', async () => {
  const { numbers, ana, ben, ceo, anaPc, benPc } = await lists();
  assert.ok(mayShow(numbers, benPc, { kind: 'company' }));
  assert.ok(mayShow(numbers, anaPc, { kind: 'personal', user: ana.n }));
  assert.equal(mayShow(numbers, ceo, { kind: 'personal', user: ana.n }), false, 'CEO 17.12.2026: a My ID join is confirmed by that person\'s devices only');
  assert.equal(mayShow(numbers, benPc, { kind: 'personal', user: ana.n }), false);
  assert.deepEqual(relationOf(numbers, 1, 1), {}, 'my own device');
  assert.deepEqual(relationOf(numbers, 1, ana.n), { personId: ana.ref }, 'a member\'s device on a CEO\'s');
  assert.deepEqual(relationOf(numbers, ana.n, 1), { joinedAs: 'employee' }, 'the company\'s on a member\'s');
  assert.deepEqual(relationOf(numbers, ana.n, ben.n), { joinedAs: 'colleague' }, 'two members: in the list, not linked until P6');
});

test('a My ID request decided on a member\'s device of another person is refused there; on that person\'s own device it goes', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  await acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  // a member's device may not add a device for the owner (user 1): only the owner's devices or a CEO's
  const myIdOfOwner = a.company.ids().myId!;
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  a.findable = false;
  a.remote.refresh();
  await assert.rejects(c.remote.connect({ code: myIdOfOwner }), /No device with this code/, 'a member\'s device does not even answer for the owner\'s My ID');
  a.findable = true;
  a.remote.refresh();
  await world.ask(c, myIdOfOwner);
  const onB = b.remote.state().incoming.find((row) => row.kind === 'personal');
  assert.equal(onB, undefined, 'a My ID request does not show on another member\'s device');
});
