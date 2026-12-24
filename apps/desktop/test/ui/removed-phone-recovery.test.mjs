// Regression for the 4403 screen, with a real renderer and a stand-in Android shell (no PC or phone).
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('removed phone: the app says so; it names the company, adds it again, switches or deletes it', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { h, render } from 'preact';
      import { App } from './src/ui/App.tsx';
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
      startNativePort();
      startPhoneShell();
      render(h(App, {}), document.body);
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.3.26"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  const current = { id: 'demo', name: 'Demo Workshop', current: true };
  const page = await browser.newPage({ userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.26', viewport: { width: 360, height: 640 } });
  // Only serve the fixture; no PC traffic, no real pairings.
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1/');
  await page.addScriptTag({ content: outputFiles[0].text });
  const removed = page.getByRole('alert').filter({ hasText: 'This phone was removed from' });

  await page.evaluate((list) => {
    const { port1, port2 } = new MessageChannel();
    window.shellMessages = [];
    port1.onmessage = ({ data }) => window.shellMessages.push(JSON.parse(data));
    window.sendCompanies = (rows) => port1.postMessage({ t: 'companies', list: rows });
    window.postMessage('autark-port', location.origin, [port2]);
    window.sendCompanies(list);
    port1.postMessage({ t: 'status', connected: false });
    window.sayRemoved = () => port1.postMessage({ t: 'status', connected: false, removed: true });
  }, [current, { id: 'lab', name: 'Teydra Lab' }, { id: 'studio', name: 'Northlight Studio' }]);
  await page.waitForTimeout(500);
  assert.equal(await removed.count(), 0, 'no PC reached is not removed');
  await page.evaluate(() => window.sayRemoved()); // 2.1.199: the PC told the app that the company let this phone go
  await page.getByText('This phone was removed from Demo Workshop.', { exact: true }).waitFor({ timeout: 5000 });
  if (process.env.AUTARK_TEST_SHOTS) await page.screenshot({ path: path.join(process.env.AUTARK_TEST_SHOTS, 'removed-phone.png') });
  await removed.getByRole('group', { name: 'Switch to another company' }).waitFor({ timeout: 5000 });
  await removed.getByRole('button', { name: 'Teydra Lab', exact: true }).click({ timeout: 5000 });
  assert.equal(await removed.getByRole('button', { name: 'Northlight Studio', exact: true }).count(), 1);
  assert.equal(await removed.getByRole('button', { name: 'Demo Workshop', exact: true }).count(), 0);
  await removed.getByRole('button', { name: 'Add it again' }).click({ timeout: 5000 });
  await removed.getByRole('button', { name: 'Delete from this phone' }).click({ timeout: 5000 });
  await page.waitForFunction(() => window.shellMessages.some(({ t }) => t === 'forget'), undefined, { timeout: 5000 });
  assert.deepEqual(await page.evaluate(() => window.shellMessages.filter(({ t }) => ['switch', 'add', 'forget'].includes(t))), [
    { t: 'switch', id: 'lab' }, { t: 'add' }, { t: 'forget' },
  ]);

  await page.evaluate((row) => window.sendCompanies([row]), current);
  await removed.getByRole('button', { name: 'Teydra Lab', exact: true }).waitFor({ state: 'detached', timeout: 5000 });
  // With no other company: no switch group; adding it again (the app's own pairing) and taking it off the phone stay.
  assert.equal(await removed.getByRole('group', { name: 'Switch to another company' }).count(), 0);
  assert.equal(await removed.getByRole('button', { name: 'Add it again' }).isVisible(), true);
  assert.equal(await removed.getByRole('button', { name: 'Delete from this phone' }).isVisible(), true);
  assert.deepEqual(errors, [], 'no page errors');
});
