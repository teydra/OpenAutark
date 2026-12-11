// 0.3.51 check (11.12.2026): a search typed in Settings still hid most pages the next time Settings opened. Leaving
// Settings clears it (SettingsNav.tsx leftSettings); moving between the phone's list and a page keeps it. A real renderer.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('Settings left: its search goes; still in Settings: it stays', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { h, render } from 'preact';
      import { route } from './src/ui/lib/router.ts';
      import { SettingsNav, settingsSearch } from './src/ui/settings/SettingsNav.tsx';
      const main = document.createElement('main');
      document.body.append(main);
      window.show = () => render(h(SettingsNav, {}), main);
      window.leave = (view) => { route.value = view === 'settings' ? { view: 'settings', section: 'models' } : { view }; render(null, main); };
      window.search = (text) => { if (text !== undefined) settingsSearch.value = text; return settingsSearch.value; };
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.3.52"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1/');
  await page.addScriptTag({ content: outputFiles[0].text });

  const shown = async () => { await page.evaluate(() => window.show()); await page.waitForTimeout(100); }; // its effects ran
  await shown();
  await page.evaluate(() => { window.search('another AI'); window.leave('settings'); });
  assert.equal(await page.evaluate(() => window.search()), 'another AI', 'the list went for a page of Settings: the search stays');

  await shown();
  await page.evaluate(() => window.leave('tasks'));
  assert.equal(await page.evaluate(() => window.search()), '', 'Settings left: the search is gone');
  assert.deepEqual(errors, []);
});
