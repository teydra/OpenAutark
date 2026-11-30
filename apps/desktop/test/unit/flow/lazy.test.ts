// The one "start on demand, stop after a while without use" block (shared/flow/lazy.ts, Einfach-Runde 2 point 28): the
// "hold while busy" rule once – no stop while held or busy, the wait starting again at the last end – and one shared start.
// Manual timers. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idleStop, lazy } from '../../../src/shared/flow/lazy.ts';

function manualTimers() {
  let next = 0;
  const due = new Map<number, () => void>();
  return {
    timers: { set: (run: () => void) => { const id = ++next; due.set(id, run); return id; }, clear: (handle: unknown) => { due.delete(handle as number); } },
    fire: () => { const runs = [...due.values()]; due.clear(); for (const run of runs) run(); },
    armed: () => due.size,
  };
}

test('idleStop: no timer while held, the wait starts at the LAST end, a busy thing waits once more, a touch restarts it', () => {
  const t = manualTimers();
  let stops = 0;
  let busy = false;
  const idle = idleStop({ ms: 1000, timers: t.timers, stop: () => { stops++; }, busy: () => busy });
  idle.touch();
  const one = idle.hold();
  const two = idle.hold();
  assert.equal(t.armed(), 0, 'held: no wait');
  one();
  one(); // an end counts once
  assert.equal(t.armed(), 0, 'still held by the other');
  assert.equal(idle.busy, true);
  two();
  assert.equal(t.armed(), 1, 'the last end starts the wait');
  busy = true;
  t.fire();
  assert.equal(stops, 0, 'busy when the wait ran out: it waits once more');
  assert.equal(t.armed(), 1);
  busy = false;
  t.fire();
  assert.equal(stops, 1);
  idle.touch();
  idle.clear();
  assert.equal(t.armed(), 0);
});

test('lazy: concurrent get()s share one start, the idle stop ends it, the next get() starts afresh; a failed start leaves nothing', async () => {
  const t = manualTimers();
  let starts = 0;
  const stopped: number[] = [];
  let fail = false;
  const thing = lazy<number>({
    start: async () => { if (fail) throw new Error('no start'); return ++starts; },
    stop: (value) => { stopped.push(value); },
    idleMs: 1000, timers: t.timers,
  });
  const [a, b] = await Promise.all([thing.get(), thing.get()]);
  assert.deepEqual([a, b, starts], [1, 1, 1], 'one start for both');
  const end = thing.hold();
  t.fire();
  assert.deepEqual(stopped, [], 'held: never stopped');
  end();
  t.fire();
  await Promise.resolve();
  assert.deepEqual(stopped, [1]);
  assert.equal(thing.current(), undefined);
  assert.equal(await thing.get(), 2, 'started afresh');
  thing.ended(2); // it exited by itself
  assert.equal(thing.current(), undefined);
  assert.equal(t.armed(), 0, 'an ended thing has no wait');
  fail = true;
  await assert.rejects(thing.get(), /no start/);
  fail = false;
  assert.equal(await thing.get(), 3, 'a failed start is not remembered');
  await thing.stop();
  assert.deepEqual(stopped, [1, 3]);
});

test('lazy: a thing with requests in flight is kept past its idle time (busy), then stopped', async () => {
  const t = manualTimers();
  let inFlight = 1;
  const stopped: string[] = [];
  const helper = lazy<string>({ start: async () => 'helper', stop: (value) => { stopped.push(value); }, idleMs: 300_000, busy: () => inFlight > 0, timers: t.timers });
  await helper.get();
  t.fire();
  assert.deepEqual(stopped, [], 'a request waits: kept');
  inFlight = 0;
  t.fire();
  await Promise.resolve();
  assert.deepEqual(stopped, ['helper']);
});
