// 23.12.2026: a short tap on Send opened its long-press menu when the page was busy, and the message stayed unsent.
// The first three tests take real time and a really busy thread: a mocked clock would decide itself what comes first, a late timer or the waiting "up".
// Owns: these assertions only. Never: renders a DOM; what the menu does with a long press is context-menu.tsx's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { LONG_PRESS_MS, longPress } from '../../../src/ui/lib/long-press.ts';

/** The page works and hears nothing for that long. */
const busy = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until); };

test('a finger that lifted while the page was busy made a tap, whichever the page hears first', async () => {
  let held = 0;
  const up = longPress(() => { held += 1; });
  busy(LONG_PRESS_MS + 200);
  await sleep(20); // the late timer has its turn, and only then comes the "up" that waited outside
  up();
  await sleep(250);
  assert.equal(held, 0);
});

test('busy again in the last part of the time: still a tap', async () => {
  let held = 0;
  const up = longPress(() => { held += 1; });
  busy(LONG_PRESS_MS);
  await sleep(20); // the last part has begun
  busy(200);
  await sleep(20); // and ran out while the page worked: only now the "up" comes in
  up();
  await sleep(250);
  assert.equal(held, 0);
});

test('a finger that rests on a page that stays busy is a long press all the same', async () => {
  let held = 0;
  longPress(() => { held += 1; });
  for (let work = 0; work < 14 && !held; work += 1) { busy(200); await sleep(20); }
  assert.equal(held, 1);
});

// The two below ask only for the time itself, so their clock is the mock's: on a machine that stalls, a real one would come too late.
test('a finger that rests is a long press, once, and not before its time', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let held = 0;
  longPress(() => { held += 1; });
  t.mock.timers.tick(LONG_PRESS_MS - 100); // two steps: a timer set inside a tick counts from the tick's end
  t.mock.timers.tick(99);
  assert.equal(held, 0);
  t.mock.timers.tick(1);
  assert.equal(held, 1);
  t.mock.timers.tick(2 * LONG_PRESS_MS);
  assert.equal(held, 1);
});

test('a finger that lifts in either part of the time ends it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let held = 0;
  const early = longPress(() => { held += 1; }), late = longPress(() => { held += 1; });
  t.mock.timers.tick(60);
  early();
  t.mock.timers.tick(LONG_PRESS_MS - 100 - 60);
  t.mock.timers.tick(99);
  late();
  t.mock.timers.tick(2 * LONG_PRESS_MS);
  assert.equal(held, 0);
});
