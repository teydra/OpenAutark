// 10.12.2026: the anonymous usage count has one switch for all devices: settings.usage.count (Settings › General, "Count my use
// anonymously"). The Android app's copy follows it (ui/pwa/usage-sync.ts usageMoves). The first run's line says what goes out.
// Owns: these assertions. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COUNT_HINT, COUNT_LABEL, USAGE_LINE } from '../../../src/ui/settings/usage-count.ts';
import { appUsage, usageMoves } from '../../../src/ui/pwa/usage-sync.ts';
import { SECTIONS } from '../../../src/runtime/settings/schema.ts';

test('settings.json keeps section usage, key count, default on – the one value every device reads', () => {
  const section = SECTIONS.find((item) => item.key === 'usage');
  assert.deepEqual(section?.keys.map((key) => [key.key, key.type, key.default]), [['count', 'boolean', true]]);
  assert.match(section?.keys[0].about ?? '', /^Count my use anonymously/);
});

test('the switch is worded the same everywhere: label and one short hint', () => {
  assert.equal(COUNT_LABEL, 'Count my use anonymously');
  assert.ok(COUNT_HINT.length < 140 && COUNT_HINT.includes('all your devices'));
});

test('the first run\'s line says what goes out and where the switch is', () => {
  for (const word of ['hourly', 'platform', 'of the last 7 days', '1–7', 'no ID', 'no version', 'no content', 'IP address', 'Settings › General']) assert.ok(USAGE_LINE.includes(word), word);
});

test('the app follows the PC\'s value; a value the person set on the phone is written to the PC once', () => {
  assert.deepEqual(usageMoves({ on: true, pending: false }, true), {}, 'same value: nothing moves');
  assert.deepEqual(usageMoves({ on: true, pending: false }, false), { tell: false }, 'off on the PC (or another device): the phone follows');
  assert.deepEqual(usageMoves({ on: false, pending: false }, true), { tell: true }, 'on again on the PC: the phone follows');
  assert.deepEqual(usageMoves({ on: false, pending: true }, true), { setShared: false, tell: false }, 'an old or fresh "off" on the phone is carried over to the PC');
  assert.deepEqual(usageMoves({ on: true, pending: true }, false), { tell: false }, 'a pending "on" never overrides a shared "off"');
  assert.deepEqual(usageMoves({ on: true, pending: true }, true), { tell: true }, 'pending "on", PC on: only carried');
  assert.deepEqual(usageMoves({ on: false, pending: true }, false), { tell: false }, 'pending but equal: only carried');
});

test('an older Android app\'s usage message without a boolean pending is ignored (Felix #590 MUST)', () => {
  assert.equal(appUsage({ on: false }), undefined, 'no pending: the page tells that app nothing');
  assert.equal(appUsage({ on: true, pending: 'yes' }), undefined);
  assert.deepEqual(appUsage({ on: false, pending: true }), { on: false, pending: true });
});
