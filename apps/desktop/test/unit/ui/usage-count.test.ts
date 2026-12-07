// 02.12.2026: the anonymous usage count has no switch any more. The settings key stays (old files load) and is marked unused,
// the first run's line says what goes out, and the Security page finds nothing to switch.
// Owns: these assertions. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI_WORDS } from '../../../src/ui/lib/ui-words.ts';
import { SECTIONS } from '../../../src/runtime/settings/schema.ts';

test('settings.json keeps section usage, key count, marked unused – old files still load', () => {
  const section = SECTIONS.find((item) => item.key === 'usage');
  assert.deepEqual(section?.keys.map((key) => [key.key, key.type]), [['count', 'boolean']]);
  assert.match(section?.keys[0].about ?? '', /^Unused since 02\.12\.2026/);
});

const USAGE_LINE = UI_WORDS['setup.usage'].en;

test('the first run\'s line says what goes out', () => {
  for (const word of ['hourly', 'platform', 'no ID', 'no version', 'no content', 'IP address']) assert.ok(USAGE_LINE.includes(word), word);
  assert.ok(!/switch|off/i.test(USAGE_LINE), 'no switch is promised');
});
