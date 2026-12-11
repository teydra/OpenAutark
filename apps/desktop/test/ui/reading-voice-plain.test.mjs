// Task 24.1.77 (Sara's #349 phone finding): with no voice to pick (the phone's WebView has none) "Reading voice" is plain text
// "Default" with its hint whole – no drop-down, no "…"; with a voice on the device it stays a drop-down. A real renderer.
// SHOT=<file> keeps a screenshot (360 px wide, the phone).
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('Reading voice: plain Default with the whole hint when nothing can be picked; a drop-down when a voice exists', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { h, render } from 'preact';
      import { settings } from './src/ui/lib/store.ts';
      import { ReadingVoiceRow } from './src/ui/settings/voice-words.tsx';
      settings.value = { voice: {}, profile: { language: 'en' } };
      render(h('main', { id: 'settings-voice', style: 'padding:12px' }, h(ReadingVoiceRow, {})), document.body);
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.3.55"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  const run = async (voices) => {
    const page = await browser.newPage({ viewport: { width: 360, height: 300 } });
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1/');
    await page.addInitScript((list) => { speechSynthesis.getVoices = () => list; }, voices);
    await page.evaluate((list) => { speechSynthesis.getVoices = () => list; }, voices);
    await page.addScriptTag({ content: outputFiles[0].text });
    await page.getByText('Reading voice', { exact: true }).first().waitFor({ timeout: 5000 });
    return { page, errors };
  };

  const none = await run([]);
  assert.equal(await none.page.getByRole('combobox').count(), 0, 'no drop-down when there is nothing to pick');
  await none.page.getByText('Default', { exact: true }).waitFor({ timeout: 5000 });
  const hint = none.page.locator('.set-row-hint');
  assert.match(await hint.textContent(), /^Reads replies aloud on this device$/);
  const cut = await hint.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || getComputedStyle(el).textOverflow === 'ellipsis');
  assert.equal(cut, false, 'the hint is never cut');
  if (process.env.SHOT) await none.page.screenshot({ path: process.env.SHOT });
  assert.deepEqual(none.errors, [], 'no page errors');

  const some = await run([{ name: 'Test voice', lang: 'en-US', voiceURI: 'test', default: false, localService: true }]);
  assert.equal(await some.page.getByRole('combobox', { name: 'Reading voice' }).count(), 1, 'a voice on the device: the drop-down stays');
  assert.deepEqual(some.errors, [], 'no page errors');
});
