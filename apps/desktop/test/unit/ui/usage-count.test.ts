// 20.12.2026: the anonymous usage count has no switch – every install always counts (owner, D6). settings.json has no
// section `usage` any more (an old one is dropped on read) and the first run's line names no switch. 21.12.2026: the
// Android app's switch is the phone's own (privacy page "No switch on a computer"): the page never tells it a value –
// 0.3.71/0.3.72 answered its 'off' with "on" (ui/pwa/usage-sync.ts, removed) – and shows only an app's own row.
// Owns: these assertions. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as usageLine from '../../../src/ui/settings/usage-count.ts';
import { readPhoneUsage } from '../../../src/ui/lib/phone-usage.ts';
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

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const file = path.join(dir, name);
  return statSync(file).isDirectory() ? sources(file) : /\.tsx?$/.test(name) ? [file] : [];
});

test('a phone\'s off stays off: no page code hands the Android app a usage value of the PC', () => {
  assert.equal(existsSync(path.join(UI, 'pwa/usage-sync.ts')), false, 'the 0.3.71 answer "on" to every off is gone');
  for (const file of sources(UI)) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /sendNative\([^)]*carried/, `${path.relative(UI, file)} sends no carried value`);
    for (const send of text.match(/sendNative\(\{ ?t: ?'usage'[^}]*\}/g) ?? []) {
      assert.ok(send === "sendNative({ t: 'usage' }" || send === "sendNative({ t: 'usage', on, set: true }", `only an ask or the person's tap: ${send}`);
    }
  }
  assert.doesNotMatch(readFileSync(path.join(UI, 'boot/desktop.ts'), 'utf8'), /watchUsageCount/);
});

test('Settings shows the phone\'s own switch only from an app that says it is its own; anything else is ignored', () => {
  assert.deepEqual(readPhoneUsage({ t: 'usage', on: false, own: true, title: 'Count my use anonymously', text: 'Covers only this phone.' }),
    { on: false, title: 'Count my use anonymously', text: 'Covers only this phone.' });
  assert.deepEqual(readPhoneUsage({ t: 'usage', on: true, own: true }), { on: true, title: 'Count my use anonymously', text: '' });
  assert.equal(readPhoneUsage({ t: 'usage', on: false, pending: true }), null, 'an app before 0.3.73: its switch was a copy of the PC\'s value');
  assert.equal(readPhoneUsage({ t: 'usage', on: 'no', own: true }), null);
  assert.equal(readPhoneUsage({}), null);
  const settings = readFileSync(path.join(UI, 'settings/GeneralPage.tsx'), 'utf8');
  assert.match(settings, /const usage = usePhoneUsage\(\);/);
  assert.match(settings, /\{usage && \(/);
  assert.match(settings, /onChange=\{\(on\) => \{ setPhoneUsage\(on\); \}\}/);
});

test('an old settings.json with usage.count false is read without it – the value is gone, not an error', () => {
  const defaults = defaultSettings();
  const read = settingsFrom({ usage: { count: false } }, defaults, defaults);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.dropped, ['usage'], 'dropped: the file is written again without it');
  assert.equal('usage' in read.settings, false);
});
