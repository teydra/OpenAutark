// apps/android/tools/phonepc/emulator-list.mjs: a finger looking for a line of a list, as Android drew it on 1 Jan 2027.
// Owns: that the line is found wherever it stands. Never: a device, adb or a real list.

import test from 'node:test';
import assert from 'node:assert/strict';
import { scroller } from '../../../../android/tools/phonepc/emulator-list.mjs';

const LINES = ['Autark Control', 'Screen reader', 'Display', 'Magnification', 'Captions', 'Audio', 'Shortcuts', 'Timing'], SHOWN = 3;

/** How many looks it takes to see the line; `drawn`: from which look on the list stands there, an empty page before it. */
function looks(line: string, { drawn = 0, top = 0 } = {}): number {
  const further = scroller();
  for (let look = 0; look < 20; look++) {
    const seen = look < drawn ? ['Accessibility'] : LINES.slice(top, top + SHOWN);
    if (seen.includes(line)) return look + 1;
    // a swipe lands on the list even where the look came before it
    top = Math.min(LINES.length - SHOWN, Math.max(0, top + 2 * further(seen.join(' | '))));
  }
  return Infinity;
}

test('the top entry of a list that came after the first look is found, and not scrolled away', () => {
  assert.equal(looks('Autark Control', { drawn: 1 }), 2);
});

test('an entry that did go off at the top is found again: the search turns round at the end', () => {
  assert.ok(looks('Autark Control', { drawn: 3 }) < 20);
  assert.ok(looks('Autark Control', { top: 5 }) < 20);
});

test('an entry further down is still scrolled to, one more look than there are swipes', () => {
  assert.equal(looks('Timing'), 5);
});
