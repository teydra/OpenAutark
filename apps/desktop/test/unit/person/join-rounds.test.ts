// When a device makes itself known to those that were off as it came in: soon, then ever more rarely, and never to anybody it has
// heard already.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ListAnswer } from '../../../src/runtime/person/join/list-ask.ts';
import { Introduce, ROUNDS } from '../../../src/runtime/person/join/introduce.ts';
import type { Found } from '../../../src/runtime/person/join/request.ts';
import { clockOf } from './join-rig.ts';
import { fakeTimers, type FakeTimers } from './timers.ts';

const MINUTE = 60_000;

/** Time passes, and what a round waits for comes in between. */
async function passes(time: FakeTimers, ms: number): Promise<void> {
  const end = time.now() + ms;
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  await settled();
  while (time.step(end)) await settled();
  time.at = end;
}

/** Rounds as they come: `answers` says what each device says when it is asked. */
function rounds({ unheard, here, answers = {} }: { unheard: string[]; here: () => string[][]; answers?: Record<string, ListAnswer['is'][]> }) {
  const time = fakeTimers(Date.UTC(2026, 11, 24));
  const began = time.now();
  const left = new Set(unheard);
  const at: number[] = [];
  const asked: string[] = [];
  const took: string[] = [];
  const introduce = new Introduce({
    clock: clockOf(time), timers: time.timers,
    unheard: () => [...left],
    find: async () => { at.push(time.now() - began); return here().map((pubs) => ({ person: { devices: pubs.map((pub) => ({ pub })) } }) as unknown as Found); },
    ask: async (_found, pub) => { asked.push(pub); return { is: answers[pub]?.shift() ?? 'silent' } as ListAnswer; },
    took: (pub) => { took.push(pub); left.delete(pub); introduce.look(); },
  });
  return { time, introduce, at, asked, took, left };
}

test('the rounds grow from half a minute to an hour and go on while somebody was never heard', async () => {
  const one = rounds({ unheard: ['a'], here: () => [] });
  one.introduce.look();
  one.introduce.look(); // the list changes often: that makes no second round
  await passes(one.time, 5 * 60 * MINUTE);
  const sums = ROUNDS.map((_, i) => ROUNDS.slice(0, i + 1).reduce((sum, ms) => sum + ms, 0));
  assert.deepEqual(one.at.slice(0, ROUNDS.length), sums);
  assert.equal(one.at[ROUNDS.length]! - sums.at(-1)!, 60 * MINUTE);
  assert.equal(one.at.length, ROUNDS.length + 2);
});

test('it asks only whom it never heard, each once, over the other way when one is silent, and ends with the last', async () => {
  const one = rounds({ unheard: ['a', 'b', 'c'], here: () => [['a', 'known'], ['a', 'b', 'stranger']], answers: { a: ['silent', 'list'], b: ['notice'] } });
  one.introduce.look();
  await passes(one.time, MINUTE / 2);
  assert.deepEqual(one.asked, ['a', 'a', 'b']);
  assert.deepEqual(one.took, ['a', 'b']);
  one.left.clear(); // the third was heard over its line
  await passes(one.time, 24 * 60 * MINUTE);
  assert.deepEqual(one.asked, ['a', 'a', 'b']);
  assert.equal(one.time.waiting(), 0);
  assert.equal(one.at.length, 1, 'the round that was set finds nobody left to ask, and none follows');
});

test('waking begins the rests anew, but never two rounds within a minute', async () => {
  const one = rounds({ unheard: ['a'], here: () => [] });
  one.introduce.look();
  await passes(one.time, 20 * MINUTE);
  const before = one.at.length;
  for (let i = 0; i < 50; i++) { one.introduce.wake(); await passes(one.time, 1_000); }
  assert.ok(one.at.length - before <= 1);
  await passes(one.time, 5 * MINUTE);
  for (let i = 1; i < one.at.length; i++) assert.ok(one.at[i]! - one.at[i - 1]! >= MINUTE, `round ${i}`);
  assert.ok(one.at.length - before >= 2, 'and it goes on');
  const count = one.at.length;
  for (let i = 0; i < 100; i++) { // right after each round it wakes
    const was = one.at.length;
    await passes(one.time, 5_000);
    if (one.at.length > was) one.introduce.wake();
  }
  assert.ok(one.at.length - count >= 5);
  for (let i = 1; i < one.at.length; i++) assert.ok(one.at[i]! - one.at[i - 1]! >= MINUTE, `round ${i}`);
});

test('stopped, it asks nobody any more, also in the middle of a round', async () => {
  const one = rounds({ unheard: ['a', 'b'], here: () => { one.introduce.stop(); return [['a', 'b']]; } });
  one.introduce.look();
  await passes(one.time, MINUTE);
  assert.deepEqual(one.asked, []);
  one.introduce.wake();
  one.introduce.look();
  await passes(one.time, 24 * 60 * MINUTE);
  assert.equal(one.at.length, 1);
  assert.equal(one.time.waiting(), 0);
});
