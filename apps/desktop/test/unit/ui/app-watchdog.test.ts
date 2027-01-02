// CPU watchdog for ```app frames: long-task busy time, heartbeat misses (only once armed),
// host lateness, pause/resume, one trip only, a longer heartbeat limit that keeps the long-task
// rule, at most two pings out while a frame is quiet; and the shared long-task fan-out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CpuWatchdog, WATCHDOG } from '../../../src/ui/blocks/app-watchdog.ts';
import type { TripReason } from '../../../src/ui/blocks/app-watchdog.ts';

/** Manual timers: `advance` runs due timers in order; `stall` moves time without running them. */
function fakeTimers() {
  let now = 0;
  let seq = 0;
  let queue: Array<{ id: number; at: number; fn: () => void }> = [];
  return {
    timers: {
      now: () => now,
      set: (fn: () => void, ms: number) => { const id = ++seq; queue.push({ id, at: now + ms, fn }); return id; },
      clear: (handle: unknown) => { queue = queue.filter((timer) => timer.id !== handle); },
    },
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        const next = queue[0];
        if (!next || next.at > target) break;
        queue.shift();
        now = Math.max(now, next.at);
        next.fn();
      }
      now = target;
    },
    stall(ms: number) { now += ms; },
    get pending() { return queue.length; },
    get now() { return now; },
  };
}

function setup() {
  const clock = fakeTimers();
  const pings: string[] = [];
  const trips: TripReason[] = [];
  const dog = new CpuWatchdog({ ping: (id) => pings.push(id), onTrip: (reason) => trips.push(reason), timers: clock.timers });
  return { clock, pings, trips, dog };
}

test('long tasks: more than 2 s busy within the window trips once', () => {
  const { dog, trips } = setup();
  dog.longTask(0, 900);
  dog.longTask(1000, 900);
  assert.deepEqual(trips, []);
  dog.longTask(2000, 300); // 2100 ms busy within 3 s
  assert.deepEqual(trips, ['long-tasks']);
  dog.longTask(2400, 3000);
  assert.deepEqual(trips, ['long-tasks'], 'only once');
  assert.equal(dog.isTripped, true);
});

test('heartbeat: answered pings keep the frame alive', () => {
  const { dog, clock, pings, trips } = setup();
  dog.start();
  assert.equal(pings.length, 1);
  for (let i = 0; i < 5; i++) {
    clock.advance(50);
    dog.alive();
    clock.advance(WATCHDOG.pingEveryMs);
  }
  assert.equal(pings.length, 6);
  assert.deepEqual(trips, []);
});

test('heartbeat: an armed frame that stops answering trips after 2 s with a second chance first', () => {
  const { dog, clock, pings, trips } = setup();
  dog.start();
  clock.advance(10);
  dog.alive(); // armed
  clock.advance(WATCHDOG.pingEveryMs); // next ping, never answered
  const before = pings.length;
  clock.advance(WATCHDOG.answerMs);
  assert.deepEqual(trips, []);
  assert.equal(pings.length, before + 1, 'pinged again before giving up');
  clock.advance(WATCHDOG.answerMs);
  assert.deepEqual(trips, ['heartbeat']);
  assert.equal(clock.pending, 0, 'no timers left after a trip');
});

test('heartbeat: a late host timer is the host being busy – measure again instead of tripping', () => {
  const { dog, clock, trips } = setup();
  dog.start();
  clock.advance(10);
  dog.alive();
  clock.advance(WATCHDOG.pingEveryMs); // ping out
  clock.stall(WATCHDOG.answerMs * 3); // host blocked: our check runs 2 s late
  clock.advance(0);
  assert.deepEqual(trips, []);
  clock.advance(100);
  dog.alive();
  assert.deepEqual(trips, []);
});
