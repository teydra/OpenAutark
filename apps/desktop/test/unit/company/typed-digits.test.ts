// Every digit of the typed code counts (remote/typed-code.ts compareTyped, join.ts wait): one wrong digit at any place is
// enough. The first four are compared by the device in the company, the last four by the new device. The four digits
// of a link that names the company are compared the same way (mitm.test.ts has the eight).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { World, acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { failure, pair, request, untouched } from './typed-pair.ts';

/** The code with another digit at place `n` only. */
const turned = (code: string, n: number): string => code.slice(0, n) + String((Number(code[n]) + 1) % 10) + code.slice(n + 1);
/** The link in a QR code: it names the company's key. */
const linkOf = (dev: Dev): string => codeLink(dev.company.ids().companyId!, dev.company.keys.pub()!);

for (const [length, codeOf] of [[8, (dev: Dev) => dev.company.ids().companyId!], [4, linkOf]] as const) {
  for (const n of [0, 1, 2, 3]) {
    test(`${length} digits, only digit ${n + 1} wrong: a wrong code, and the right one is taken after it`, async () => {
      const { at, fresh, ask } = await pair();
      const row = await ask(codeOf(at));
      const { code } = request(fresh);
      assert.equal(code.length, length);
      assert.throws(() => at.remote.decide(row.id, true, { code: turned(code, n) }), failure('forbidden', /2 tries left/));
      await settle();
      assert.deepEqual([request(fresh).status, linkedIds(at)], ['waiting', []]);
      at.remote.decide(row.id, true, { code });
      await settle(20);
      assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
    });
  }
}

for (const n of [4, 5, 6, 7]) {
  test(`8 digits, only digit ${n + 1} wrong: the same request accepts a correction and nothing is added before it`, async () => {
    const { at, fresh, ask } = await pair();
    const row = await ask();
    const { code } = request(fresh);
    await at.remote.decide(row.id, true, { code: turned(code, n) });
    await settle(20);
    assert.deepEqual([request(fresh).status, request(fresh).code], ['waiting', code]);
    assert.deepEqual(at.remote.state().incoming.map(({ id, left }) => [id, left]), [[row.id, 2]]);
    untouched(fresh);
    assert.deepEqual([linkedIds(at), at.notes], [[], []]);

    await at.remote.decide(row.id, true, { code });
    await settle(20);
    assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
    assert.deepEqual(linkedIds(at), [fresh.identity.deviceId]);
  });
}

test('a device in the middle of a link with the company\'s key: the new device\'s four digits are not taken for it', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  // Mallory got in once and was removed: it kept the company key, so it can answer for the company the link names
  const m = await world.add('Mallory', 'http://10.0.0.66:47812', { setUp: false });
  await world.ask(m, a.company.ids().companyId!, 'Mal');
  await acceptOn(a, a.remote.state().incoming[0]!.id);
  await settle(20);
  a.company.remove(m.company.selfKey);
  await settle(10);
  a.findable = false;
  a.remote.refresh();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, linkOf(a), 'Bea');
  assert.equal(request(b).fingerprint, m.mesh.list().find((row) => row.self)!.fingerprint, 'Beta talks to Mallory without knowing');
  assert.match(request(b).code, /^\d{4}$/);
  // Mallory asks Alpha itself, from a fresh key
  a.findable = true;
  a.remote.refresh();
  const relay = await world.add('Mallory2', 'http://10.0.0.67:47812', { setUp: false });
  await world.ask(relay, linkOf(a), 'Bea');
  const onA = a.remote.state().incoming[0]!;
  assert.ok(onA, 'Alpha shows a request');
  for (const said of [/2 tries left/, /1 try left/, /third wrong code/]) assert.throws(() => a.remote.decide(onA.id, true, { code: request(b).code }), failure('forbidden', said));
  await settle(20);
  assert.equal(request(relay).status, 'declined');
  assert.deepEqual([a.numbers.deviceByKey(relay.company.selfKey), linkedIds(a).includes(relay.identity.deviceId)], [undefined, false], 'nothing is stored');
  untouched(relay);
  untouched(b);
});
