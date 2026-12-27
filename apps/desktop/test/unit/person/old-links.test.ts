// Devices that were linked before the update, and the My ID each company had until then (Settings › Devices). The person's own
// My ID stands beside them and is a thing of its own: a link of a company stays, its old My ID goes on letting the person's
// next device into that company, and none of this puts a device into the person's own list.
// The companies are those of company/rig.ts: real identity, rows, numbers and the real asking and accepting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptOn, linkedIds, settle, World, type Dev } from '../company/rig.ts';
import { open, root } from './app.ts';

test('an old My ID links the person\'s next device inside its company as before, and the links from before stay', async (t) => {
  const world = new World({ realNumbers: true });
  const desk = await world.add('Desk', 'http://10.0.0.1:47812');
  /** A new device asks with the desk's old My ID, and the person types its code at the desk. */
  const links = async (name: string, address: string): Promise<Dev> => {
    const one = await world.add(name, address, { setUp: false });
    await settle();
    await world.ask(one, desk.company.ids().myId!);
    await acceptOn(desk, desk.remote.state().incoming[0]!.id);
    await settle();
    assert.equal(one.remote.state().outgoing?.status, 'accepted', one.remote.state().outgoing?.reason);
    assert.equal(one.company.ids().companyId, desk.company.ids().companyId);
    assert.equal(one.numbers.self()!.user, desk.numbers.self()!.user, 'a device of the same person');
    return one;
  };
  await settle();
  const old = desk.company.ids();
  const laptop = await links('Laptop', 'http://10.0.0.2:47812');
  const [before] = linkedIds(desk) as [string];
  for (let n = 0; n < 400 && !desk.mesh.online(before); n++) await settle(1); // the laptop dials by itself, no timer is fired; a slow PC needs longer
  assert.deepEqual([linkedIds(desk).length, desk.mesh.online(before)], [1, true]);

  // The update. Both have another own device beside them, so the person is asked, and says yes on both.
  const [here, there] = [open(t, root(t), { on: desk }), open(t, root(t), { on: laptop })];
  for (const app of [here, there]) {
    assert.equal((await app.get()).is, 'ask');
    await app.call('myId.first');
    assert.deepEqual([(await app.get()).is, (await app.get()).devices.length], ['in', 1]);
  }
  await settle();
  assert.deepEqual(desk.company.ids(), old);
  assert.deepEqual([linkedIds(desk), desk.mesh.online(before)], [[before], true]);

  // After it the old My ID still does what it did, and the person's own list does not hear of it.
  await links('Tower', 'http://10.0.0.3:47812');
  assert.equal(linkedIds(desk).length, 2);
  assert.ok(linkedIds(desk).includes(before));
  assert.equal((await here.get()).devices.length, 1);
});
