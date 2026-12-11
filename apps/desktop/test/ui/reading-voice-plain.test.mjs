// Task 24.1.77 (Sara's #349 phone finding): with no voice to pick (the phone's WebView has none) "Reading voice" is plain text
// "Default" with its hint whole – no drop-down, no "…"; with a voice on the device it stays a drop-down. A real renderer.
// SHOT=<file> keeps a screenshot (390 px wide, the phone, with the long hint).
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
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { ReadingVoiceRow } from './src/ui/settings/voice-words.tsx';
      settings.value = { voice: {}, profile: { language: 'en' } };
      window.showRow = () => render(null, document.body) || render(h('main', { id: 'settings-voice', style: 'padding:12px' }, h(ReadingVoiceRow, {})), document.body);
      startNativePort();
      window.showRow();
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.3.55"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  const run = async (voices, { phone = false, width = 360 } = {}) => {
    const page = await browser.newPage({ viewport: { width, height: 400 } });
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1/');
    await page.addInitScript((list) => { speechSynthesis.getVoices = () => list; }, voices);
    await page.evaluate((list) => { speechSynthesis.getVoices = () => list; }, voices);
    await page.addScriptTag({ content: outputFiles[0].text });
    if (phone) { // the Android app hands the page its port: phoneVoice() is true
      await page.evaluate(() => { const { port2 } = new MessageChannel(); window.postMessage('autark-port', location.origin, [port2]); });
      await page.waitForTimeout(200)
      await page.evaluate(() => window.showRow());
    }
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
  assert.deepEqual(none.errors, [], 'no page errors');

  // Sara's finding: the long phone hint at 390 px – whole, wrapped, never cut with "…"
  const phone = await run([], { phone: true, width: 390 });
  const long = phone.page.locator('.set-row-hint');
  await long.waitFor({ timeout: 5000 });
  assert.equal((await long.textContent()).trim(), 'No voice to pick here – the phone’s own voice follows Android’s text-to-speech settings');
  const longCut = await long.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || getComputedStyle(el).textOverflow === 'ellipsis' || getComputedStyle(el).whiteSpace === 'nowrap');
  assert.equal(longCut, false, 'the long phone hint is shown whole at 390 px');
  assert.equal(await phone.page.getByRole('combobox').count(), 0, 'no drop-down on the phone');
  if (process.env.SHOT) await phone.page.screenshot({ path: process.env.SHOT });
  assert.deepEqual(phone.errors, [], 'no page errors');

  const some = await run([{ name: 'Test voice', lang: 'en-US', voiceURI: 'test', default: false, localService: true }]);
  assert.equal(await some.page.getByRole('combobox', { name: 'Reading voice' }).count(), 1, 'a voice on the device: the drop-down stays');
  assert.deepEqual(some.errors, [], 'no page errors');
});
