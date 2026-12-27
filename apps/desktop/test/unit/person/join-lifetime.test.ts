// A joining PC was let in and shut down before the list arrived. Restarting it uses the real record and lock.
// Owns: stop while a join resumes. Never: real network traffic or a real device.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { JoinRun } from '../../../src/runtime/person/join/run.ts';
import { ServerLine } from '../../../src/runtime/person/join/server-line.ts';
import { home, press, until } from './homes.ts';
import { BEGIN, letIn, pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

async function pending(t: TestContext) {
  const laptop = await home(t, 'Laptop', undefined);
  const office = await pc(t, 'Office');
  await office.speaker.begin();
  await laptop.pc.speak();
  const { key } = await letIn(laptop.pc, office);
  laptop.pc.speaker.release();
  const store = laptop.pc.store;
  const time = fakeTimers(BEGIN);
  const start = () => laptop.restart({ store, timers: time.timers, clock: { now: time.now } });
  const ready = t.mock.method(ServerLine.prototype, 'ready', async () => false);
  const find = t.mock.method(ServerLine.prototype, 'find', async () => undefined);
  const quiet = async (connections = 0) => {
    await laptop.pc.speak(); // another process can take it immediately
    laptop.pc.speaker.release();
    await settled();
    assert.equal(time.waiting(), 0);
    assert.equal(ready.mock.callCount(), connections);
    assert.equal(find.mock.callCount(), 0);
    assert.ok(!(await laptop.get()).joining);
    const { joining } = store.look();
    assert.ok(joining?.by && joining.key === key);
  };
  return { laptop, store, start, time, ready, quiet };
}

test('stop while the number is opening releases the key once; a fresh start continues the same join', async (t) => {
  const { laptop, store, start, time, ready, quiet } = await pending(t);
  const opens = t.mock.method(store, 'speak');
  const resume = JoinRun.prototype.resume;
  const starts = t.mock.method(JoinRun.prototype, 'resume', function (this: JoinRun, info: Parameters<JoinRun['resume']>[0]) {
    const opening = resume.call(this, info); // the first await is the number, with the lock already held
    laptop.stop();
    return opening;
  });
  await start();
  assert.equal(starts.mock.callCount(), 1);
  assert.equal(opens.mock.callCount(), 1);
  await quiet();
  starts.mock.restore();
  await start();
  laptop.service.joinCancel(press()); // the word already went out
  assert.ok((await laptop.get()).joining?.proved);
  assert.ok(await laptop.pc.store.speak() === 'busy');
  time.run(0);
  await settled();
  assert.equal(ready.mock.callCount(), 1);
  laptop.stop();
  await quiet(1);
});

test('a key opened by Try again as the service stops goes straight back to the next process', async (t) => {
  const { laptop, store, start, quiet } = await pending(t);
  await laptop.pc.speak(); // the background start has to wait for this other process
  await start();
  laptop.pc.speaker.release();
  const speak = store.speak.bind(store);
  let held = false;
  t.mock.method(store, 'speak', async (options?: Parameters<typeof speak>[0]) => {
    const speaker = await speak(options);
    held = typeof speaker !== 'string';
    laptop.stop();
    return speaker;
  });
  await laptop.service.joinAgain(press());
  assert.ok(held);
  await quiet();
});

test('stop ends an agent’s wait for the other process to hand over the key', async (t) => {
  const { laptop, store, start, time, quiet } = await pending(t);
  await laptop.pc.speak();
  await start();
  const opens = t.mock.method(store, 'speak');
  const again = laptop.service.joinAgain(press('Ida'));
  await until('the handover and the background retry', () => time.waiting() === 2);
  laptop.stop();
  laptop.pc.speaker.release();
  assert.equal(time.waiting(), 0);
  time.run(10_000);
  await again;
  assert.equal(opens.mock.callCount(), 1);
  await quiet();
});

test('stop after the first connection starts prevents a late ready from finding or scheduling another try', async (t) => {
  const { laptop, start, time, ready, quiet } = await pending(t);
  const waiting = Promise.withResolvers<boolean>();
  ready.mock.mockImplementation(() => waiting.promise);
  const stops = t.mock.method(ServerLine.prototype, 'stop');
  await start();
  time.run(0);
  await settled();
  assert.equal(ready.mock.callCount(), 1);
  laptop.stop();
  assert.equal(stops.mock.callCount(), 1);
  waiting.resolve(true);
  await quiet(1);
});
