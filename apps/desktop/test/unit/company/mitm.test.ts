// identity-sync P5 (owner 30.11.2026, answer 2): the first 4 digits, typed from one screen into the other, are the guard against the meeting server
// or a network in the middle. Someone who swaps the ephemeral keys cannot get the accepting device to show anything (the
// new device's key signs the transcript); someone who answers with a key of its own – even holding the company key, so its
// certificate proves the code – runs two exchanges, and the digits on the new screen are not the ones the other
// device expects: it takes nobody. A device whose certificate does not prove the code is not even asked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sas } from '../../../src/shared/link/index.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { acceptOn, World, settle } from './rig.ts';

test('a relay that swaps the new device\'s ephemeral key: the accepting device refuses at remote2 – nothing shows, nothing is stored', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  const swap = await sas.newEphemeral();
  b.via = async (target, body) => world.post(b, target, body.kind === 'remote1' ? { ...body, eph: b64url(swap.pub) } : body);
  await assert.rejects(b.remote.connect({ code: a.company.ids().companyId! }), /did not take the request/);
  await settle();
  assert.equal(a.remote.state().incoming.length, 0, 'no request shows on the accepting device');
  assert.equal(a.repo.list().some((row) => row.publicKey === b.company.selfKey), false);
});

test('a device in the middle with a key of its own (and the company key): the new device\'s code is not taken for it', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  // Mallory got in once, then was removed – it kept the company key, so its own certificate still proves the Company ID
  const m = await world.add('Mallory', 'http://10.0.0.66:47812', { setUp: false });
  await world.ask(m, a.company.ids().companyId!, 'Mal');
  await acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  a.company.remove(m.company.selfKey);
  await settle(10);
  // The network shows the new device only Mallory (Alpha's LAN answer is swallowed)
  a.findable = false;
  a.remote.refresh();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  const onB = b.remote.state().outgoing!;
  assert.equal(onB.fingerprint, m.mesh.list().find((row) => row.self)!.fingerprint, 'Beta talks to Mallory without knowing');
  // Mallory now asks Alpha itself – from a fresh key, the only way to make Alpha show a request
  a.findable = true;
  a.remote.refresh();
  const relay = await world.add('Mallory2', 'http://10.0.0.67:47812', { setUp: false });
  await world.ask(relay, a.company.ids().companyId!, 'Bea');
  const onA = a.remote.state().incoming[0];
  assert.ok(onA, 'Alpha shows a request');
  assert.notEqual(onA.fingerprint, b.mesh.list().find((row) => row.self)!.fingerprint, 'it names the attacker\'s key, never Beta\'s');
  assert.match(onB.code, /^\d{8}$/);
  for (const said of [/2 tries left/, /1 try left/, /third wrong code/]) assert.throws(() => a.remote.decide(onA.id, true, { code: onB.code }), said);
  await settle(20);
  assert.equal(relay.remote.state().outgoing?.status, 'declined');
  assert.deepEqual([a.numbers.deviceByKey(relay.company.selfKey), a.repo.list().some((row) => row.publicKey === relay.company.selfKey)], [undefined, false], 'nothing is stored');
});

test('a device whose certificate does not prove the code is never asked', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const fake = await world.add('Fake', 'http://10.0.0.99:47812'); // a company of its own – its certificate proves its own ID only
  a.findable = false;
  a.remote.refresh();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await assert.rejects(b.remote.connect({ code: a.company.ids().companyId! }), /No device with this code/);
  assert.equal(fake.remote.state().incoming.length, 0);
});
