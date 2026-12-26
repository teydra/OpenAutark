// Real Electron check of a plugin's dashboard: a company without plugins has the plus above Tasks and its explanation, OK ends it; a
// folder with an index.html in <data>/plugins is an icon in the bar without a restart and opens over the whole zone; it reads
// through wf.rpc, keeps its state over a changed file, reaches no website by itself – also right after the click that opened
// it – but on the person's click; its script error stands with the plugin and goes once it is mended; phone width; paused and
// removed while it is open; light and dark; its own code (plugin.ts) answers its page, and an error in it comes with its file and
// line. A temp profile, the demo engine.
// Owns: these user paths. Never: touches the person's profile, or checks Settings › Plugins.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** No helper line, no manifest, only a title: what somebody writes who knows nothing of plugins. */
const GARDEN = (word, api, more = '') => `<title>Garden</title><style>body { color: var(--wf-fg); background: var(--wf-surface); margin: 16px; }</style>
<h1 id="word">${word}</h1>
<p>Colleagues: <b id="agents">?</b></p><p>State: <b id="state">?</b></p>
<p>By itself: <b id="alone">?</b></p><p>Fetched: <b id="fetched">?</b></p>
<button id="site">Website</button>
<script>
  const say = (id, text) => { document.getElementById(id).textContent = text; };
  document.getElementById('site').onclick = () => wf.open('${api}clicked');
  wf.ready.then(async () => {
    await wf.open('${api}alone').then(() => say('alone', 'opened'), (error) => say('alone', error.message));
    say('fetched', await fetch('${api}fetched').then(() => 'answered', () => 'blocked'));
    say('agents', String((await wf.rpc('agents.list')).length));
    const before = await wf.state.get();
    say('state', JSON.stringify(before ?? null));
    await wf.state.set({ seen: (before?.seen ?? 0) + 1 });
    document.body.dataset.ready = '1';
  });
  ${more}
</script>`;

/** Its own code: one method that answers and one that breaks, in line 4. */
const CODE = `export default (autark) => {
  autark.method('sum', ({ a, b }: { a: number; b: number }) => a + b);
  autark.method('water', () => {
    throw new Error('The well is dry.');
  });
};
`;
/** What the page adds to ask it. */
const ASKS = `for (const id of ['sum', 'broken']) document.body.append(Object.assign(document.createElement('p'), { id }));
  wf.ready.then(() => wf.call('sum', { a: 2, b: 3 })).then((sum) => say('sum', String(sum)), (error) => say('sum', error.message));
  wf.ready.then(() => wf.call('water')).then(() => say('broken', 'answered'), (error) => say('broken', error.message));`;

test('plugins: the plus explains, a folder is a dashboard in the bar', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-plugins-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const asked = [];
  const outside = createServer((request, response) => { asked.push(request.url); response.writeHead(200, { 'access-control-allow-origin': '*' }); response.end('from outside'); });
  await new Promise((resolve) => { outside.listen(0, '127.0.0.1', resolve); });
  const api = `http://127.0.0.1:${outside.address().port}/`;
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    outside.close();
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => { if (!/nothingHere/.test(error.message)) errors.push(error.message); }); // the dashboard throws that one on purpose
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile); // the window can show before a fresh profile's runtime wrote it (lib/runtime-info.mjs)
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const garden = path.join((await rpc.call('system.root')).path, 'plugins', 'garden');

  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 400); win.setContentSize(w, h); }, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `${name}.png`) }); };
  const rail = (name) => page.locator('.rail-item').getByRole('button', { name, exact: true });
  const view = page.locator('.plugin-view');
  const frame = page.frameLocator('.plugin-view iframe');
  const runs = async (word) => {
    await frame.locator('#word', { hasText: word }).waitFor();
    await frame.locator('body[data-ready="1"]').waitFor();
  };
  const problem = async () => (await rpc.call('plugins.list'))[0]?.problem;
  const until = async (what, holds) => {
    for (let tries = 0; tries < 100; tries++) { if (holds(await what())) return; await page.waitForTimeout(150); }
    assert.fail(`still ${JSON.stringify(await what())}`);
  };

  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 800);
  await page.waitForSelector('.shell');

  // ---- no plugin: the plus stands above Tasks and explains; OK takes it away and says where plugins are
  await rail('Your own dashboard').waitFor();
  const [plus, tasks] = [await rail('Your own dashboard').boundingBox(), await rail('Tasks').boundingBox()];
  assert.ok(plus.y < tasks.y, 'above Tasks');
  await rail('Your own dashboard').click();
  await view.getByRole('heading', { name: 'Make Autark your own' }).waitFor();
  await view.getByRole('button', { name: /^Build one with AI/ }).waitFor();
  await view.getByRole('button', { name: /^Add a folder/ }).waitFor();
  await shot('01-explanation');
  await view.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByText('You find plugins in Settings › Plugins').waitFor();
  await rail('Your own dashboard').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => location.hash), '#/tasks');
  await shot('02-after-ok');

  // ---- later, without the plus, its address still shows the ways, and there is nothing to confirm
  await page.evaluate(() => { location.hash = '#/dashboard'; });
  await view.getByRole('button', { name: /^Build one with AI/ }).waitFor();
  assert.equal(await view.getByRole('button', { name: 'OK', exact: true }).count(), 0);
  await rail('Tasks').click();
  await view.waitFor({ state: 'detached' });

  // ---- a folder with an index.html is a dashboard, without a restart
  await mkdir(garden, { recursive: true });
  await writeFile(path.join(garden, 'index.html'), GARDEN('First', api));
  await rail('Garden').waitFor();
  await rail('Garden').click(); // from here the window itself counts as clicked for some seconds: the page's own link is held all the same
  await runs('First');
  assert.match(await frame.locator('#agents').textContent(), /^\d+$/);
  assert.equal(await frame.locator('#state').textContent(), 'null');
  assert.match(await frame.locator('#alone').textContent(), /only right after the person clicked in it/);
  assert.equal(await frame.locator('#fetched').textContent(), 'blocked');
  assert.deepEqual(asked, [], 'nothing left the dashboard');
  const [zone, drawn] = [await view.boundingBox(), await page.locator('.plugin-view iframe').boundingBox()];
  assert.ok(Math.abs(zone.width - drawn.width) < 2 && Math.abs(zone.height - drawn.height) < 2, 'it fills the zone');
  const fontOf = (element) => getComputedStyle(element).fontFamily;
  const font = await page.locator('body').evaluate(fontOf);
  for (const part of ['#word', '#site']) assert.equal(await frame.locator(part).evaluate(fontOf), font, 'the page names no font, so it has the app\'s');
  await shot('03-dashboard-light');
  const background = () => frame.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor);
  const light = await background();
  await page.emulateMedia({ colorScheme: 'dark' });
  await until(background, (now) => now !== light);
  await shot('04-dashboard-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- the person's click opens the website
  await frame.locator('#site').click();
  await until(async () => asked, (urls) => urls.includes('/clicked'));
  assert.equal(asked.includes('/alone'), false);
  await shot('05-website');

  // ---- a changed file shows at once and the state stays; its script error stands with the plugin until it is mended
  await writeFile(path.join(garden, 'index.html'), GARDEN('Second', api, 'setTimeout(() => nothingHere(), 100);'));
  await runs('Second');
  assert.match(await frame.locator('#state').textContent(), /^\{"seen":\d+\}$/);
  await until(problem, (text) => /nothingHere is not defined/.test(text ?? ''));
  await writeFile(path.join(garden, 'index.html'), GARDEN('Third', api));
  await runs('Third');
  await until(problem, (text) => !text);
  assert.equal(await frame.locator('#word').textContent(), 'Third', 'taking the error back leaves it standing');

  // ---- a plugin.ts beside it: the page calls its methods (a fresh company is in Trust AI, so the code runs at once)
  await writeFile(path.join(garden, 'plugin.ts'), CODE);
  await until(async () => (await rpc.call('plugins.list'))[0]?.code?.status, (status) => status === 'running' || status === 'resting');
  await writeFile(path.join(garden, 'index.html'), GARDEN('Fourth', api, ASKS));
  await runs('Fourth');
  await frame.locator('#sum', { hasText: '5' }).waitFor();
  await frame.locator('#broken', { hasText: 'plugin.ts, line 4: The well is dry.' }).waitFor();
  assert.equal(await problem(), undefined, 'an error the page caught is no problem of the plugin');
  await shot('05b-own-code');
  await writeFile(path.join(garden, 'index.html'), GARDEN('Third', api));
  await runs('Third');

  // ---- phone width: the first tab, without a word under it
  await size(400, 780);
  await page.waitForSelector('.mobile-shell');
  const tab = page.locator('.tab-bar .tab').first();
  assert.equal(await tab.getAttribute('aria-label'), 'Garden');
  assert.equal(await tab.locator('.tab-label').count(), 0);
  await tab.click();
  await runs('Third');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing sticks out');
  await shot('06-phone');
  await size(1280, 800);
  await page.waitForSelector('.shell');

  // ---- paused while it is open: the ways, with the one that brings it back; removed: no icon, no error
  await runs('Third');
  await rpc.call('settings.update', { plugins: { paused: ['garden'] } });
  await view.getByRole('button', { name: /^Show Garden/ }).waitFor();
  await rail('Garden').waitFor({ state: 'detached' });
  await shot('07-paused');
  await view.getByRole('button', { name: /^Show Garden/ }).click();
  await runs('Third');
  await rm(garden, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await view.getByRole('heading', { name: 'Make Autark your own' }).waitFor();
  await rail('Garden').waitFor({ state: 'detached' });
  assert.equal(await view.getByRole('alert').count(), 0);
  await shot('08-removed');

  assert.deepEqual(errors, []);
});
