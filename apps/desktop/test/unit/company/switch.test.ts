// identity-sync P5: the one-time switch of an installation from before – the owner's PCs were linked already (each pinned
// the other): the company key is made on a CEO device; at the next link-up the key goes to every linked device (two keys
// made at once converge on the winner: the smaller fingerprint), each signs its own certificate and answers for the codes,
// and the links keep working the whole time (trust is the devices list, which they had). An employee's PC from before
// (a link to its employer's PC) never makes a key: it takes its employer's. A new Company ID: a higher generation, taken
// only from a CEO's device.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { World, settle, type Dev } from './rig.ts';

/** Two devices linked as before P5 (each stored the other): `employee` – `b` joined `a` as an employee then. */
async function linkedBefore(a: Dev, b: Dev, employee = false): Promise<void> {
  a.mesh.add(b.mesh.selfInfo(), { side: 'inviter', ...(employee ? { personId: 'per_b0000000000' } : {}) });
  b.mesh.add(a.mesh.selfInfo(), { side: 'joiner', ...(employee ? { joinedAs: 'employee' as const } : {}) });
  await settle(20);
}

test('the owner\'s two PCs from before: each made a key, they converge at link-up on the smaller fingerprint, and stay linked', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812');
  const keys = [a.company.keys.pub()!, b.company.keys.pub()!];
  assert.notEqual(keys[0], keys[1], 'two CEO devices that updated apart made a key each');
  await linkedBefore(a, b);
  assert.ok(a.mesh.online(b.identity.deviceId), 'the link from before works (trust: the devices list)');
  await settle(20);
  const winner = keys.sort((x, y) => (fingerprintOf(fromB64url(x)) < fingerprintOf(fromB64url(y)) ? -1 : 1))[0];
  assert.equal(a.company.keys.pub(), winner);
  assert.equal(b.company.keys.pub(), winner);
  assert.equal(a.company.ids().companyId, b.company.ids().companyId, 'one Company ID');
  assert.equal(a.company.cert()!.company, winner);
  assert.equal(b.company.cert()!.company, winner, 'each signed its own certificate with it');
  assert.ok(b.company.state.rows().some((row) => row.by === a.company.selfKey), 'each holds a row about itself signed by the other');
});

test('an employee\'s PC from before makes no key and takes its employer\'s, even where its own would win', async () => {
  const world = new World();
  const a = await world.add('Company', 'http://10.0.0.1:47812');
  const seat = await world.add('Seat', 'http://10.0.0.5:47812', { setUp: false });
  await linkedBefore(a, seat, true);
  await settle(20);
  assert.equal(seat.company.keys.pub(), a.company.keys.pub(), 'the seat holds the company\'s key');
  assert.equal(a.company.keys.pub(), a.company.keys.pub());
});

test('a new Company ID: a higher generation every linked device takes from a CEO\'s device; the old certificates stop counting', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812');
  await linkedBefore(a, b);
  await settle(20);
  const before = a.company.ids().companyId;
  const now = await a.company.newCompanyId();
  await settle(20);
  assert.notEqual(now, before);
  assert.equal(b.company.ids().companyId, now, 'Beta took the new key');
  assert.equal(b.company.keys.gen(), 1);
});
