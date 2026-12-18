// A device given to another person (company/give.ts) still keeps the rows signed about it before: a PC that was offline at
// the gift signed the old person, and its row stands first once it links. Shown to a PC that has not heard of the device,
// such a row would admit it as the old person's – so a device shows only rows that name the person it belongs to now, with
// the role they have now.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Numbers } from '../../../src/runtime/numbers/index.ts';
import { World, settle } from './rig.ts';

/** The gift as a device's lists hold it: Bea is user `n` with this role, and the device with key `key` is hers. */
function given(numbers: Numbers, n: number, key: string, role: 'member' | 'ceo' = 'member'): void {
  numbers.put({ list: 'users', entry: { n, kind: 'human', name: 'Bea', role, ref: 'per_bea0000000', status: 'active', addedAt: 1 } });
  numbers.put({ list: 'devices', entry: { ...numbers.deviceByKey(key)!, user: n } });
}

test('a row signed before the gift admits the device nowhere as the old person\'s; the row signed after it does, as the new person\'s', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const myId = a.company.ids().myId!;
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await world.ask(d, myId);
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  d.off = true; // Delta does not hear of Beta
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, myId);
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  const key = b.company.selfKey;
  assert.equal(b.company.state.rows()[0]?.device.user, 1, 'Alpha signed Beta as the owner\'s');
  assert.equal(d.numbers.deviceByKey(key), undefined, 'Delta has not heard of Beta');

  // The gift reached Beta's lists, not Alpha's: Alpha's signature still names the owner.
  const bea = Math.max(...b.numbers.users().map((user) => user.n)) + 1;
  given(b.numbers, bea, key);
  a.company.broadcast(); // Alpha links: it signs what its list says – still the owner
  await settle(20);
  a.off = true;
  d.off = false;
  b.mesh.reconnect();
  await settle(20);
  assert.notEqual(d.numbers.deviceByKey(key)?.user, 1, 'Delta did not take Beta as the owner\'s');
  assert.equal(b.company.state.rows().length, 0, 'Beta shows no row that names the person it belonged to');

  // Alpha hears of the gift and signs again: that row admits Beta, as Bea's.
  a.off = false;
  given(a.numbers, bea, key);
  b.mesh.reconnect();
  a.company.broadcast();
  await settle(20);
  assert.equal(b.company.state.rows()[0]?.device.user, bea, 'Alpha signed Beta as Bea\'s');
  b.mesh.reconnect();
  await settle(20);
  assert.equal(d.numbers.deviceByKey(key)?.user, bea, 'Delta takes Beta as Bea\'s');
  assert.equal(d.numbers.user(bea)?.role, 'member');
});

test('a row signed while its person was a CEO makes them one nowhere once they are none; the row signed after it admits them as a member', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const myId = a.company.ids().myId!;
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await world.ask(d, myId);
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  d.off = true; // Delta hears neither of Beta nor of Bea
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, myId);
  a.remote.decide(a.remote.state().incoming[0].id, true);
  await settle(20);
  const key = b.company.selfKey;
  const bea = Math.max(...b.numbers.users().map((user) => user.n)) + 1;
  for (const dev of [a, b]) given(dev.numbers, bea, key, 'ceo');
  a.company.broadcast();
  await settle(20);
  assert.equal(b.company.state.rows()[0]?.user?.role, 'ceo', 'Alpha signed Beta as the CEO Bea\'s');

  // Bea is a member again; only Alpha's old signature still says otherwise.
  a.off = true;
  given(b.numbers, bea, key);
  d.off = false;
  b.mesh.reconnect();
  await settle(20);
  assert.notEqual(d.numbers.userOf('per_bea0000000')?.role, 'ceo', 'Delta did not take Bea as a CEO');
  assert.equal(b.company.state.rows().length, 0, 'Beta shows no row that names a role she no longer has');

  a.off = false;
  given(a.numbers, bea, key);
  b.mesh.reconnect();
  a.company.broadcast();
  await settle(20);
  b.mesh.reconnect();
  await settle(20);
  assert.equal(d.numbers.deviceByKey(key)?.user, bea, 'Delta takes Beta as Bea\'s');
  assert.equal(d.numbers.user(bea)?.role, 'member');
});
