// 9.1.2 (23.12.2026): on a phone the app's alarm wakes the runtime for its next work (cli.ts --attended, host.nextDue) – the clock
// tells each changed time once and at once, also while the file is still being written, and the alarm's tick does the due work
// although no timer of the runtime's ever went off.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeClock, type ClockDeps } from '../../../src/runtime/wakes/clock.ts';
import { NextDueFile } from '../../../src/runtime/wakes/next-due.ts';

const T0 = 1_800_000_000_000;

function sleeping() {
  const told: Array<number | null> = [];
  const written: string[] = [];
  const did: string[] = [];
  let now = T0;
  let due: number | undefined;
  let release: () => void = () => {};
  const file = new NextDueFile('nowhere', {
    io: { write: (_file, text) => new Promise((resolve) => { written.push(text.trim()); release = resolve; }), discardTemp: async () => {} },
    tell: (at) => { told.push(at); },
  });
  const clock = new RuntimeClock(
    { clock: { now: () => now }, wakes: { onChange: () => () => {}, dueAgents: () => [], dueBetween: () => [], nextDueAfter: () => undefined } } as unknown as ClockDeps,
    { timers: { set: () => 1, clear: () => {} }, nextDue: file }, // the processor stands still: no timer ever fires
  );
  clock.add({
    next: () => due,
    run: (at) => { if (due !== undefined && due <= at) { did.push(`ran ${at - T0}`); due = undefined; } },
    resumed: () => { did.push('resumed'); },
  });
  return {
    told, written, did, clock, file,
    set: (at: number | undefined) => { due = at; clock.arm(); },
    at: (time: number) => { now = time; },
    release: async () => { release(); await new Promise((resolve) => { setImmediate(resolve); }); },
  };
}

test('each changed time is told once, at once, and the file\'s writing holds nothing up', async () => {
  const phone = sleeping();
  phone.clock.start();
  assert.deepEqual(phone.told, [null], 'the first word also when nothing is due: an older alarm goes');
  phone.set(T0 + 900_000);
  phone.clock.arm();
  phone.set(T0 + 900_000.4);
  phone.set(T0 + 600_000);
  phone.set(undefined);
  phone.set(undefined);
  assert.deepEqual(phone.told, [null, T0 + 900_000, T0 + 600_000, null]);
  assert.equal(phone.written.length, 1, 'the first write is still running');
  await phone.release();
  await phone.release();
  const stopped = phone.clock.stop();
  await phone.release();
  await stopped;
  assert.equal(phone.told.length, 4, 'an end is no news about the work');
});

test('the alarm\'s tick does the due work though no timer fired, and not as a PC that just came back', () => {
  const phone = sleeping();
  phone.clock.start();
  phone.set(T0 + 900_000);
  phone.at(T0 + 900_000);
  phone.clock.tick();
  assert.deepEqual(phone.did, ['ran 900000'], 'without "resumed": a person\'s reminder would wait a minute more');
  assert.deepEqual(phone.told, [null, T0 + 900_000, null]);
});
