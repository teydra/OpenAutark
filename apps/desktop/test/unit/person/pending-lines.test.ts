// Owns: what happens to peer setup already under way at the last receipt or the deadline.
// Never: uses a network or a device outside the test.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Departure } from '../../../src/runtime/person/departure.ts';
import { entryId } from '../../../src/runtime/person/line.ts';
import { Links, type Way } from '../../../src/runtime/person/links.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { until } from './homes.ts';
import { BEGIN, DAY, joins, pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

/** The laptop left and still owes the office its last list. The first way waits, the second keeps count. */
async function leaving(t: TestContext) {
  const laptop = await pc(t, 'Laptop');
  const office = await pc(t, 'Office');
  const { speaker, store } = laptop;
  await speaker.begin();
  assert.equal(await joins(office, laptop), 'in');
  const id = entryId(speaker.leave());
  const notes = new Notes(store.notes);
  notes.signed(id);
  const time = fakeTimers(BEGIN);
  const clock = { now: time.now };
  const dial = Promise.withResolvers<SocketLike>();
  const calls = { near: 0, stopped: 0, fallback: 0 };
  const way: Way = () => { calls.near++; return dial.promise; };
  way.stopOpening = () => { calls.stopped++; };
  const links = new Links({
    store, speaker, notes, clock, timers: time.timers,
    ways: [way, () => { calls.fallback++; return undefined; }],
    card: () => ({ name: 'Laptop', kind: 'pc' }), sign: (data) => fromB64url(speaker.sign(data)),
    changed: () => undefined, noted: () => undefined, others: () => undefined,
  });
  const departure = new Departure({ clock, timers: time.timers }, notes, () => { departure.stop(); links.stop(); });
  t.after(() => { links.stop(); departure.stop(); });
  assert.ok(departure.start(store.look()));
  links.reach();
  time.run(3_000); // whichever of the two would dial first
  assert.equal(calls.near, 1);
  function finish(how: 'receipt' | 'deadline') {
    if (how === 'receipt') {
      notes.change(({ knows }) => { knows[id] = [office.me]; });
      departure.check();
    } else {
      time.at = BEGIN + 30 * DAY;
      time.run(0);
    }
  }
  return { calls, dial, links, time, finish };
}

for (const end of ['receipt', 'deadline'] as const) {
  test(`at the ${end === 'receipt' ? 'last receipt' : 'deadline'} a pending incoming setup ends and a late dial never starts proof`, async (t) => {
    const { calls, dial, links, time, finish } = await leaving(t);
    const [incoming] = socketPair();
    const closed = t.mock.method(incoming, 'close');
    const accepted = links.answer(incoming, 'near', '127.0.0.2');
    assert.equal(closed.mock.callCount(), 0);
    finish(end);
    assert.ok(closed.mock.callCount() > 0, 'not left to the handshake timeout');
    const [late] = socketPair();
    const listens = t.mock.method(late, 'onMessage');
    const dropped = t.mock.method(late, 'close');
    dial.resolve(late);
    assert.equal(await accepted, false);
    await tick();
    assert.equal(listens.mock.callCount(), 0);
    assert.ok(dropped.mock.callCount() > 0);
    assert.deepEqual(calls, { near: 1, stopped: 1, fallback: 0 });
    assert.equal(time.waiting(), 0);
  });

  test(`at the ${end === 'receipt' ? 'last receipt' : 'deadline'} a dial waiting for proof closes without trying the next way`, async (t) => {
    const { calls, dial, time, finish } = await leaving(t);
    const [wire, other] = socketPair();
    let heard = false;
    other.onMessage(() => { heard = true; });
    const closed = t.mock.method(wire, 'close');
    dial.resolve(wire);
    await until('the opening hello', () => heard);
    assert.equal(closed.mock.callCount(), 0);
    finish(end);
    assert.ok(closed.mock.callCount() > 0);
    await tick();
    assert.deepEqual(calls, { near: 1, stopped: 1, fallback: 0 });
    assert.equal(time.waiting(), 0);
  });
}

test('a failed dial tries the next way only while there is still somebody to tell', async (t) => {
  for (const stopped of [false, true]) {
    const { calls, dial, finish } = await leaving(t);
    if (stopped) finish('receipt');
    dial.reject(new Error('offline'));
    await tick();
    assert.equal(calls.fallback, stopped ? 0 : 1);
  }
});
