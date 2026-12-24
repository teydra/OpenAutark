// identity-sync P5: trust is the devices list – a device that another one of the company removes (23.12.2026: a member's
// too, before a CEO's only) is refused everywhere: by the devices
// online then (the signed removal goes to every link), by a device that was off (the removal comes with the next
// link-up), by the meeting server (its fingerprint in the removed list), and its own copy of the company key buys it
// nothing (its rows and removals are not taken).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removalText } from '../../../src/shared/company/index.ts';
import { b64url, fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { World, linkedIds, settle, type Dev } from './rig.ts';

async function join(world: World, holder: Dev, dev: Dev, code: string, name?: string): Promise<void> {
  await world.ask(dev, code, name);
  const row = holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0];
  await holder.remote.decide(row.id, true);
  await settle(20);
  assert.equal(dev.remote.state().outgoing?.status, 'accepted', `${dev.name} joined`);
}

test('a removed device is refused everywhere – also by a device that was off – and the meeting server hears its fingerprint', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await join(world, a, d, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  assert.ok(a.mesh.online(c.identity.deviceId) && b.mesh.online(c.identity.deviceId), 'Charlie is linked with Alpha and Beta');
  const cKey = c.company.selfKey;

  // Delta goes off; Alpha (a CEO's device) removes Charlie
  d.off = true;
  for (const id of linkedIds(d)) d.mesh.revoke(id); // Delta's links end with it
  a.company.remove(cKey);
  await settle(20);
  assert.ok(a.repo.list({ includeRevoked: true }).find((row) => row.publicKey === cKey)?.revokedAt, 'removed on Alpha');
  assert.ok(b.repo.list({ includeRevoked: true }).find((row) => row.publicKey === cKey)?.revokedAt, 'the removal reached Beta at once');
  assert.ok(!a.mesh.online(c.identity.deviceId) && !b.mesh.online(c.identity.deviceId), 'Charlie\'s links ended');
  assert.ok(a.company.relay().removed.includes(fingerprintOf(fromB64url(cKey))), 'the meeting server is told its fingerprint');

  // Charlie dials again: refused by both
  c.refused.length = 0;
  c.mesh.reconnect();
  await settle(20);
  assert.ok(!a.mesh.online(c.identity.deviceId) && !b.mesh.online(c.identity.deviceId));
  assert.ok(c.refused.includes('Alpha') && c.refused.includes('Beta'), `Charlie refused by Alpha and Beta (${c.refused.join(', ')})`);

  // Delta comes back: it hears the removal at its next link-up with Alpha, then refuses Charlie too
  d.off = false;
  d.repo.patch(a.identity.deviceId, { status: 'offline', revokedAt: undefined });
  d.mesh.linked(a.identity.deviceId, 'joiner');
  await settle(30);
  assert.ok(d.mesh.online(a.identity.deviceId), 'Delta linked again');
  assert.ok(d.repo.list({ includeRevoked: true }).find((row) => row.publicKey === cKey)?.revokedAt, 'Delta took the removal at link-up');
  c.refused.length = 0;
  c.mesh.reconnect();
  await settle(20);
  assert.ok(!d.mesh.online(c.identity.deviceId));
});

test('a member\'s device removes a CEO\'s one: it is out everywhere, and the CEO\'s other PC signs it again for an app from before', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await join(world, a, d, a.company.ids().myId!); // the CEO's second PC
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().companyId!, 'Bea');
  await settle(20);
  assert.throws(() => b.company.remove(b.company.selfKey), /cannot remove itself/);
  const dKey = d.company.selfKey;
  b.company.remove(dKey);
  await settle(20);
  for (const dev of [a, b]) {
    assert.ok(dev.repo.list({ includeRevoked: true }).find((row) => row.publicKey === dKey)?.revokedAt, `removed on ${dev.name}`);
    assert.ok(!dev.mesh.online(d.identity.deviceId), `its link with ${dev.name} ended`);
  }
  const kept = a.company.state.removals()[0]!;
  assert.deepEqual([kept.key, kept.by], [dKey, b.company.selfKey], 'kept as the member\'s device signed it');
  const passed = a.company.confirmed(kept);
  assert.deepEqual([passed.key, passed.by], [dKey, a.company.selfKey], 'an app from before believes a CEO\'s device only');
  d.mesh.reconnect();
  await settle(20);
  assert.ok(!a.mesh.online(d.identity.deviceId) && !b.mesh.online(d.identity.deviceId), 'refused by both');
});

test('a removed device\'s copy of the company key buys it nothing: its removals and the rows it signs are not taken', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  await a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await join(world, a, d, a.company.ids().myId!);
  // Alpha removes Beta; a removal of Delta that Beta signs from then on is taken by nobody
  a.company.remove(b.company.selfKey);
  await settle(20);
  const body = { key: d.company.selfKey, at: Date.now(), by: b.company.selfKey };
  const late = { ...body, sig: b64url(b.identity.sign(Buffer.from(removalText(body), 'utf8'))) };
  assert.equal(await a.company.state.takeRemoval(a.numbers, late), false);
  assert.ok(a.mesh.online(d.identity.deviceId), 'Delta stays');
  // Beta still holds the key, makes a device row for an outsider and signs it – nobody takes it
  assert.equal(b.company.keys.pub(), a.company.keys.pub(), 'the removed device still holds the key');
  const outsider = await world.add('Mallory', 'http://10.0.0.66:47812', { setUp: false });
  const row = b.company.sign({ device: { n: 9, user: 9, kind: 'pc', name: 'Mallory', key: outsider.company.selfKey, ref: outsider.identity.deviceId, addedAt: Date.now() } });
  outsider.company.state.keepRow(row);
  outsider.repo.upsert({ ...a.repo.self()!, self: false, status: 'offline', publicKey: a.company.selfKey, addresses: [a.address] });
  outsider.mesh.linked(a.identity.deviceId, 'joiner');
  await settle(20);
  assert.ok(!a.mesh.online(outsider.identity.deviceId), 'a row signed by a removed device admits nobody');
  assert.ok(outsider.refused.includes('Alpha'));
});
