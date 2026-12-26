// A device that left: the same deadline after a restart, after a wake, and while Autark keeps running.
// Real answers on both ways: heard.test.ts. The waits between tries: links.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { longOf, personNumberOf } from '../../../src/shared/person/index.ts';
import { ServerLine } from '../../../src/runtime/person/join/server-line.ts';
import { entryId } from '../../../src/runtime/person/line.ts';
import { PersonMeeting } from '../../../src/runtime/person/meeting.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { home, press } from './homes.ts';
import { firstHome, isIn, LIMITS, numberOf, online, quick, typed } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';
import { BEGIN, DAY, joins, letIn, pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const END = BEGIN + 30 * DAY;

/** Autark ended between the leaving and its note. Nobody is online, and the test keeps count of both ways. */
async function left(t: TestContext, count = 1) {
  const laptop = await home(t, 'Laptop', undefined);
  const time = fakeTimers(BEGIN);
  laptop.pc.now = time.now;
  await laptop.pc.speak();
  await laptop.pc.speaker.begin();
  const others: string[] = [];
  for (let n = 0; n < count; n++) {
    const other = await pc(t, 'Other');
    assert.equal(await joins(other, laptop.pc), 'in');
    others.push(other.me);
  }
  const id = entryId(laptop.pc.speaker.leave());
  laptop.pc.speaker.release();
  const store = laptop.pc.store;
  const notes = new Notes(store.notes);
  const opens = t.mock.method(store, 'speak');
  const ways = { near: 0, meeting: 0, wakes: 0 };
  t.mock.method(PersonMeeting.prototype, 'start', () => { ways.meeting++; });
  t.mock.method(PersonMeeting.prototype, 'stop', () => { ways.meeting--; });
  t.mock.method(PersonMeeting.prototype, 'nudge', () => { ways.wakes++; });
  const deps: Partial<MyIdDeps> = {
    store, clock: { now: time.now },
    timers: {
      set: (run, ms) => { assert.ok(ms <= 2_147_483_647, 'fits in one timer'); return time.timers.set(run, ms); },
      clear: time.timers.clear,
    },
    near: () => {
      ways.near++;
      return { way: () => undefined, places: () => [], refresh: () => { ways.wakes++; }, stop: () => { ways.near--; } };
    },
  };
  const quiet = async () => {
    assert.deepEqual([ways.near, ways.meeting, time.waiting()], [0, 0, 0]);
    await laptop.pc.speak(); // the lock is free
    laptop.pc.speaker.release();
  };
  return { laptop, others, notes, id, ways, opens, time, quiet, start: () => laptop.restart(deps) };
}

test('with nobody to tell it takes no lock and opens neither way', async (t) => {
  const { start, opens, quiet } = await left(t, 0);
  await start();
  await quiet();
  assert.equal(opens.mock.callCount(), 0);
});

test('one receipt leaves another to wait for; after the last one a restart has nothing to do', async (t) => {
  const { laptop, start, opens, quiet, ways, notes, id, others } = await left(t, 2);
  notes.change(({ knows }) => { knows[id] = others.slice(0, 1); });
  await start();
  assert.deepEqual([ways.near, ways.meeting], [1, 1]);
  assert.equal(await laptop.pc.store.speak(), 'busy');
  notes.change(({ knows }) => { knows[id] = others; });
  laptop.service.wake();
  await quiet();
  await start();
  await quiet();
  assert.equal(opens.mock.callCount(), 1);
});

test('without a wake the timers carry the leaving to its deadline and no further', async (t) => {
  const { start, ways, time, quiet } = await left(t);
  await start();
  for (let day = 1; day < 30; day++) {
    time.at = BEGIN + day * DAY;
    time.run(0);
    assert.deepEqual([ways.near, ways.meeting], [1, 1]);
  }
  time.at = END - 1;
  time.run(0);
  assert.deepEqual([ways.near, ways.meeting], [1, 1]);
  time.run(1);
  await quiet();
});

for (const wake of [false, true]) {
  test(`the thirtieth day ends both ways at the original deadline, even after ${wake ? 'a wake' : 'a restart'} one millisecond before it`, async (t) => {
    const { laptop, start, time, opens, ways, quiet } = await left(t);
    if (wake) await start();
    time.at = END - 1;
    if (wake) laptop.service.wake(); else await start();
    assert.deepEqual([ways.near, ways.meeting], [1, 1]);
    time.run(1);
    await quiet();
    await start();
    await quiet();
    assert.equal(opens.mock.callCount(), 1);
  });
}

test('waking past the deadline closes both ways before either is nudged', async (t) => {
  const { laptop, start, time, ways, quiet } = await left(t);
  await start();
  time.at = END;
  laptop.service.wake();
  await quiet();
  assert.equal(ways.wakes, 0);
});

for (const end of ['receipt', 'deadline']) {
  test(`the last ${end === 'receipt' ? 'receipt' : 'day'} leaves only the new request holding the lock until Cancel`, async (t) => {
    const { laptop, start, opens, quiet, ways, notes, id, others, time } = await left(t);
    const number = await personNumberOf(await longOf(laptop.pc.store.look().root!));
    const waiting = Promise.withResolvers<boolean>();
    const asks = t.mock.method(ServerLine.prototype, 'ready', () => waiting.promise);
    const stops = t.mock.method(ServerLine.prototype, 'stop');
    time.at = END - 1;
    await start();
    await laptop.service.join({ number }, {}, press());
    assert.equal(asks.mock.callCount(), 1);
    assert.deepEqual([ways.near, ways.meeting], [1, 1]);
    if (end === 'receipt') notes.change(({ knows }) => { knows[id] = others; });
    else time.at = END;
    laptop.service.wake();
    await laptop.service.start(); // after any turn the wake queued
    assert.deepEqual([ways.near, ways.meeting, ways.wakes], [0, 0, 0]);
    assert.equal(stops.mock.callCount(), 0);
    assert.ok(await laptop.pc.store.speak() === 'busy');
    assert.equal(opens.mock.callCount(), 1); // handed over, not opened again
    laptop.service.joinCancel(press());
    assert.equal(stops.mock.callCount(), 1);
    waiting.resolve(false);
    await quiet();
    laptop.service.wake();
    await laptop.service.start();
    await quiet();
    assert.equal(opens.mock.callCount(), 1);
    assert.equal(asks.mock.callCount(), 1);
  });
}

test('an old leaving does not stop a join whose list is still on the way', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const office = await home(t, 'Office', at, { timers: quick });
  const laptop = await home(t, 'Laptop', at, { timers: quick });
  const other = await pc(t, 'Other');
  laptop.pc.now = () => Date.now() - 31 * DAY;
  await laptop.pc.speak();
  await laptop.pc.speaker.begin();
  assert.equal(await joins(other, laptop.pc), 'in');
  laptop.pc.speaker.leave();
  laptop.pc.now = Date.now;
  await office.pc.speak();
  await office.pc.speaker.begin();
  const { key } = await letIn(laptop.pc, office.pc);
  office.pc.speaker.release();
  laptop.pc.speaker.release();
  await office.restart();
  await numberOf(office);
  await laptop.restart();
  await isIn(laptop);
  assert.ok(laptop.pc.me === key);
  await online(laptop, 'Office');
});

test('a device that left alone can join again', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', at);
  const laptop = await firstHome(t, 'Laptop', at);
  laptop.stop();
  await laptop.pc.speak();
  laptop.pc.speaker.leave();
  laptop.pc.speaker.release();
  await laptop.restart();
  await typed(laptop, office);
  await online(office, 'Laptop');
});
