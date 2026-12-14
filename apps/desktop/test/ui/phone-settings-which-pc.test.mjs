// Phone Settings: the list names no PC (order 14.12.2026), and General says in one line that companies are managed on the
// PC (no buttons there). A real renderer as the phone (no desktop bridge).
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('phone Settings: the list names no PC; the companies are one line without buttons', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { h, render } from 'preact';
      import { systemInfo } from './src/ui/lib/store.ts';
      import { CompaniesGroup } from './src/ui/settings/CompaniesGroup.tsx';
      import { SettingsNav } from './src/ui/settings/SettingsNav.tsx';
      window.pcIs = (deviceName) => { systemInfo.value = { deviceName }; };
      render(h('main', {}, h(SettingsNav, {}), h(CompaniesGroup, {})), document.body);
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.3.38"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1/');
  await page.addScriptTag({ content: outputFiles[0].text });

  const companies = page.locator('#settings-companies');
  await companies.getByText('Companies are managed on the PC', { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await companies.getByRole('button').count(), 0, 'no dead buttons');

  await page.evaluate(() => window.pcIs('Office-PC'));
  const nav = page.getByRole('navigation', { name: 'Settings pages' });
  await nav.waitFor({ timeout: 5000 });
  assert.doesNotMatch(await nav.innerText(), /Office-PC|Settings on PC/);
  assert.deepEqual(errors, [], 'no page errors');
});