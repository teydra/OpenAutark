// Exercise the Android WebView callback with the real router in a phone-width browser.
// Electron has no native callback; this synthetic test does not require an Android install.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('Android Back from Team details returns to the Settings directory', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { route, startRouter } from './src/ui/lib/router.ts';
      import { startBack } from './src/ui/pwa/back.ts';
      startRouter();
      startBack();
      window.currentRoute = () => route.value;
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 412, height: 830 }, userAgent: 'AutarkAndroid/0.0.0-test' });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('http://127.0.0.1/#/tasks');
  await page.addScriptTag({ content: outputFiles[0].text });

  const destination = { view: 'settings', section: 'team' };
  async function open(hash, expected) {
    await page.evaluate((value) => { location.hash = value; }, hash);
    await page.waitForFunction(([target, at]) => {
      const current = window.currentRoute();
      return location.hash === target && Object.keys(at).length === Object.keys(current).length
        && Object.entries(at).every(([key, value]) => current[key] === value);
    }, [hash, expected], { timeout: 5000 });
  }

  for (const link of ['#/team', '#/settings/agents', '#/team/person/new']) {
    await open('#/tasks', { view: 'tasks' });
    await open(link, destination);
  }
  for (const [link, current] of [
    ['#/team/ag_fixture', { view: 'team', agentId: 'ag_fixture' }],
    ['#/team/person/per_fixture', { view: 'team', personId: 'per_fixture' }],
  ]) {
    await open(link, current);
    assert.equal(await page.evaluate(() => window.autarkBack()), true);
    // Back walks the browser's history, so the screen before shows a moment later.
    await page.waitForFunction(() => {
      const shown = window.currentRoute();
      return shown.view === 'settings' && shown.section === 'team';
    }, undefined, { timeout: 5000 });
  }
});
