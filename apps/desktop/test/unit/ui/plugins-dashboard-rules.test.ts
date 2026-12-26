// The rules around a plugin's dashboard that need no window: its address, when its links may open, what its icon is, and the
// key a phone keeps its document under. What the person sees of it: plugins-dashboard.test.ts and test/ui/plugins-window.test.mjs.
// Owns: these assertions. Never: draws anything.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { shownDashboard } from '../../../src/shared/model/plugins.ts';
import { appAddress, formatRoute, parseRoute } from '../../../src/ui/lib/router.ts';
import { mayOpenLink } from '../../../src/ui/plugins/dashboard-link.ts';
import { frameKey } from '../../../src/ui/plugins/frame-key.ts';
import { DEFAULT_ICON, iconKind } from '../../../src/ui/plugins/icon-kind.ts';
import { clickedInFrame } from '../../../src/ui/workspace/frame-click.ts';

test('#/dashboard is an address of the app, also as a link on a page', () => {
  assert.deepEqual(parseRoute('#/dashboard'), { view: 'dashboard' });
  assert.equal(formatRoute({ view: 'dashboard' }), '#/dashboard');
  assert.deepEqual(appAddress('#/dashboard'), { view: 'dashboard' });
});

test('which dashboard shows: the chosen one while it can, else the oldest; none when the person switched it off', () => {
  const plugin = (id: string, more: Partial<PluginInfo> = {}): PluginInfo => (
    { id, title: id, path: id, dashboard: 'index.html', paused: false, internet: false, createdAt: 1, updatedAt: 1, ...more });
  const choice = (dashboard: string, showDashboard = true) => ({ dashboard, showDashboard, paused: [] });
  const list = [plugin('new', { createdAt: 9 }), plugin('old'), plugin('tool', { dashboard: undefined, createdAt: 0 })];
  assert.equal(shownDashboard(list, undefined)?.id, 'old', 'the first one shows without a setting');
  assert.equal(shownDashboard(list, choice('new'))?.id, 'new');
  assert.equal(shownDashboard([plugin('new', { paused: true }), plugin('old')], choice('new'))?.id, 'old', 'the chosen one is paused');
  assert.equal(shownDashboard(list, choice('gone'))?.id, 'old', 'the chosen one was removed');
  assert.equal(shownDashboard(list, choice('new', false)), undefined);
  assert.equal(shownDashboard([], undefined), undefined);
});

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

test('an icon is the picture from the folder, the app icon it names, or the default', () => {
  assert.deepEqual(iconKind('data:image/svg+xml;base64,PHN2Zy8+'), { picture: 'data:image/svg+xml;base64,PHN2Zy8+' });
  assert.deepEqual(iconKind('chart-bar'), { name: 'chart-bar' });
  for (const other of [undefined, '', '../secret', 'https://example.com/a.png', 'data:text/html,x', 'Chart Bar']) {
    assert.deepEqual(iconKind(other), { name: DEFAULT_ICON }, String(other));
  }
});

test("a phone's key for a dashboard is short, plain and another one for another folder", () => {
  const keys = ['garden', 'Mein Garten', 'Mein-Garten', 'Mein_Garten', 'мой сад', 'мой дом', 'x'.repeat(200), 'x'.repeat(201)].map(frameKey);
  for (const key of keys) assert.match(key, /^[\w.-]{1,80}$/);
  assert.equal(new Set(keys).size, keys.length);
});
