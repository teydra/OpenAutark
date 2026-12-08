// No floating bubble on a Wayland session (src/main/bubble-owner.ts runsOnWayland): the condition, and that desktop.ts asks it before
// every way to the bubble window (read from the source, no Electron here).
// Owns: these assertions only. Never: real windows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runsOnWayland } from '../../../src/main/bubble-owner.ts';

test('only Linux with Electron on Wayland counts; XWayland, X11, Windows and macOS keep the bubble', () => {
  assert.equal(runsOnWayland('linux', 'wayland'), true);
  assert.equal(runsOnWayland('linux', 'x11'), false, 'an X11 session, or --ozone-platform=x11 on a Wayland one');
  assert.equal(runsOnWayland('linux', ''), false);
  assert.equal(runsOnWayland('win32', ''), false);
  assert.equal(runsOnWayland('darwin', ''), false);
  assert.equal(runsOnWayland('win32', 'wayland'), false, 'a stray switch changes nothing there');
});

test('wiring: Electron\'s own switch decides; the one door to the bubble window stays shut and the page hears why', () => {
  const desktop = readFileSync(new URL('../../../src/main/desktop.ts', import.meta.url), 'utf8');
  assert.match(desktop, /platform = process\.platform, wayland = runsOnWayland\(platform, app\.commandLine\.getSwitchValue\('ozone-platform'\)\);/);
  assert.match(desktop, /function startFloat\(\): void \{[^\n]*\n\s*if \(testMode \|\| bubbleLock \|\| wayland\) return;/);
  // openFloat is named only inside startFloat and at its own definition: no other path makes the window
  const outside = desktop.split('\n').filter(line => /openFloat\b(?!Bar)/.test(line) && !/function openFloat\(|onOwn: openFloat|if \(!company\) openFloat\(\)/.test(line));
  assert.deepEqual(outside, []);
  assert.equal(desktop.match(/startFloatBar\(\{/g)?.length, 1);
  assert.match(desktop, /platform, noBubble: wayland,/);
  assert.match(desktop, /bubbleState: \(\) => \(\{ available: !!floatBar, out: !!floatBar\?\.bar\.shown, \.\.\.\(wayland \? \{ wayland \} : \{\}\) \}\)/);
});
