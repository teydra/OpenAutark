// Electron window check of plugins on other devices (2.1.282, Settings › Plugins), with the demo engine in an isolated profile, a
// second headless runtime ("Laptop") on this machine linked as the same person's PC, and a small store on this machine:
//   * the question before an install offers this device, chosen devices and all of mine, and a plain Install is this device alone;
//   * installed on both: the same files lie on Laptop's disk, and Laptop's page shows it as running;
//   * Laptop is off: an order for all of mine waits for it, and Laptop does it by itself once it is back;
//   * Laptop's bar gets another choice and another order than the one here: its own settings hold that, and the one here stays;
//   * a plugin for phones says so before the yes, and no PC's bar offers it;
//   * Laptop in Secure mode: the order waits for a yes there, and nothing is installed before it;
//   * Laptop is off: installed for all of mine and then paused everywhere, it comes to Laptop paused;
//   * removed on Laptop: gone there, still here;
//   * a name given to Laptop here is its name on Laptop too;
//   * the page stays with Laptop when the window gets narrow; Laptop's page light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// The two are linked over this machine's LAN address (skipped without any); discovery stays on loopback.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, connectYes, phoneClient, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { pluginShop } from './lib/plugin-shop.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const dashboard = (title, about, more = {}) => ({
  title, about,
  files: {
    'plugin.json': JSON.stringify({ title, about, ...more }, null, 2),
    'index.html': `<!doctype html><title>${title}</title><h1>${title}</h1>`,
    'README.md': `# ${title}\n\n${about}\n`,
  },
});
const PLUGINS = {
  'mila.garden': dashboard('Garden', 'What to water and what to harvest this week.'),
  'mila.recipes': dashboard('Recipes', 'What you can cook with what is at home.'),
  'mila.steps': dashboard('Steps', 'How far you walked today.', { devices: 'phone' }),
  'mila.reading': dashboard('Reading', 'The books you read, and the page you are on.'),
  'mila.tides': dashboard('Tides', 'High and low water where you are.'),
};

async function until(read, ok, what, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 1200)}`);
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
}

test('Settings › Plugins: installed, arranged and removed on another PC, also while it is off', { timeout: 900_000 }, async (t) => {
  const profile = await realpath(await mkdtemp(path.join(os.tmpdir(), 'workforce-plugins-devices-')));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const laptopData = await realpath(await mkdtemp(path.join(os.tmpdir(), 'workforce-plugins-laptop-')));
  const shop = await pluginShop(PLUGINS);
  const startLaptop = () => startRuntime({ dataDir: laptopData, keepData: true, env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.8,127.0.0.7', WORKFORCE_TEST_PLUGIN_STORE: shop.base } });

  let laptop;
  let app;
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await laptop?.stop();
    await app?.close().catch(() => undefined);
    shop.close();
    await rm(laptopData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  laptop = await startLaptop();
  app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_PLUGIN_STORE: shop.base }, { discovery: '127.0.0.7,127.0.0.8' }),
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 900);
  await page.emulateMedia({ colorScheme: 'light' });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  // The person has written to their Manager before: one nobody ever wrote to is retired when two PCs join (sync/apply.ts retireSeed).
  const manager = (await rpc.call('agents.list')).find((agent) => !agent.archivedAt && (agent.template === 'manager' || agent.role === 'Personal manager'));
  const chat = await rpc.call('chats.create', { title: 'Plugins', agentIds: [manager.id] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Good morning' });
  await until(() => rpc.call('messages.list', { conversationId: chat.id }), (list) => list.some((message) => message.authorKind === 'agent' && message.state === 'final'), 'the answer');

  // Linked as one person's PCs, each with a name of its own.
  const peer = await until(() => rpc.call('remote.state').then(() => rpc.call('system.info')).then((system) => system.peer), (state) => state?.status === 'open', 'this device to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }
  const mine = (await rpc.call('remote.state')).self;
  const laptopId = (await laptop.client.call('remote.state')).self.deviceId;
  // Named before they are linked, each by itself: a name given afterwards has a step of its own at the end.
  await rpc.call('devices.rename', { id: mine.deviceId, name: 'Studio PC' });
  await laptop.client.call('devices.rename', { id: laptopId, name: 'Laptop' });
  await connectYes(laptop.client, mine.myId);
  await until(() => rpc.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request');
  await page.evaluate(() => { location.hash = '#/settings/devices'; }); // only the person's own screen may say yes
  await page.getByRole('button', { name: 'Accept…' }).click({ timeout: 60_000 });
  await page.locator('.remote-accept').getByRole('button', { name: 'Accept', exact: true }).click({ timeout: 15_000 });
  const linked = (client, id, what) => until(() => client.call('devices.list').then((list) => list.find((device) => device.id === id)), (device) => device?.status === 'online' && device.n !== undefined, what, 90_000);
  await linked(rpc, laptopId, 'Laptop to be online');
  await linked(laptop.client, mine.deviceId, 'this device to be online for Laptop');

  /** The devices list as each PC holds it, with the line of its change list: what a step says when the two do not agree. */
  const rowsOf = (dataDir) => {
    const db = new DatabaseSync(path.join(dataDir, 'workforce.db'), { readOnly: true, timeout: 5_000 });
    try {
      return db.prepare(`SELECT d.n, d.self, d.name, d.user_n AS user, d.security, d.security_at AS securityAt, f.l, f.at, f.by FROM devices d LEFT JOIN feed f ON f.kind = 'devices' AND f.id = CAST(d.n AS TEXT) ORDER BY d.n`).all()
        .map((one) => ({ ...one, security: one.security ? JSON.parse(one.security).mode ?? one.security : null }));
    } catch (error) { return String(error); } finally { db.close(); }
  };
  const lists = (when) => t.diagnostic(`devices ${when}: here ${JSON.stringify(rowsOf(profile))}; on Laptop ${JSON.stringify(rowsOf(laptopData))}`);
  lists('after linking');

  // ---- what each PC really has ----
  const folders = {
    here: path.join((await rpc.call('system.root')).path, 'plugins'),
    laptop: path.join((await laptop.client.call('system.root')).path, 'plugins'),
  };
  const has = (where, name) => existsSync(path.join(folders[where], name, 'plugin.json'));
  /** The files of the plugin itself; what Autark keeps beside them in a hidden file is not part of it. */
  const files = (where, name) => Object.fromEntries(readdirSync(path.join(folders[where], name)).filter((file) => !file.startsWith('.')).sort()
    .map((file) => [file, readFileSync(path.join(folders[where], name, file), 'utf8')]));
  const barOf = async (client) => { const { off = [], order = [] } = (await client.call('settings.get')).plugins?.bars?.self ?? {}; return { off, order }; };
  const onLaptop = () => rpc.call('plugins.devices', {}).then(({ devices }) => devices.find(({ name }) => name === 'Laptop'));
  const stageOf = (plugin) => onLaptop().then((device) => device?.orders.find((order) => order.plugin === plugin)?.stage);

  // ---- the page ----
  const group = (id) => page.locator(`#settings-${id}`);
  const row = (id, title) => group(id).locator('.set-row', { has: page.locator('.set-row-label', { hasText: title }) });
  const says = (locator, text, ms = 60_000) => locator.filter({ hasText: text }).first().waitFor({ timeout: ms });
  const shot = async (name, at) => { await at?.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const open = async () => { await page.evaluate(() => { location.hash = '#/settings/plugins'; }); await group('plugin-search').waitFor({ timeout: 15_000 }); };
  const device = page.getByRole('combobox', { name: 'Device', exact: true });
  const pick = async (name) => {
    await device.click();
    await page.getByRole('option', { name }).click({ timeout: 10_000 });
    await (name === 'Laptop' ? group('device-plugins') : group('plugins')).waitFor({ timeout: 10_000 });
  };
  const search = group('plugin-search');
  const ways = search.getByRole('radiogroup', { name: 'Install on' });
  const way = (label) => ways.getByRole('radio', { name: label, exact: true });
  const yes = search.getByRole('button', { name: 'Install', exact: true });
  const ask = async (title) => { await search.getByRole('button', { name: `Install ${title}`, exact: true }).click({ timeout: 30_000 }); await ways.waitFor({ timeout: 30_000 }); };
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  let off = false; // Laptop is stopped
  /** One step of the story; what it saw stays as a picture when it failed, and the next one begins with Laptop on and a page about this device that asks nothing. */
  const part = (name, run, options = {}) => t.test(name, options, async () => {
    try { await run(); } catch (error) {
      await page.screenshot({ path: path.join(shots, `failed-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png`) }).catch(() => undefined);
      await page.keyboard.press('Escape').catch(() => undefined);
      const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
      try {
        while (await cancel.count()) await cancel.first().click({ timeout: 2_000 });
        if (off) { laptop = await startLaptop(); off = false; await until(onLaptop, (one) => one?.online, 'Laptop to be back', 120_000); }
        await size(1280, 900);
        await open();
        await pick('Studio PC');
      } catch (again) { t.diagnostic(`after "${name}" the page did not come back: ${again.message}`); }
      throw error;
    }
  });

  await open();
  await device.waitFor({ timeout: 60_000 });
  await until(onLaptop, (one) => one?.online && one.knows, 'Laptop to say what it has');

  // Laptop runs in Trust AI mode from its first start and nobody changed that: this device has to know it, or it says that Laptop asks.
  // `todo`: the fault is in the devices list both PCs keep (devices/sync/kinds/numbers.ts), not in the plugins; it shows in the log and does not fail the run.
  await part('0 this device knows how safe Laptop is set', async () => {
    try { await until(onLaptop, (one) => one?.install === 'run', 'this device to know that Laptop asks nothing', 30_000); } catch (error) {
      lists('30 s later');
      // said once more by a change, so that the steps after this one show what they are about
      for (const mode of ['secure', 'trust']) await laptop.client.call('settings.update', { security: { mode } });
      try { await until(onLaptop, (one) => one?.install === 'run', 'this device to know it after a change on Laptop', 30_000); } finally { lists('after a change on Laptop'); }
      throw error;
    }
  }, { todo: 'a linked PC keeps its security mode to itself until it changes there' });

  await part('1 plain Install is this device alone', async () => {
    await ask('Garden');
    for (const label of ['This device', 'Chosen devices', 'All my devices']) assert.equal(await way(label).count(), 1, label);
    assert.equal(await way('This device').isChecked(), true, 'it begins with this device');
    await shot('1-install-this-device', ways);
    await way('All my devices').check();
    await says(ways.locator('li'), 'Laptop · installs now');
    await shot('1-install-all-of-mine', ways);
    await way('This device').check();
    await yes.click();
    await until(() => has('here', 'garden'), Boolean, 'Garden on this device');
    await search.getByRole('button', { name: 'Garden on other devices', exact: true }).waitFor({ timeout: 30_000 });
    assert.deepEqual((await onLaptop()).orders, [], 'Laptop was told nothing');
    assert.equal(has('laptop', 'garden'), false);
    await shot('1-installed-here', search);
  });

  await part('2 also on Laptop, with the same files', async () => {
    await search.getByRole('button', { name: 'Garden on other devices', exact: true }).click();
    const laptopBox = ways.getByRole('checkbox', { name: 'Laptop', exact: true });
    await laptopBox.waitFor({ timeout: 30_000 });
    assert.equal(await yes.isDisabled(), true, 'nothing is chosen yet');
    await laptopBox.check();
    await shot('2-on-other-devices', ways);
    await yes.click();
    await until(() => has('laptop', 'garden'), Boolean, 'Garden on the disk of Laptop');
    assert.deepEqual(files('laptop', 'garden'), files('here', 'garden'));
    assert.deepEqual(files('laptop', 'garden'), PLUGINS['mila.garden'].files);
    await until(() => stageOf('mila.garden'), (stage) => stage === 'done', 'Laptop to say it is done');
    await pick('Laptop');
    await says(row('device-plugins', 'Garden'), 'Runs there, and has a dashboard');
    await says(row('plugin-search', 'Garden'), 'Installed there');
    await shot('2-laptop-page');
    await pick('Studio PC');
  });

  await part('3 an order waits for Laptop while it is off', async () => {
    await laptop.stop();
    off = true;
    await until(onLaptop, (one) => one?.online === false, 'Laptop to be offline', 120_000);
    await ask('Recipes');
    await way('All my devices').check();
    await says(ways.locator('li'), 'Laptop · installs when it is back online');
    await shot('3-install-while-off', ways);
    await yes.click();
    await until(() => has('here', 'recipes'), Boolean, 'Recipes on this device');
    const order = row('plugin-orders', 'Recipes');
    await says(order, 'Laptop: installs it when it is back online');
    await shot('3-waits-for-laptop', order);
    await pick('Laptop');
    await says(row('device-plugins', 'Recipes'), 'Your order: installs it when it is back online');
    await shot('3-laptop-page-while-off');
    await pick('Studio PC');
    assert.equal(has('laptop', 'recipes'), false);

    laptop = await startLaptop();
    off = false;
    await until(() => has('laptop', 'recipes'), Boolean, 'Recipes on the disk of Laptop, by itself', 120_000);
    assert.deepEqual(files('laptop', 'recipes'), PLUGINS['mila.recipes'].files);
    await says(order, 'Laptop: installed', 120_000);
    await shot('3-laptop-has-it', order);
  });

  await part("4 Laptop's bar is its own", async () => {
    const before = await barOf(rpc);
    await pick('Laptop');
    const names = () => group('device-bar').locator('.set-row-label').allInnerTexts().then((list) => list.map((name) => name.trim().split('\n').pop())); // without the letter of the icon
    await until(names, (list) => list.length === 2, 'both dashboards in the list for its bar');
    assert.deepEqual(await names(), ['Garden', 'Recipes'], 'the oldest first, as on Laptop');
    await row('device-bar', 'Recipes').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move up', exact: true }).click({ timeout: 10_000 });
    await until(names, (list) => list[0] === 'Recipes', 'Recipes to stand first');
    const garden = group('device-bar').getByRole('switch', { name: 'Garden in the bar', exact: true });
    await garden.click();
    await until(() => barOf(laptop.client), (bar) => bar.off.join() === 'garden' && bar.order.join() === 'recipes,garden', "Laptop's own settings");
    await until(() => garden.getAttribute('aria-checked'), (on) => on === 'false', 'the switch to be off');
    await until(() => group('device-bar').innerText(), (text) => !text.includes('taken this over yet'), 'Laptop to have taken it over');
    assert.deepEqual(await barOf(rpc), before, "this device's bar stays");
    await shot('4-bar-of-laptop', group('device-bar'));
    await pick('Studio PC');
    assert.equal(await page.locator('.rail-dashboards [data-dashboard]').count(), 2, 'both are still in the bar here');
    await shot('4-bar-here', group('dashboard'));
  });

  await part('5 a plugin for phones says so, and no bar of a PC offers it', async () => {
    await ask('Steps');
    await way('Chosen devices').check();
    await ways.getByRole('checkbox', { name: 'Laptop', exact: true }).check();
    await shot('5-for-phones-only', ways);
    await yes.click();
    await until(() => has('here', 'steps') && has('laptop', 'steps'), Boolean, 'Steps on both');
    await until(() => stageOf('mila.steps'), (stage) => stage === 'done', 'Laptop to say it is done');
    assert.equal(await page.locator('.rail-dashboards [data-dashboard="steps"]').count(), 0, 'not in the bar here');
    await pick('Laptop');
    await row('device-plugins', 'Steps').waitFor({ timeout: 30_000 });
    assert.equal(await row('device-bar', 'Steps').count(), 0, "not in the list for Laptop's bar");
    await shot('5-laptop-page', group('device-plugins'));
    await pick('Studio PC');
  });

  await part('5b the question says it is for phones before the yes', async () => {
    await search.getByRole('button', { name: 'Steps on other devices', exact: true }).click();
    await ways.waitFor({ timeout: 30_000 });
    await says(row('plugin-search', 'Steps'), 'Its dashboard shows on phones only.', 10_000);
    await shot('5b-says-phones-only', ways);
    await search.getByRole('button', { name: 'Cancel', exact: true }).click();
  });

  await part('5c installed and then paused while Laptop is off', async () => {
    await laptop.stop();
    off = true;
    await until(onLaptop, (one) => one?.online === false, 'Laptop to be offline', 120_000);
    await ask('Tides');
    await way('All my devices').check();
    await yes.click();
    await until(() => has('here', 'tides'), Boolean, 'Tides on this device');
    const order = row('plugin-orders', 'Tides');
    await order.getByRole('button', { name: 'Pause everywhere Tides', exact: true }).click({ timeout: 30_000 });
    await order.getByRole('button', { name: 'Resume everywhere Tides', exact: true }).waitFor({ timeout: 30_000 });
    await shot('5c-paused-while-off', order);
    assert.equal(has('laptop', 'tides'), false);

    laptop = await startLaptop();
    off = false;
    await until(() => has('laptop', 'tides'), Boolean, 'Tides on the disk of Laptop, by itself', 120_000);
    assert.deepEqual(files('laptop', 'tides'), PLUGINS['mila.tides'].files);
    await pick('Laptop');
    await says(row('device-plugins', 'Tides'), 'Paused there', 120_000);
    await shot('5c-laptop-has-it-paused', row('device-plugins', 'Tides'));
    await pick('Studio PC');
  });

  await part("6 Laptop in Secure mode waits for a yes there", async () => {
    await laptop.client.call('settings.update', { security: { mode: 'secure' } });
    await until(onLaptop, (one) => one?.install === 'ask', 'this device to know that Laptop asks');
    await ask('Reading');
    await way('Chosen devices').check();
    await ways.getByRole('checkbox', { name: 'Studio PC (this device)', exact: true }).uncheck();
    await ways.getByRole('checkbox', { name: 'Laptop', exact: true }).check();
    await says(ways.locator('li'), 'Laptop · asks for a yes there');
    await shot('6-install-in-secure-mode', ways);
    await yes.click();
    const { asks } = await until(() => laptop.client.call('plugins.devices', {}), (list) => list.asks.length === 1, 'the question on Laptop');
    assert.deepEqual([asks[0].plugin, asks[0].want], ['mila.reading', 'install']);
    await until(() => stageOf('mila.reading'), (stage) => stage === 'asks', 'this device to know that it waits there');
    await says(row('plugin-orders', 'Reading'), 'Laptop: waits for a yes there');
    await shot('6-waits-for-a-yes', row('plugin-orders', 'Reading'));
    await page.waitForTimeout(5_000); // longer than an order without a question takes
    assert.equal(has('laptop', 'reading'), false, 'nothing is installed before the yes');
    assert.equal(has('here', 'reading'), false, 'and nothing here, where it was not ordered');

    const person = await phoneClient(laptop); // the person's own screen on Laptop
    try { await person.call('plugins.answer', { mark: asks[0].mark, yes: true }); } finally { person.close(); }
    await until(() => has('laptop', 'reading'), Boolean, 'Reading on the disk of Laptop after the yes');
    await until(() => stageOf('mila.reading'), (stage) => stage === 'done', 'Laptop to say it is done');
    await laptop.client.call('settings.update', { security: { mode: 'trust' } });
    await until(onLaptop, (one) => one?.install === 'run', 'this device to know that Laptop asks no more');
  });

  await part('7a the page stays with Laptop when the window gets narrow, and wide again', async () => {
    await pick('Laptop');
    try {
      for (const [name, width, height] of [['narrow', 640, 480], ['wide again', 1280, 900]]) {
        await size(width, height);
        await page.waitForTimeout(1_000);
        assert.match(await device.innerText(), /^Laptop/, `${name}: what is pressed now would be done on another device`);
      }
    } finally { await size(1280, 900); }
    await pick('Studio PC');
  });

  await part("7 Laptop's page in every look", async () => {
    await pick('Laptop');
    await row('device-plugins', 'Reading').waitFor({ timeout: 30_000 });
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [name, width, height] of [['1280', 1280, 900], ['640x480', 640, 480], ['phone', 420, 860]]) {
        await size(width, height);
        await page.waitForTimeout(1_000);
        if (!await group('device-bar').count()) await pick('Laptop'); // 7a says whether that is right
        await group('device-bar').waitFor({ timeout: 15_000 });
        await page.waitForTimeout(400);
        assert.ok(await wide() <= 1, `no horizontal scroll at ${name}`);
        await shot(`7-${scheme}-${name}-device`, device);
        await shot(`7-${scheme}-${name}-bar`, group('device-bar'));
        await shot(`7-${scheme}-${name}-plugins`, row('device-plugins', 'Reading'));
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await size(1280, 900);
    await page.waitForTimeout(1_000);
    if (!await group('device-plugins').count()) await pick('Laptop');
  });

  await part('8 removed on Laptop, and only there', async () => {
    if (!await group('device-plugins').count()) await pick('Laptop');
    const garden = row('device-plugins', 'Garden');
    await group('device-plugins').getByRole('button', { name: 'Remove Garden', exact: true }).click({ timeout: 15_000 });
    await says(garden, 'Remove Garden from “Laptop”?');
    await shot('8-remove-question', garden);
    assert.equal(has('laptop', 'garden'), true, 'not before the yes');
    await garden.getByRole('button', { name: 'Remove', exact: true }).click();
    await until(() => has('laptop', 'garden'), (there) => !there, 'Garden to be gone on Laptop');
    await garden.waitFor({ state: 'detached', timeout: 60_000 });
    assert.equal(has('here', 'garden'), true, 'it stays here');
    assert.equal(has('laptop', 'recipes'), true, 'and the others stay there');
    await shot('8-removed', group('device-plugins'));
  });

  await part('9 a name given here is its name there', async () => {
    const named = (client) => client.call('devices.list').then((list) => list.find((one) => one.id === laptopId)?.name);
    await rpc.call('devices.rename', { id: laptopId, name: 'Kitchen laptop' });
    assert.equal(await named(rpc), 'Kitchen laptop');
    try { await until(() => named(laptop.client), (name) => name === 'Kitchen laptop', 'Laptop to hear its new name', 30_000); } finally { lists('after the new name'); }
  }, { todo: 'devices.rename does not tell the devices list that is kept alike' });

  assert.deepEqual(errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text)), [], 'no renderer errors');
});
