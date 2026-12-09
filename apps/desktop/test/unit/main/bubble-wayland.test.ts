// No floating bubble on a Wayland session (src/main/bubble-owner.ts runsOnWayland): the condition.
// Owns: these assertions only. Never: real windows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runsOnWayland } from '../../../src/main/bubble-owner.ts';

test('only Linux with Electron on Wayland counts; XWayland, X11, Windows and macOS keep the bubble', () => {
  assert.equal(runsOnWayland('linux', 'wayland'), true);
  assert.equal(runsOnWayland('linux', 'x11'), false, 'an X11 session, or --ozone-platform=x11 on a Wayland one');
  assert.equal(runsOnWayland('linux', ''), false);
  assert.equal(runsOnWayland('win32', ''), false);
  assert.equal(runsOnWayland('darwin', ''), false);
  assert.equal(runsOnWayland('win32', 'wayland'), false, 'a stray switch changes nothing there');
});
