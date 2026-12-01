// Regression for the 4403 screen, with a real renderer and a stand-in Android shell (no PC or phone).
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('removed phone: switch or forget directly, and keep pairing with no other company', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { h, render } from 'preact';
      import { App } from './src/ui/App.tsx';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
      startNativePort();
      startPhoneShell();
      rpc.refused.value = 4403;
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
  await page.goto('http://127.0.0.1/');
  await page.addScriptTag({ content: outputFiles[0].text });
  const removed = page.getByRole('dialog', { name: 'This phone was removed.' });
  await removed.waitFor({ timeout: 5000 });

  await page.evaluate((list) => {
    const { port1, port2 } = new MessageChannel();
    window.shellMessages = [];
    port1.onmessage = ({ data }) => window.shellMessages.push(JSON.parse(data));
    window.sendCompanies = (rows) => port1.postMessage({ t: 'companies', list: rows });
    window.postMessage('autark-port', location.origin, [port2]);
    window.sendCompanies(list);
  }, [current, { id: 'lab', name: 'Teydra Lab' }, { id: 'studio', name: 'Northlight Studio' }]);
  await removed.getByRole('button', { name: 'Teydra Lab', exact: true }).click({ timeout: 5000 });
  assert.equal(await removed.getByRole('button', { name: 'Northlight Studio', exact: true }).count(), 1);
  assert.equal(await removed.getByRole('button', { name: 'Demo Workshop', exact: true }).count(), 0);
  await removed.getByRole('button', { name: 'Forget this company' }).click({ timeout: 5000 });
  await page.waitForFunction(() => window.shellMessages.some(({ t }) => t === 'forget'), undefined, { timeout: 5000 });
  assert.deepEqual(await page.evaluate(() => window.shellMessages.filter(({ t }) => t === 'switch' || t === 'forget')), [
    { t: 'switch', id: 'lab' }, { t: 'forget' },
  ]);

  await page.evaluate((row) => window.sendCompanies([row]), current);
  await removed.getByRole('button', { name: 'Teydra Lab', exact: true }).waitFor({ state: 'detached', timeout: 5000 });
  const code = removed.getByRole('textbox', { name: 'Code from the PC' });
  await code.fill('123456');
  assert.equal(await removed.getByRole('button', { name: 'Connect', exact: true }).isEnabled(), true);
  assert.equal(await removed.getByRole('button', { name: 'I was invited to an organisation' }).isVisible(), true);
  assert.equal(await removed.getByRole('button', { name: 'Forget this company' }).isVisible(), true);
});
