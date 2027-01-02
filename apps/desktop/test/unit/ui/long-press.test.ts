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

test('a finger that rests on a page that stays busy is a long press all the same', async () => {
  let held = 0;
  longPress(() => { held += 1; });
  for (let work = 0; work < 14 && !held; work += 1) { busy(200); await sleep(20); }
  assert.equal(held, 1);
});
