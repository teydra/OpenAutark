// Back on the phone against a real browser's history: the Android app's Back (window.autarkBack) retraces the screens the
// person was on, a link set from outside (location.hash) counts as a screen, and a link into a page just opened walks up
// and then lets the app go; a deleted chat is not behind Back, also in a browser, and a full history never swallows Back.
// The real router and back.ts in a phone-width page; made-up ids, no Android install.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
/** PhoneRoutes.opening: the script the Android app runs for a link its page has only just loaded for. */
const opening = new Function('route', `return ${/static String opening\(String route\) \{\s*return (.+);\s*\}/.exec(
  readFileSync(path.join(root, '../android/app/src/main/java/com/teydralab/autark/android/PhoneRoutes.java'), 'utf8'))[1]}`);
test('Back retraces the screens in a real history, then lets the app go', { timeout: 120_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: { contents: `
      import { formatRoute, go, leaveGone, navigate, route, showsChat, startRouter, thingGone } from './src/ui/lib/router.ts';
      import { readToken } from './src/ui/lib/rpc-token.ts';
      import { setChatArea } from './src/ui/lib/shell-state.ts';
      import { startBack } from './src/ui/pwa/back.ts';
      startRouter();
      startBack();
      window.token = readToken;
      window.go = go;
      window.removed = (id) => thingGone('chat', id);
      window.chats = () => navigate({ view: 'chats' });
      window.shown = () => formatRoute(route.value);
      window.gone = () => leaveGone({ view: 'tasks' }, showsChat('ch_a'));
      window.area = () => setChatArea('ch_a', true);
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'text' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' },
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());

  /** The app as the phone opens it: on its bare address. */
  async function opened(userAgent = 'AutarkAndroid/0.0.0-test', address = '') {
    const page = await browser.newPage({ viewport: { width: 412, height: 830 }, userAgent });
    await page.route('**/*', (request) => request.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto(`http://127.0.0.1/${address}`);
    await page.addScriptTag({ content: outputFiles[0].text });
    return page;
  }
  // the start screen's own entry keeps the bare address, which is the Tasks page
  const shows = (page, hash) => page.waitForFunction((at) => window.shown() === at && (location.hash === at || (at === '#/tasks' && location.hash === '')), hash, { timeout: 5000 });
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
  const length = await cold.evaluate(() => history.length);
  await cold.evaluate(opening('#/chat/ch_a'));
  await shows(cold, '#/chat/ch_a');
  assert.equal(await cold.evaluate(() => history.length), length, "the link takes the start address's place");
  await back(cold, '#/chats');
  await back(cold, '#/tasks');
  await atRoot(cold);

  // A notification tapped on the untouched start screen: Back returns to it.
  const start = await opened();
  await link(start, '#/chat/ch_a');
  await back(start, '#/tasks');
  await atRoot(start);

  // Signed in by a '#token=' address: the Tasks link on that start screen adds no screen and stays in the app.
  const signed = await opened('Mozilla/5.0 (Linux; Android 15) Mobile', '#token=test');
  await signed.evaluate(() => { window.token(); location.hash = '#/tasks'; });
  await signed.waitForFunction(() => location.hash === '' && window.shown() === '#/tasks', undefined, { timeout: 5000 });
  await atRoot(signed);
  await delay(500);
  assert.equal(await signed.evaluate(() => window.shown()), '#/tasks', 'still the app');

  // A deleted chat, told twice (the click and the company's update): in the app, and in a browser with a layer's entry open.
  for (const userAgent of ['AutarkAndroid/0.0.0-test', 'Mozilla/5.0 (Linux; Android 15) Mobile']) {
    const page = await opened(userAgent);
    await page.evaluate(() => { window.chats(); window.go.chat('ch_a'); });
    if (!userAgent.startsWith('Autark')) {
      await page.evaluate(() => window.area());
      await page.waitForFunction(() => history.state?.['autark-layer'] === true);
    }
    await page.evaluate(() => { window.gone(); window.gone(); });
    await shows(page, '#/tasks');
    await back(page, '#/chats');
    await back(page, '#/tasks');
  }

  // Back and browser Forward both skip a removed chat, each in its own direction.
  const web = await opened('Mozilla/5.0 (Linux; Android 15) Mobile');
  await web.evaluate(() => { window.chats(); window.go.chat('ch_a'); window.go.settings('devices'); window.removed('ch_a'); });
  await back(web, '#/chats');
  await web.evaluate(() => history.forward());
  await shows(web, '#/settings/devices');
  await back(web, '#/chats');
  await back(web, '#/tasks');

  // A browser keeps 50 entries: past them Back still walks up and then lets the app go.
  const full = await opened();
  await full.evaluate(() => { for (let i = 0; i < 60; i++) window.go.chat(`ch_${i}`); });
  await shows(full, '#/chat/ch_59');
  let presses = 0;
  for (let at = '#/chat/ch_59'; presses < 70; presses++) {
    if (!await full.evaluate(() => window.autarkBack())) break;
    await full.waitForFunction((before) => window.shown() !== before, at, { timeout: 5000 });
    at = await full.evaluate(() => window.shown());
  }
  assert.ok(presses < 60, `${presses} Backs`);
  await shows(full, '#/tasks');
});
