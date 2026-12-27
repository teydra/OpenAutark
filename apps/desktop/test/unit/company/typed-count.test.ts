// Three wrong codes are three for the request, whoever types them (remote/typed-code.ts compareTyped): the person at the
// window, an agent, another device of the company. And the device that takes a code keeps it to itself: neither the code of a
// declined request nor that of an accepted one stands in its log, its notices or its lists.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, acceptOn, linkedIds, settle } from './rig.ts';
import { failure, request, wrongFor } from './typed-pair.ts';

test('window, agent and another device share the three tries, and no code is written down', async () => {
  const log: unknown[] = [];
  const write = (message: string, data?: unknown) => { log.push([message, data]); };
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812', { trustAi: () => true, log: { debug: write, info: write, warn: write, error: write } });
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await settle();
  await world.ask(b, a.company.ids().myId!);
  await acceptOn(a, a.remote.state().incoming[0]!.id);
  await settle(20);
  assert.deepEqual(linkedIds(a), [b.identity.deviceId]);
  b.findable = false;
  b.remote.refresh();

  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, a.company.ids().companyId!, 'Cid');
  await settle();
  const { id } = a.remote.state().incoming[0]!;
  const lists: unknown[] = [a.remote.state(), b.remote.state()];
  const refused = request(c).code;
  assert.match(refused, /^\d{8}$/);
  const code = wrongFor(refused);
  assert.throws(() => a.remote.decide(id, true, { code }), failure('forbidden', /2 tries left/), 'the window');
  assert.throws(() => a.remote.decide(id, true, { code, byAgent: true }), failure('forbidden', /1 try left/), 'an agent');
  await assert.rejects(async () => b.remote.decide(id, true, { code }), failure('forbidden', 'That was the third wrong code, so Charlie was declined. Ask again there.'), 'another device');
  await settle(20);
  assert.equal(request(c).status, 'declined');
  assert.throws(() => a.remote.decide(id, true, { code: refused }), failure('not_found', /no longer open/));
  assert.deepEqual([a.remote.state().incoming, linkedIds(a)], [[], [b.identity.deviceId]]);

  const d = await world.add('Dora', 'http://10.0.0.4:47812', { setUp: false });
  await world.ask(d, a.company.ids().companyId!, 'Dan');
  await settle();
  const taken = request(d).code;
  lists.push(a.remote.state(), b.remote.state());
  await acceptOn(a, a.remote.state().incoming[0]!.id);
  await settle(20);
  assert.equal(request(d).status, 'accepted', request(d).reason);

  assert.ok(log.length > 0, 'the log was listened to');
  lists.push(a.remote.state(), b.remote.state());
  const written = JSON.stringify([log, lists, a.notes, a.shown, b.notes, b.shown]);
  // as a number or word of its own: four digits inside a key, an id or a date are chance
  const stands = (digits: string) => new RegExp(`(?<![\\w-])${digits}(?![\\w-])`).test(written);
  for (const shown of [refused, code, taken]) {
    assert.deepEqual([shown, shown.slice(0, 4), shown.slice(4)].filter(stands), [], 'no part of a code');
  }
});
