// Phone Settings: the list names no PC (order 14.12.2026); CEO 17.12.2026: the company's logo and name head the list, and
// the pages stand in groups – this user, this company, devices, this phone, your PC (19.12.2026: its settings are not the phone's). Companies are managed in the profile menu, not
// in Settings. A real renderer as the phone (no desktop bridge).
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('phone Settings: the company on top, its groups, no PC named by its name', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { h, render } from 'preact';
      import { settings, systemInfo } from './src/ui/lib/store.ts';
      import { session } from './src/ui/lib/session.ts';
      import { watchLayout } from './src/ui/lib/platform.ts';
      import { SettingsNav } from './src/ui/settings/SettingsNav.tsx';
      session.value = { kind: 'device', secure: true, allowedMethods: ['settings.update', 'calendar.sources'] }; // the owner's linked phone
      settings.value = { profile: { company: 'Side Shop' } };
      watchLayout(); // as main.tsx does: a phone's width
      window.pcIs = (deviceName) => { systemInfo.value = { deviceName }; };
      render(h('main', {}, h(SettingsNav, {})), document.body);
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

  await page.evaluate(() => window.pcIs('Office-PC'));
  const nav = page.getByRole('navigation', { name: 'Settings pages' });
  await nav.waitFor({ timeout: 5000 });
  await page.locator('.settings-company-name').getByText('Side Shop', { exact: true }).waitFor({ timeout: 5000 });
  assert.deepEqual(await page.locator('.settings-nav-group').allInnerTexts(), ['This user', 'This company', 'Devices', 'This phone', 'Your PC']);
  assert.doesNotMatch(await nav.innerText(), /Office-PC|Settings on PC/);
  assert.equal(await page.locator('#settings-companies').count(), 0, 'companies live in the profile menu');
  assert.deepEqual(errors, [], 'no page errors');
});
