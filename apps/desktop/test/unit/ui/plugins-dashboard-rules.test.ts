// The rules around a plugin's dashboard that need no window: its address, when its links may open, what its icon is, and the
// key a phone keeps its document under. What the person sees of it: plugins-dashboard.test.ts and test/ui/plugins-window.test.mjs.
// Owns: these assertions. Never: draws anything.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appAddress, formatRoute, parseRoute } from '../../../src/ui/lib/router.ts';
import { mayOpenLink } from '../../../src/ui/plugins/dashboard-link.ts';
import { frameKey } from '../../../src/ui/plugins/frame-key.ts';
import { iconKind, letterOf } from '../../../src/ui/plugins/icon-kind.ts';
import { clickedInFrame } from '../../../src/ui/workspace/frame-click.ts';

test('a dashboard without internet opens a website only on a click; the app itself it always reaches', () => {
  const offline = { internet: false };
  assert.equal(mayOpenLink({ inApp: false, plugin: offline, clicked: false }), false, 'an address could carry out what it read');
  assert.equal(mayOpenLink({ inApp: false, plugin: offline, clicked: true }), true);
  assert.equal(mayOpenLink({ inApp: true, plugin: offline, clicked: false }), true);
  assert.equal(mayOpenLink({ inApp: false, plugin: { internet: true }, clicked: false }), true);
  assert.equal(mayOpenLink({ inApp: false, plugin: { internet: true, internetHeld: true }, clicked: false }), false, 'Secure mode holds the internet back');
});

test("only a click inside the frame counts, not the one that opened it", () => {
  assert.equal(clickedInFrame({ mark: { isActive: true }, windowActive: true, sinceOwnMs: 0 }), true);
  assert.equal(clickedInFrame({ mark: { isActive: false }, windowActive: true, sinceOwnMs: 300 }), false, 'the window was clicked, the frame was not');
  assert.equal(clickedInFrame({ mark: null, windowActive: true, sinceOwnMs: 60_000 }), false, 'a message of its own making has no mark');
  // a browser without marks: only when no click of the window's own can be meant
  assert.equal(clickedInFrame({ mark: undefined, windowActive: true, sinceOwnMs: 300 }), false);
  assert.equal(clickedInFrame({ mark: undefined, windowActive: true, sinceOwnMs: 60_000 }), true);
  assert.equal(clickedInFrame({ mark: undefined, windowActive: false, sinceOwnMs: 60_000 }), false);
});
