// identity-sync P5 with the real numbers island (runtime/numbers – P4's lists in each device's database, not the fake):
// a My ID join makes the new PC device 2 of user 1 on both sides, a Company ID join makes it the new person's device – also
// when a member's device accepts it (one company, 02.12.2026: never that member's own) – and a third device accepted by the
// second is taken by the first with the number the second gave it – numbers.join and numbers.take as the pairing flow calls them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, settle } from './rig.ts';

async function companyOf() {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  return { world, a };
}

test('real numbers – a My ID join: the new PC is device 2 of user 1 here and there; its own first numbers yield', async () => {
  const { world, a } = await companyOf();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  assert.deepEqual(b.numbers.self(), { user: 1, device: 1 }, 'before: its own company of one');
  await world.ask(b, a.company.ids().myId!);
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.deepEqual(b.numbers.self(), { user: 1, device: 2 });
  assert.equal(a.numbers.deviceByKey(b.company.selfKey)?.n, 2);
  assert.equal(b.numbers.deviceByKey(a.company.selfKey)?.n, 1, 'Alpha is 1 on Beta too');
  assert.deepEqual(b.company.cert() && { user: b.company.cert()!.user, device: b.company.cert()!.device }, { user: 1, device: 2 });
  assert.ok(a.mesh.online(b.identity.deviceId) && b.mesh.online(a.identity.deviceId), 'linked');
});

test('real numbers – a Company ID join: the new person is a user with the next free number, the device theirs', async () => {
  const { world, a } = await companyOf();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  a.remote.decide(a.remote.state().incoming[0].id, true, { name: 'Beta laptop' });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  const bea = a.numbers.users().find((user) => user.name === 'Bea')!;
  assert.equal(bea.n, 2);
  assert.deepEqual(b.numbers.self(), { user: 2, device: 2 });
  assert.equal(b.numbers.userOf('human')?.n, 1, "the company's CEO is user 1 on the member's device too");
  assert.equal(a.repo.get(b.identity.deviceId)?.personId, bea.ref);
  assert.equal(b.repo.get(a.identity.deviceId)?.joinedAs, 'employee');
  assert.deepEqual(a.joined, [bea.ref], 'the person is in now, not only invited');
  assert.ok(a.mesh.online(b.identity.deviceId), 'linked');
});

test("real numbers – a member's device accepts that member's next device (My ID): any device may add a device of its own user", async () => {
  const { world, a } = await companyOf();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  assert.deepEqual(b.numbers.self(), { user: 2, device: 2 });
  assert.deepEqual([b.numbers.user(2)?.role, b.numbers.user(2)?.status], ['member', 'active'], "its own user, though the company's record of it is on Alpha");
  a.off = true;
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await world.ask(d, b.company.ids().myId!);
  await b.remote.decide(b.remote.state().incoming[0].id, true);
  await settle(20);
  assert.equal(d.remote.state().outgoing?.status, 'accepted', d.remote.state().outgoing?.reason);
  assert.deepEqual(d.numbers.self(), { user: 2, device: 3 }, "Bea's second device");
});

test("real numbers – a member's device accepts a new member's PC (Company ID): it is the new person's device, never the member's own", async () => {
  const { world, a } = await companyOf();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, companyId, 'Bea');
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  assert.deepEqual(b.numbers.self(), { user: 2, device: 2 }, "Beta is Bea's – a member's device");
  a.off = true; // Charlie finds only Bea's device, which accepts and names the new member
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, companyId);
  await b.remote.decide(b.remote.state().incoming[0].id, true, { newPerson: { name: 'Cid' } });
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted', c.remote.state().outgoing?.reason);
  const cid = b.numbers.users().find((user) => user.name === 'Cid')!;
  assert.equal(cid.n, 3, 'the new person: the next free user number');
  assert.deepEqual(c.numbers.self(), { user: 3, device: 3 }, "Cid's device – not Bea's (user 2)");
  assert.equal(c.company.cert()?.user, 3, 'its certificate names Cid');
  assert.equal(b.numbers.deviceByKey(c.company.selfKey)?.user, 3, "Bea's device lists it as Cid's");
  assert.equal(b.repo.get(c.identity.deviceId)?.joinedAs, 'colleague', 'a colleague\'s PC there');
  assert.equal(b.mesh.online(c.identity.deviceId) || c.mesh.online(b.identity.deviceId), false, 'two members\' devices are not linked');
  a.off = false;
  c.mesh.reconnect();
  await settle(20);
  assert.ok(a.mesh.online(c.identity.deviceId), 'Alpha took Charlie by the row Beta signed');
  assert.equal(a.numbers.deviceByKey(c.company.selfKey)?.user, a.numbers.userOf(cid.ref)?.n, "as Cid's device on the company's device too");
  assert.equal(a.repo.get(c.identity.deviceId)?.personId, cid.ref, "the company's device holds it as Cid's PC");
});

test('real numbers – a third device accepted by the second is taken by the first with the number the second gave it', async () => {
  const { world, a } = await companyOf();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().myId!);
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  a.off = true;
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, companyId, 'Cid');
  b.remote.decide(b.remote.state().incoming[0].id, true, { newPerson: { name: 'Cid' } });
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.deepEqual(c.numbers.self(), { user: 2, device: 3 });
  a.off = false;
  c.mesh.reconnect();
  await settle(20);
  assert.ok(a.mesh.online(c.identity.deviceId), 'Alpha took Charlie by its signed row');
  assert.equal(a.numbers.deviceByKey(c.company.selfKey)?.n, 3, 'with the number Beta gave it');
  assert.equal(a.numbers.userOf(c.numbers.user(2)!.ref)?.n, 2, "and Cid's user number");
});
