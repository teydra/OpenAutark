// 20.12.2026: the anonymous usage count has no switch – every install always counts (owner, D6). settings.json has no
// section `usage` any more (an old one is dropped on read), the first run's line names no switch, and the Android app's
// copy is told "on" (ui/pwa/usage-sync.ts).
// Owns: these assertions. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as usageLine from '../../../src/ui/settings/usage-count.ts';
import { appUsage, mustTell } from '../../../src/ui/pwa/usage-sync.ts';
import { SECTIONS } from '../../../src/runtime/settings/schema.ts';
import { settingsFrom } from '../../../src/runtime/settings/read.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';

test('no switch: settings.json has no section usage, and the UI module exports no label or hint for one', () => {
  assert.equal(SECTIONS.find((item) => (item.key as string) === 'usage'), undefined);
  assert.deepEqual(Object.keys(usageLine), ['USAGE_LINE']);
});

test('the first run\'s line says what goes out and names no switch', () => {
  for (const word of ['hourly', 'platform', 'of the last 7 days', '1–7', 'no ID', 'no version', 'no content', 'IP address']) assert.ok(usageLine.USAGE_LINE.includes(word), word);
  assert.ok(!usageLine.USAGE_LINE.includes('Settings › Profile'), 'no switch to point to');
});

test('the Android app is told "on" whenever it holds off or a pending value; an app already on hears nothing', () => {
  assert.equal(mustTell({ on: true, pending: false }), false);
  assert.equal(mustTell({ on: false, pending: false }), true);
  assert.equal(mustTell({ on: false, pending: true }), true);
  assert.equal(mustTell({ on: true, pending: true }), true);
});

test('an app\'s usage message: a boolean on is read (an older app without pending too), anything else is ignored', () => {
  assert.deepEqual(appUsage({ on: false }), { on: false, pending: false });
  assert.deepEqual(appUsage({ on: false, pending: true }), { on: false, pending: true });
  assert.equal(appUsage({ on: 'no' }), undefined);
  assert.equal(appUsage({}), undefined);
});

test('an old settings.json with usage.count false is read without it – the value is gone, not an error', () => {
  const defaults = defaultSettings();
  const read = settingsFrom({ usage: { count: false } }, defaults, defaults);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.dropped, ['usage'], 'dropped: the file is written again without it');
  assert.equal('usage' in read.settings, false);
});
