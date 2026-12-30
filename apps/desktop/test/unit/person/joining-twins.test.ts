// One new device that asks both ways is one request for the person (devices/typed-twins.ts), at the desk of the old way (join/desk.ts).
// The old request names the new one, and everybody at the relays can read that name: so a stranger may send it too, before the
// honest request or after it. All it does is hide the request that carries it.
// Owns: these assertions only. Whole devices that ask both ways: joining-both.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bothOf, Twins } from '../../../src/runtime/devices/typed-twins.ts';
import { CODES } from '../../../src/runtime/person/join/words.ts';
import { asks, comes, deskOf, ended, guesses, holds, settled, types, type DeskRig } from './join-rig.ts';
import { pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const HONEST = bothOf({ q: 'the-honest-one', rk: 'its-key-at-the-relays' });
const names = { ask2: HONEST };

async function desk(t: TestContext): Promise<{ rig: DeskRig; twins: Twins }> {
  const time = fakeTimers(Date.UTC(2026, 11, 29));
  const one = await pc(t, 'laptop');
  await one.speaker.begin();
  let rig: DeskRig | undefined;
  const twins = new Twins(time.timers, () => rig?.desk.twins());
  rig = await deskOf(t, one, time, 'pc', undefined, twins);
  return { rig, twins };
}

test('a stranger names the honest request before it comes: he is not shown, does not ring and hears no answer to typed digits', async (t) => {
  const { rig, twins } = await desk(t);
  const stranger = await asks(rig, { digits: '11', more: names });
  await settled(rig);
  assert.equal(rig.desk.state(), undefined);
  twins.came(HONEST);
  rig.time.run(60_000); // long after the wait for the honest one
  assert.equal(rig.desk.state(), undefined);
  assert.deepEqual(await types(rig, '11'), { no: 'none' });
  assert.deepEqual([rig.seen, guesses(stranger)], [[], 0]);
  twins.ended(HONEST, true); // she let the honest one in
  assert.equal(await ended(stranger), CODES.unavailable);
  assert.equal(rig.pc.speaker.trusts(stranger.key), false);
});

test('a stranger names the honest request after it came: the same, and also when that one is refused', async (t) => {
  const { rig, twins } = await desk(t);
  twins.came(HONEST);
  const stranger = await asks(rig, { digits: '22', more: names });
  await settled(rig);
  assert.deepEqual(await types(rig, '22'), { no: 'none' });
  assert.deepEqual([rig.desk.state(), rig.seen, guesses(stranger)], [undefined, [], 0]);
  twins.ended(HONEST, true); // out of tries, or she said no: the old one does not step into its place
  assert.equal(await ended(stranger), CODES.unavailable);
  const again = await asks(rig, { digits: '22', more: names });
  assert.equal(await ended(again), CODES.unavailable);
  assert.deepEqual([rig.desk.state(), rig.seen], [undefined, []]);
});

test('requests that hide behind a name take no place of one that a person can see', async (t) => {
  const { rig, twins } = await desk(t);
  twins.came(HONEST);
  for (let i = 0; i < 6; i++) await asks(rig, { more: names });
  await settled(rig);
  const plain = await comes(await pc(t, 'phone'), rig, { digits: '33' });
  await holds(rig, 1);
  assert.deepEqual([rig.seen, rig.desk.state()?.full], [['ring'], undefined]);
  assert.ok('ok' in (await types(rig, '33', plain.in) as object));
  assert.equal(await plain.in, 'in');
});

test('no relay brings the new request: after its wait the old one is shown and rings, and its own two digits let it in', async (t) => {
  const { rig, twins } = await desk(t);
  const old = await comes(await pc(t, 'phone'), rig, { digits: '44', more: names });
  await settled(rig);
  assert.deepEqual([rig.desk.state(), twins.rang(HONEST)], [undefined, false]);
  rig.time.run(10_000);
  await holds(rig, 1);
  assert.deepEqual([rig.seen, twins.rang(HONEST)], [['ring'], true], 'the new one, if it still comes, makes no second sound');
  assert.ok('ok' in (await types(rig, '44', old.in) as object));
  assert.equal(await old.in, 'in');
});

test('the new request comes late and takes the place of the old one; when it falls silent, the old one can be answered again', async (t) => {
  const { rig, twins } = await desk(t);
  await asks(rig, { digits: '55', more: names });
  await settled(rig);
  rig.time.run(10_000);
  await holds(rig, 1);
  const before = rig.desk.entry.group;
  twins.came(HONEST);
  assert.equal(rig.desk.state(), undefined, 'one request for the person, not two');
  twins.ended(HONEST, false);
  assert.equal(rig.desk.state()?.count, 1);
  assert.notEqual(rig.desk.entry.group, before, 'what was typed for the other one is not for this one');
});
