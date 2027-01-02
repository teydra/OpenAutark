// Real Electron check of what a plugin asks the person for ("settings" in its plugin.json): while a town and a key are missing, the
// form stands where the dashboard would be and the plugin's program does not run; a wrong number is refused in the form; Save opens
// the dashboard, whose page has the values without the key and whose program has the key; what the program keeps reaches the open
// page; in Settings › Plugins a changed town starts the program again; a removed key brings the form back, at phone width too.
// Light and dark. A temp profile, the demo engine, a key made up for each run.
// Owns: these user paths. Never: touches the person's profile, or checks the rules of single fields (test/unit/plugins).

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PERSON_TOKEN = randomBytes(24).toString('hex'); // a test profile hands main the person token (main/runtime-link.ts personTokenOf)
const KEY = `made-up-${randomBytes(12).toString('hex')}`;

const MANIFEST = {
  title: 'Weather',
  settings: {
    town: 'string: your town',
    unit: { choices: ['C', 'F'], default: 'C', description: 'degrees in' },
    days: { type: 'integer', default: 3, description: 'days to show' },
    token: 'key: from your account at weather.example',
  },
};
const CODE = `export default (autark) => {
  const { town, token } = autark.settings;
  autark.method('check', () => ({ town, key: token.length }));
  autark.method('measure', () => autark.state.set({ degrees: 21 }));
};
`;
const PAGE = `<title>Weather</title><style>body { color: var(--wf-fg); background: var(--wf-surface); margin: 16px; }</style>
<h1 id="town">?</h1><p>Degrees: <b id="degrees">?</b></p><p>Program: <b id="program">?</b></p><p id="given"></p>
<button id="measure">Measure</button>
<script>
  const say = (id, text) => { document.getElementById(id).textContent = text; };
  document.getElementById('measure').onclick = () => wf.call('measure').catch((error) => say('degrees', error.message));
  wf.on('state', (state) => say('degrees', state.degrees));
  wf.ready.then(async () => {
    const given = await wf.settings();
    say('town', given.town);
    say('given', JSON.stringify(given));
    say('program', JSON.stringify(await wf.call('check')));
  }).catch((error) => say('program', error.message));
</script>`;

test('plugin settings: the form stands before the dashboard, and the key stays with the program', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-plugin-settings-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON_TOKEN, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 400); win.setContentSize(w, h); }, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `${name}.png`) }); };
  const go = (hash) => page.evaluate((to) => { location.hash = to; }, hash);
  const rail = page.locator('.rail-item').getByRole('button', { name: 'Weather', exact: true });
  const view = page.locator('.plugin-view');
  const frame = page.frameLocator('.plugin-view iframe');
  const form = page.getByRole('form', { name: 'Settings of Weather' });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  const plugin = async () => (await rpc.call('plugins.list')).find((one) => one.id === 'weather');
  const until = async (what, holds) => {
    for (let tries = 0; tries < 100; tries++) { if (holds(await what())) return; await page.waitForTimeout(150); }
    assert.fail(`still ${JSON.stringify(await what())}`);
  };
  const fitsWidth = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing sticks out');
  /** The dashboard is open, its page has the town and no key, and its program answers with both. */
  const opens = async (town) => {
    await frame.locator('#town', { hasText: town }).waitFor();
    await frame.locator('#program', { hasText: JSON.stringify({ town, key: KEY.length }) }).waitFor();
  };

  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 800);
  await page.waitForSelector('.shell');

  // ---- something is missing: the form is where the dashboard would be, and the program does not run
  const folder = path.join((await rpc.call('system.root')).path, 'plugins', 'weather');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'dashboard.html'), PAGE);
  await writeFile(path.join(folder, 'plugin.ts'), CODE);
  await writeFile(path.join(folder, 'plugin.json'), JSON.stringify(MANIFEST));
  await rail.waitFor();
  await until(plugin, (one) => one?.needs?.length === 2);
  await rail.click();
  await view.getByText('It needs this before its dashboard can open: your town, a key (from your account at weather.example)').waitFor();
  assert.equal(await view.locator('iframe').count(), 0, 'no dashboard beside the form');
  assert.equal(await form.getByText('Missing', { exact: true }).count(), 2);
  assert.equal(await save.isDisabled(), true, 'nothing to save yet');
  assert.notEqual((await plugin()).code.status, 'running');
  await shot('11-form-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('12-form-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- a wrong number is said at its field, nothing is saved and nothing typed is lost
  await form.getByLabel(/^Your town/).fill('Graz');
  await form.getByLabel(/^Days to show/).fill('three');
  await form.locator('input[type="password"]').fill(KEY);
  await save.click();
  await form.getByText('Enter a number', { exact: true }).waitFor();
  assert.equal((await plugin()).needs.length, 2, 'nothing was saved');
  assert.equal(await form.getByLabel(/^Your town/).inputValue(), 'Graz');
  await shot('13-form-wrong-number');

  // ---- saved: the dashboard opens by itself, without the key in its page
  await form.getByLabel(/^Days to show/).fill('5');
  await save.click();
  await opens('Graz');
  assert.deepEqual(JSON.parse(await frame.locator('#given').textContent()), { town: 'Graz', unit: 'C', days: 5 });
  assert.equal(await form.count(), 0);
  assert.ok(!(await page.content()).includes(KEY), 'the key is not in the window');
  assert.ok(!(await frame.locator('body').innerHTML()).includes(KEY), 'the key is not in the dashboard');
  assert.ok(!JSON.stringify(await rpc.call('plugins.settings', { id: 'weather' })).includes(KEY), 'the key is in no answer');

  // ---- what the program keeps reaches the open page
  await frame.locator('#measure').click();
  await frame.locator('#degrees', { hasText: '21' }).waitFor();
  await shot('14-dashboard');

  // ---- Settings › Plugins: the same form under its row; a new town starts the program again
  await go('#/settings/plugins');
  await page.getByRole('button', { name: 'More for Weather', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await form.waitFor();
  assert.equal(await form.locator('input[type="password"]').count(), 0, 'a saved key shows no field');
  await form.getByRole('button', { name: /^Replace: Key/ }).waitFor();
  await shot('15-settings-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('16-settings-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await form.getByLabel(/^Your town/).fill('Linz');
  await save.click();
  await form.getByRole('status').getByText('Saved', { exact: true }).waitFor();
  await rail.click();
  await opens('Linz');
  await frame.locator('#degrees').waitFor();

  // ---- the key is taken out: it leaves the catalog, and the form is back, on the phone's width too
  assert.equal((await rpc.call('secrets.list')).length, 1);
  await go('#/settings/plugins');
  await page.getByRole('button', { name: 'More for Weather', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await form.getByRole('button', { name: /^Remove: Key/ }).click(); // scrolled there: the picture shows the whole field
  await form.getByText('Remove this key? The plugin then waits until it has another one.').waitFor();
  await shot('17-remove-key');
  await form.getByRole('button', { name: /^Remove key: Key/ }).click();
  await until(plugin, (one) => one?.needs?.length === 1);
  assert.equal((await rpc.call('secrets.list')).length, 0);
  await page.getByText(/^Needs: /).waitFor();
  await shot('18-settings-missing');

  await size(400, 780);
  await page.waitForSelector('.mobile-shell');
  await fitsWidth();
  await shot('19-phone-settings');
  await go('#/tasks'); // Settings has no tabs under it
  const tab = page.locator('.tab-bar .tab').first();
  assert.equal(await tab.locator('.tab-label').textContent(), 'Weather');
  await tab.click();
  await view.getByText('It needs this before its dashboard can open: a key (from your account at weather.example)').waitFor();
  await fitsWidth();
  await shot('20-phone-form');
  await form.locator('input[type="password"]').fill(KEY);
  await save.click();
  await opens('Linz');
  await fitsWidth();
  await shot('21-phone-dashboard');

  assert.deepEqual(errors, []);
});
