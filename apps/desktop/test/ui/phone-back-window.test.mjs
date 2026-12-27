// Back on the phone against a real browser's history: the Android app's Back (window.autarkBack) retraces the screens the
// person was on, a link set from outside (location.hash) counts as a screen, and a link into a page just opened walks up
// and then lets the app go. The real router and back.ts in a phone-width page; made-up ids, no Android install.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

test('Back retraces the screens in a real history, then lets the app go', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { formatRoute, go, navigate, route, startRouter } from './src/ui/lib/router.ts';
      import { startBack } from './src/ui/pwa/back.ts';
      startRouter();
      startBack();
      window.go = go;
      window.chats = () => navigate({ view: 'chats' });
      window.shown = () => formatRoute(route.value);
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());

  /** The app as the phone opens it: on its bare address. */
  async function opened() {
    const page = await browser.newPage({ viewport: { width: 412, height: 830 }, userAgent: 'AutarkAndroid/0.0.0-test' });
    await page.route('**/*', (request) => request.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto('http://127.0.0.1/');
    await page.addScriptTag({ content: outputFiles[0].text });
    return page;
  }
  const shows = (page, hash) => page.waitForFunction((at) => window.shown() === at && location.hash === at, hash, { timeout: 5000 });
  /** Presses Back and waits for the screen it shows. */
  async function back(page, hash) {
    assert.equal(await page.evaluate(() => window.autarkBack()), true, `Back to ${hash}`);
    await shows(page, hash);
  }
  const link = async (page, hash, expected = hash) => {
    await page.evaluate((value) => { location.hash = value; }, hash);
    await shows(page, expected);
  };
  const atRoot = async (page) => assert.equal(await page.evaluate(() => window.autarkBack()), false, 'nothing is left: the app goes to the background');

  const app = await opened();
  await app.evaluate(() => { window.chats(); window.go.chat('ch_a'); window.go.agent('ag_1'); window.go.context('ag_1'); window.go.settings('devices'); });
  await shows(app, '#/settings/devices');
  await link(app, '#/chat/ch_b'); // a tapped notification
  for (const hash of ['#/settings/devices', '#/team/ag_1/context', '#/team/ag_1', '#/chat/ch_a', '#/chats']) await back(app, hash);
  assert.equal(await app.evaluate(() => window.autarkBack()), true, 'the start screen is still behind');
  await app.waitForFunction(() => window.shown() === '#/tasks', undefined, { timeout: 5000 });
  await atRoot(app);

  // A link to the screen already shown adds no second Back.
  const same = await opened();
  await same.evaluate(() => { window.chats(); window.go.chat('ch_a'); });
  await link(same, '#/chat/ch_a?call=1', '#/chat/ch_a');
  await back(same, '#/chats');

  // Opened by a link, nothing behind it: up the hierarchy in place, then out.
  const cold = await opened();
  await link(cold, '#/chat/ch_a');
  await back(cold, '#/chats');
  await back(cold, '#/tasks');
  await atRoot(cold);
});
