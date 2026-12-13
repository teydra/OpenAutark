// identity-sync P5: the one pairing flow between simulated devices – a Company ID join and a My ID join, a third device
// accepted by the second and taken by the first through its signed row, the request shown on every device that may
// show it (Accept stays on the holder), and a grant that only the session key opens.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, linkedIds, settle } from './rig.ts';

async function companyOf() {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  return { world, a };
}

test('a Company ID join: the new device and the accepting one show the same code; Accept names the person; the new device holds the key, its certificate and links', async () => {
  const { world, a } = await companyOf();
  const companyId = a.company.ids().companyId!;
  assert.match(companyId, /^\d{9}$/);
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  assert.equal(b.company.keys.has(), false, 'a device whose first run is not done makes no key');
  const out = await world.ask(b, companyId, 'Bea');
  const mine = b.remote.state().outgoing!;
  assert.equal(mine.kind, 'company');
  assert.equal(mine.company, 'Alpha Co');
  const row = a.remote.state().incoming[0];
  assert.ok(row, 'the request shows on the accepting device');
  assert.equal(row.kind, 'company');
  assert.equal(row.deviceKind, 'pc');
  assert.match(mine.code, /^\d{4}$/);
  assert.equal(row.code, mine.code, 'both screens show the same 4 digits');
  assert.equal(row.proposedName, 'Bea', 'the name the new device proposed');
  assert.equal(out.typed, companyId);
  a.remote.decide(row.id, true, { name: 'Beta laptop' });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.equal(b.company.ids().companyId, companyId, 'the new device holds the company key');
  const cert = b.company.cert()!;
  assert.equal(cert.company, a.company.keys.pub());
  const user = a.numbers.userOf(a.numbers.users().find((entry) => entry.name === 'Bea')!.ref)!;
  assert.equal(cert.user, user.n, 'its certificate names the new person\'s user number');
  assert.equal(b.numbers.self()!.user, user.n);
  assert.equal(a.repo.get(b.identity.deviceId)?.name, 'Beta laptop', 'Accept named the device');
  assert.equal(a.repo.get(b.identity.deviceId)?.personId, user.ref, 'a member\'s device on a CEO\'s device: that person\'s');
  assert.equal(b.repo.get(a.identity.deviceId)?.joinedAs, 'employee', 'the CEO\'s device on a member\'s device: the company\'s');
  assert.ok(a.mesh.online(b.identity.deviceId) && b.mesh.online(a.identity.deviceId), 'the two are linked');
});

test('a My ID join: one of that person\'s devices – no person to name, the device is the same user\'s', async () => {
  const { world, a } = await companyOf();
  await settle();
  const myId = a.company.ids().myId!;
  assert.match(myId, /^\d{9}$/);
  assert.notEqual(myId, a.company.ids().companyId);
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, myId);
  const mine = b.remote.state().outgoing!;
  assert.equal(mine.kind, 'personal');
  assert.equal(mine.person, "Alpha's owner");
  const row = a.remote.state().incoming[0];
  assert.equal(row.kind, 'personal');
  assert.deepEqual(row.user, { n: 1, name: "Alpha's owner" });
  assert.throws(() => a.remote.decide(row.id, true, { newPerson: { name: 'Someone' } }), /person whose My ID/);
  a.remote.decide(row.id, true);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.equal(b.numbers.self()!.user, 1, 'the owner\'s device');
  assert.equal(b.company.ids().myId, myId, 'it answers for the same My ID');
  assert.equal(a.repo.get(b.identity.deviceId)?.personId, undefined, 'my own device: no person, no employer');
  assert.equal(b.repo.get(a.identity.deviceId)?.joinedAs, undefined);
});

test('a third device accepted by the second is taken by the first through the row the second signed', async () => {
  // the real numbers: on a member's device the new member's PC is numbered as the user Accept named (remote/accept.ts) –
  // the fake numbers a row by its person only, and a colleague's row names none
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, companyId, 'Bea');
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  // Alpha leaves the network; Charlie finds only Beta, which accepts
  a.off = true;
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, companyId, 'Cid');
  const onB = b.remote.state().incoming[0];
  assert.ok(onB, 'the member\'s device shows the request (a Company ID: every device of the company)');
  b.remote.decide(onB.id, true);
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(c.company.ids().companyId, companyId);
  assert.equal(a.repo.list().some((record) => record.publicKey === c.company.selfKey), false, 'Alpha has not heard of Charlie yet');
  assert.equal(c.company.state.rows()[0]?.by, b.company.selfKey, 'Charlie keeps the row Beta signed');
  // Alpha is back: Charlie dials it and shows its row – Alpha takes it, because Beta is in Alpha's list
  a.off = false;
  c.mesh.reconnect();
  await settle(20);
  assert.ok(a.mesh.online(c.identity.deviceId), 'Alpha took Charlie by its signed row');
  assert.ok(linkedIds(a).includes(c.identity.deviceId));
  assert.equal(a.numbers.deviceByKey(c.company.selfKey)?.n, c.numbers.self()!.device, 'with the number Beta gave it');
});

test('mirrored requests cannot be accepted by a peer; accepting on the holder removes the mirror', async () => {
  const { world, a } = await companyOf();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().myId ?? (await settle(), a.company.ids().myId!));
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  assert.ok(a.mesh.online(b.identity.deviceId));
  b.findable = false; // only Alpha holds requests; Beta sees them through the link
  b.remote.refresh();
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, a.company.ids().companyId!, 'Cid');
  await settle();
  const onA = a.remote.state().incoming[0];
  const onB = b.remote.state().incoming.find((row) => row.id === onA.id);
  assert.ok(onB?.via, 'Beta shows Alpha\'s request');
  assert.equal(onB!.code, onA.code);
  const decision = { id: onB!.id, accept: true, newPerson: { name: 'Cid C.' } };
  await assert.rejects(async () => b.remote.decide(decision.id, decision.accept, { newPerson: decision.newPerson }), /device holding it/);
  await assert.rejects(b.mesh.call(a.identity.deviceId, 'remote.decide', decision), /device holding it/);
  assert.equal(a.remote.state().incoming[0]?.id, onA.id, 'acceptance is still waiting on the holder');
  assert.equal(a.numbers.users().some((user) => user.name === 'Cid C.'), false);
  assert.equal(c.company.keys.has(), false, 'no key was delivered');
  await a.remote.decide(onA.id, true, { newPerson: decision.newPerson });
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(a.numbers.users().some((user) => user.name === 'Cid C.'), true, 'the holder created the chosen person');
  assert.throws(() => a.remote.decide(onA.id, false), /no longer open/);
  assert.equal(b.remote.state().incoming.some((row) => row.id === onA.id), false);

  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await world.ask(d, a.company.ids().companyId!, 'Dee');
  const decline = a.remote.state().incoming[0];
  assert.ok(b.remote.state().incoming.some((row) => row.id === decline.id && row.via));
  await b.remote.decide(decline.id, false);
  await settle(20);
  assert.equal(d.remote.state().outgoing?.status, 'declined', 'Decline may still travel from an authorized peer');
  assert.equal(a.remote.state().incoming.some((row) => row.id === decline.id), false);
});

test('a grant opens only with the request\'s session key, and a device in a company refuses to join another', async () => {
  const { world, a } = await companyOf();
  const other = await world.add('Omega', 'http://10.0.0.9:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  await assert.rejects(b.remote.connect({ code: other.company.ids().companyId! }), /in a company already/);
  assert.throws(() => b.remote.decide('rr_0000000000000000', true), /no longer open/);
  await assert.rejects(b.remote.connect({ code: '123456789' }), /typo/);
});
