// A plugin's dashboard in a browser on the real headless runtime: without plugins the plus stands above Tasks and explains, OK
// ends it; a folder with an index.html in <data>/plugins is an icon in the bar without a restart; its page reads through wf.rpc,
// keeps its state over a changed file and reaches no website by itself; phone width; light and dark. Then Settings › Plugins:
// a second one stands beside the first, each is switched out of the bar and back, paused, resumed, removed – on a runtime without
// a Recycle Bin, so the folder is kept in plugins/.removed – and a new folder of the removed name starts in the bar and not paused.
// Uses an installed Chrome or Edge through playwright-core (never downloads one), or AUTARK_TEST_CHROMIUM; skipped without.
// SCREENSHOTS=<folder> keeps the screenshots (360 and 1280 px).
// Owns: these user paths in a browser. Never: the app's own window (test/ui/plugins-window.test.mjs) or the phone app's frame.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const executablePath = process.env.AUTARK_TEST_CHROMIUM;
const channel = executablePath ? undefined : process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.SCREENSHOTS;

/** No helper line, no manifest, only a title: what somebody writes who knows nothing of plugins. */
const PAGE = (title, word, api) => `<title>${title}</title><style>body { color: var(--wf-fg); background: var(--wf-surface); margin: 16px; }</style>
<h1 id="word">${word}</h1>
<p>Colleagues: <b id="agents">?</b></p><p>State: <b id="state">?</b></p>
<p>By itself: <b id="alone">?</b></p><p>Fetched: <b id="fetched">?</b></p>
<script>
  const say = (id, text) => { document.getElementById(id).textContent = text; };
  wf.ready.then(async () => {
    await wf.open('${api}alone').then(() => say('alone', 'opened'), (error) => say('alone', error.message));
    say('fetched', await fetch('${api}fetched').then(() => 'answered', () => 'blocked'));
    say('agents', String((await wf.rpc('agents.list')).length));
    const before = await wf.state.get();
    say('state', JSON.stringify(before ?? null));
    await wf.state.set({ seen: (before?.seen ?? 0) + 1 });
    document.body.dataset.ready = '1';
  });
</script>`;

test('plugins in a browser: the plus, a folder as a dashboard, and Settings › Plugins', { timeout: 300_000, skip: !channel && !executablePath }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const rpc = runtime.client;
  const asked = [];
  const outside = createServer((request, response) => { asked.push(request.url); response.writeHead(200, { 'access-control-allow-origin': '*' }); response.end('from outside'); });
  await new Promise((resolve) => { outside.listen(0, '127.0.0.1', resolve); });
  t.after(() => outside.close());
  const api = `http://127.0.0.1:${outside.address().port}/`;
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });
  const plugins = path.join(runtime.dataDir, 'plugins');
  const put = async (id, html) => {
    await mkdir(path.join(plugins, id), { recursive: true });
    await writeFile(path.join(plugins, id, 'index.html'), html);
  };

  const errors = [];
  /** The interface at one size, connected, with the few things every step looks at. */
  const open = async (size) => {
    const phone = size.width < 600;
    // Density 1 on purpose: Chrome's emulation gives a sandboxed frame only 1/density of its size, which no real screen does.
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(ownPageUrl(runtime));
    await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')));
    await page.waitForSelector(phone ? '.mobile-shell' : '.shell');
    const frame = page.frameLocator('.plugin-view iframe');
    return {
      context, page, frame,
      view: page.locator('.plugin-view'),
      rail: (name) => page.locator('.rail-item').getByRole('button', { name, exact: true }),
      go: (hash) => page.evaluate((to) => { location.hash = to; }, hash),
      runs: async (word) => {
        await frame.locator('#word', { hasText: word }).waitFor();
        await frame.locator('body[data-ready="1"]').waitFor();
      },
      fits: async (where) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `nothing sticks out: ${where}`),
      shot: async (name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } },
    };
  };
  const until = async (what, holds) => {
    for (const end = Date.now() + 15_000; ;) {
      const now = await what();
      if (holds(now)) return;
      if (Date.now() > end) assert.fail(`still ${JSON.stringify(now)}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  };

  // ---- no plugin: the plus above Tasks explains; OK takes it away and says where plugins are
  const pc = await open({ width: 1280, height: 800 });
  const { page, rail, view, frame } = pc;
  await rail('Your own dashboard').waitFor();
  const [plus, tasks] = [await rail('Your own dashboard').boundingBox(), await rail('Tasks').boundingBox()];
  assert.ok(plus.y < tasks.y, 'above Tasks');
  await rail('Your own dashboard').click();
  await view.getByRole('heading', { name: 'Make Autark your own' }).waitFor();
  await view.getByRole('button', { name: /^Build one with AI/ }).waitFor();
  assert.equal(await view.getByRole('button', { name: /^Add a folder/ }).count(), 0, 'a browser has no folder dialog of that PC');
  await pc.shot('01-explanation');
  await view.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByText('You find plugins in Settings › Plugins').waitFor();
  await rail('Your own dashboard').waitFor({ state: 'detached' });

  // ---- a folder with an index.html is a dashboard, without a restart
  await put('garden', PAGE('Garden', 'First', api));
  await rail('Garden').click();
  await pc.runs('First');
  assert.match(await frame.locator('#agents').textContent(), /^\d+$/);
  assert.equal(await frame.locator('#state').textContent(), 'null');
  assert.match(await frame.locator('#alone').textContent(), /only right after the person clicked in it/);
  assert.equal(await frame.locator('#fetched').textContent(), 'blocked');
  assert.deepEqual(asked, [], 'nothing left the dashboard');
  assert.equal((await rpc.call('plugins.list'))[0].problem, undefined);
  await pc.fits('the dashboard');
  await pc.shot('02-dashboard-light');
  const background = () => frame.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor);
  const light = await background();
  await page.emulateMedia({ colorScheme: 'dark' });
  await until(background, (now) => now !== light);
  await pc.shot('03-dashboard-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- a changed file shows at once and the state stays
  await put('garden', PAGE('Garden', 'Second', api));
  await pc.runs('Second');
  assert.match(await frame.locator('#state').textContent(), /^\{"seen":\d+\}$/);

  // ---- phone width: the first tab, with its name under it
  const phone = await open({ width: 360, height: 780 });
  const tab = phone.page.locator('.tab-bar .tab').first();
  await tab.waitFor();
  assert.equal(await tab.locator('.tab-label').textContent(), 'Garden');
  await tab.click();
  await phone.runs('Second');
  await phone.fits('the dashboard on a phone');
  assert.equal(await phone.frame.locator('body').evaluate(() => innerWidth), 360, 'the dashboard has the whole width of the phone');
  await phone.shot('04-phone');

  // ---- a second one stands beside the first by itself; Settings › Plugins takes one out of the bar and pauses it
  await put('board', PAGE('Board', 'Board', api));
  await pc.go('#/settings/plugins');
  const settings = page.locator('#settings-plugins');
  const button = (name) => settings.getByRole('button', { name, exact: true });
  // by its whole title: "Board" could also stand in another row's words
  const row = (title) => settings.locator('.set-row').filter({ has: page.getByText(title, { exact: true }) });
  /** One item of the ⋯ in a plugin's row. */
  const choose = async (title, item) => { await button(`More for ${title}`).click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
  await rail('Board').waitFor();
  assert.equal(await rail('Garden').count(), 1, 'the first one stays');
  await button('Open Board').waitFor();
  assert.equal(await row('Board').getByText('Not in the bar').count(), 0);
  await pc.fits('Settings');
  await pc.shot('05-settings');
  await phone.go('#/settings/plugins');
  await phone.page.locator('#settings-plugins').getByText('Board', { exact: true }).waitFor();
  await phone.fits('Settings on a phone');
  await phone.shot('06-settings-phone');
  await phone.context.close();

  await choose('Garden', 'Take out of the bar');
  await rail('Garden').waitFor({ state: 'detached' });
  assert.equal(await rail('Board').count(), 1);
  await row('Garden').getByText('Not in the bar').waitFor();
  await choose('Board', 'Pause');
  await rail('Board').waitFor({ state: 'detached' });
  await row('Board').getByText('Paused').waitFor();
  assert.equal(await rail('Your own dashboard').count(), 0, 'an empty bar has no plus');
  await button('More for Board').click();
  await page.getByRole('menuitem', { name: 'Resume', exact: true }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: /the bar$/ }).count(), 0, 'what is paused cannot be put into the bar');
  await page.keyboard.press('Escape');
  await button('Resume Board').click();
  await rail('Board').waitFor();
  await choose('Garden', 'Show in the bar');
  await rail('Garden').waitFor();

  // ---- removed while it is out of the bar and paused: its folder is kept, and a new one of that name starts as any other
  await choose('Board', 'Take out of the bar');
  await rail('Board').waitFor({ state: 'detached' });
  await choose('Board', 'Pause');
  await row('Board').getByText('Paused').waitFor();
  await choose('Board', 'Remove');
  await settings.getByRole('alert').getByText(/^Remove Board\?/).waitFor();
  await pc.shot('07-remove');
  assert.ok(existsSync(path.join(plugins, 'board')), 'nothing before the answer');
  await button('Remove').click();
  await row('Board').waitFor({ state: 'detached' });
  assert.ok(!existsSync(path.join(plugins, 'board')));
  assert.ok(existsSync(path.join(plugins, '.removed', 'board', 'index.html')));
  const choice = (await rpc.call('settings.get')).plugins;
  assert.deepEqual(choice.paused, []);
  assert.ok(!JSON.stringify(choice.bars ?? {}).includes('board'), `no bar remembers it: ${JSON.stringify(choice)}`);
  await put('board', PAGE('Board', 'Board again', api));
  await rail('Board').waitFor();
  await button('Open Board').waitFor();
  assert.equal(await rail('Garden').count(), 1);

  assert.deepEqual(errors, []);
});
