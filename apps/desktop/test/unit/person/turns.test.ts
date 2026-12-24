// One thing after the other (person/turns.ts): however much the person's devices say at once, half of the time belongs to the
// rest of Autark, and a device that says a lot makes only itself wait. The clock and the timers are the test's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAUSE_MS, Turns } from '../../../src/runtime/person/turns.ts';
import { fakeTimers } from './timers.ts';

test('the first at once, then one at a time, with a pause at least as long as the work', () => {
  const time = fakeTimers();
  const turns = new Turns(time.timers, time.now);
  const done: [string, number][] = [];
  const work = (name: string, ms: number) => () => { done.push([name, time.now()]); time.at += ms; };
  turns.add('a', work('quick', 1));
  assert.deepEqual(done, [['quick', 0]], 'before add() returns');
  turns.add('a', work('slow', 300));
  turns.add('a', work('last', 0));
  assert.equal(done.length, 1);
  time.run();
  assert.deepEqual(done, [['quick', 0], ['slow', 1 + PAUSE_MS], ['last', 1 + PAUSE_MS + 300 + 300]]);
});

test('the devices take turns: a hundred things of one make another wait for one of them', () => {
  const time = fakeTimers();
  const turns = new Turns(time.timers, time.now);
  const done: string[] = [];
  for (let i = 0; i < 100; i++) turns.add('loud', () => { done.push('loud'); });
  turns.add('quiet', () => { done.push('quiet'); });
  turns.add('other', () => { done.push('other'); });
  time.run();
  assert.ok(done.indexOf('quiet') <= 2 && done.indexOf('other') <= 3, done.slice(0, 6).join());
  assert.equal(done.length, 102, 'nothing is dropped');
});

test('work that adds work does not run inside itself, and an error ends nothing but its own thing', () => {
  const time = fakeTimers();
  const turns = new Turns(time.timers, time.now);
  const done: string[] = [];
  turns.add('a', () => { turns.add('b', () => { done.push('inner'); }); done.push('outer'); throw new Error('its own matter'); });
  assert.deepEqual(done, ['outer']);
  time.run();
  assert.deepEqual(done, ['outer', 'inner']);
});

test('a clock that jumps makes no pause longer than a second', () => {
  const time = fakeTimers();
  const turns = new Turns(time.timers, time.now);
  const done: number[] = [];
  turns.add('a', () => { time.at += 86_400_000; });
  turns.add('a', () => { done.push(time.now()); time.at -= 86_400_000; });
  turns.add('a', () => { done.push(time.now()); });
  time.run();
  assert.deepEqual(done, [86_400_000 + 1_000, 1_000 + PAUSE_MS]);
});

test('stopped: nothing runs after it, not what waits and not what comes', () => {
  const time = fakeTimers();
  const turns = new Turns(time.timers, time.now);
  const done: string[] = [];
  turns.add('a', () => { done.push('first'); });
  turns.add('a', () => { done.push('second'); });
  turns.stop();
  turns.add('a', () => { done.push('third'); });
  time.run();
  assert.deepEqual([done, time.waiting()], [['first'], 0]);
  const other = new Turns(time.timers, time.now);
  other.add('a', () => { other.stop(); });
  assert.equal(time.waiting(), 0, 'also when the work itself stopped it');
});
