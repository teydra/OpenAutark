import assert from 'node:assert/strict';
import test from 'node:test';
import type { PowerEvent } from '../../../src/shared/api/host-bridge.ts';
import { nudgesMeeting } from '../../../src/runtime/devices/connect-signals.ts';
import { createPowerWatch, jumped, JUMP_MS, WATCH_MS, type WatchClock } from '../../../src/runtime/host-node-power.ts';

/** A clock the test moves by hand; `tick` runs the watch's timer once. */
function fakeClock() {
  let wall = 1_000_000;
  let mono = 5_000;
  let timer: (() => void) | undefined;
  let timers = 0;
  const clock: WatchClock = {
    wall: () => wall,
    mono: () => mono,
    every: (fn, ms) => {
      assert.equal(ms, WATCH_MS);
      timer = fn; timers += 1;
      return () => { timer = undefined; };
    },
  };
  return {
    clock,
    /** Both clocks move by `ms` (wall by `wallMs` when given), then the timer fires. */
    tick(ms = WATCH_MS, wallMs = ms) { wall += wallMs; mono += ms; timer?.(); },
    running: () => timer !== undefined,
    timers: () => timers,
  };
}

test('the jump rule: a busy loop is no jump, a frozen process or a stepped clock is', () => {
  assert.equal(jumped(WATCH_MS, WATCH_MS), false);
  assert.equal(jumped(WATCH_MS + 20_000, WATCH_MS + 20_000), false, 'a 20 s late tick');
  assert.equal(jumped(WATCH_MS + JUMP_MS + 1, WATCH_MS), true, 'the wall clock ran on while the process was frozen');
  assert.equal(jumped(WATCH_MS + 600_000, WATCH_MS + 600_000), true, 'ten minutes paused');
  assert.equal(jumped(WATCH_MS - 3_600_000, WATCH_MS), true, 'the wall clock was set back an hour');
  assert.equal(jumped(WATCH_MS + 3_600_000, WATCH_MS), true, 'the wall clock was set forward an hour after a resume');
});

test('the watch says resume after a pause or a clock step, and nothing on normal ticks', () => {
  const fake = fakeClock();
  const watch = createPowerWatch(fake.clock);
  const seen: PowerEvent[] = [];
  const off = watch.onPower((event) => seen.push(event));
  assert.equal(fake.running(), true);
  for (let i = 0; i < 10; i += 1) fake.tick();
  assert.deepEqual(seen, []);
  fake.tick(WATCH_MS + 600_000); // the VM was paused for ten minutes, both clocks moved
  assert.deepEqual(seen, ['resume']);
  fake.tick();
  assert.deepEqual(seen, ['resume'], 'one resume per jump');
  fake.tick(WATCH_MS, WATCH_MS - 1_800_000); // NTP set the wall clock back 30 min
  assert.deepEqual(seen, ['resume', 'resume']);
  assert.equal(seen.every(nudgesMeeting), true, 'devices/connect.ts reconnects the meeting server on it');
  off();
});

test('the timer runs only while someone listens, and starts afresh', () => {
  const fake = fakeClock();
  const watch = createPowerWatch(fake.clock);
  const seen: PowerEvent[] = [];
  const first = watch.onPower((event) => seen.push(event));
  const second = watch.onPower(() => { throw new Error('one listener failing'); });
  assert.equal(fake.timers(), 1);
  first();
  assert.equal(fake.running(), true);
  second();
  assert.equal(fake.running(), false);
  // An hour without listeners is no jump for the next one: it measures from its own start.
  fake.tick(3_600_000);
  const again = watch.onPower((event) => seen.push(event));
  assert.equal(fake.timers(), 2);
  fake.tick();
  assert.deepEqual(seen, []);
  again();
});

test('resume() (SIGUSR2 from the SessionStart hook) reaches every listener at once, a failing one included', () => {
  const fake = fakeClock();
  const watch = createPowerWatch(fake.clock);
  const seen: string[] = [];
  watch.onPower(() => { throw new Error('boom'); });
  watch.onPower((event) => seen.push(`a:${event}`));
  watch.resume();
  assert.deepEqual(seen, ['a:resume']);
});
