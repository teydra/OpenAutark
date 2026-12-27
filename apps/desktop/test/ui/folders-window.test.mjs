// Electron window check of "Synced folders" on Settings › Devices (2.1.121, SyncedFolders.tsx), with the demo engine in an
// isolated profile, a second headless runtime ("Laptop") on this machine and one real test folder for each:
//   * no group while nothing is synced; the AI's folders.sync tool sets one up, and the group is there with a row per device:
//     its name, where the folder lies there, and "Up to date";
//   * Laptop's app is closed: "Offline" with what is still to come there, and the folder's line says who is missing; afterwards a file
//     changed on both sides asks which one stays, and the click keeps that one on both;
//   * a folder that is away on this device: "Paused" with the reason, and nothing is deleted on the other;
//   * Stop syncing asks first, then the group goes and every file stays;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// The two are linked over this machine's LAN address (skipped without any); discovery stays on loopback.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, connectYes, shownCode, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const LAPTOP_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.8,127.0.0.7' };

async function until(read, ok, what, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 1200)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

test('Settings › Devices: a synced folder at a glance – up to date, offline, to decide, paused, ended', { timeout: 420_000 }, async (t) => {
  const profile = await realpath(await mkdtemp(path.join(os.tmpdir(), 'workforce-folders-')));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const places = await realpath(await mkdtemp(path.join(os.tmpdir(), 'folders-places-'))); // beside the profile: nothing in a company's data folder is synced
  const [here, there, laptopData] = ['Documents/Household', 'laptop/Household', 'laptop-data'].map((name) => path.join(places, name));
  for (const one of [here, there, laptopData]) mkdirSync(one, { recursive: true });
  const put = (folder, rel, text) => { mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true }); writeFileSync(path.join(folder, rel), text); };
  const read = (folder, rel) => readFileSync(path.join(folder, rel), 'utf8');

  let laptop = await startRuntime({ dataDir: laptopData, keepData: true, env: LAPTOP_ENV });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }, { discovery: '127.0.0.7,127.0.0.8' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await laptop?.stop();
    await app.close().catch(() => undefined);
    await rm(places, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 900);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  // The person has written to their Manager before: one nobody ever wrote to is retired when two PCs join (sync/apply.ts retireSeed).
  const manager = (await rpc.call('agents.list')).find((agent) => !agent.archivedAt && (agent.template === 'manager' || agent.role === 'Personal manager'));
  const chat = await rpc.call('chats.create', { title: 'Folders', agentIds: [manager.id] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Good morning' });
  await until(() => rpc.call('messages.list', { conversationId: chat.id }), (list) => list.some((message) => message.authorKind === 'agent' && message.state === 'final'), 'the answer');

  // Linked as one person's PCs, each with a name of its own.
  const peer = await until(() => rpc.call('remote.state').then(() => rpc.call('system.info')).then((system) => system.peer), (state) => state?.status === 'open', 'this device to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }
  const mine = (await rpc.call('remote.state')).self;
  const laptopId = (await laptop.client.call('remote.state')).self.deviceId;
  await connectYes(laptop.client, (await rpc.call('remote.qr')).myId.url);
  await until(() => rpc.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request');
  await page.evaluate(() => { location.hash = '#/settings/devices'; }); // only the person's own screen may say yes
  const request = page.locator('.remote-request');
  await request.getByRole('textbox').fill(await shownCode(laptop.client), { timeout: 60_000 });
  await request.getByRole('button', { name: 'Accept', exact: true }).click({ timeout: 15_000 });
  const linked = (client, id, what) => until(() => client.call('devices.list').then((list) => list.find((device) => device.id === id)), (device) => device?.status === 'online' && device.n !== undefined, what, 90_000);
  const laptopThere = await linked(rpc, laptopId, 'Laptop to be online');
  await linked(laptop.client, mine.deviceId, 'this device to be online for Laptop');
  await rpc.call('devices.rename', { id: laptopId, name: 'Laptop' });
  await rpc.call('devices.rename', { id: mine.deviceId, name: 'Studio PC' });
  const myNumber = (await rpc.call('devices.list')).find((device) => device.id === mine.deviceId).n;

  await page.evaluate(() => { location.hash = '#/settings/devices'; });
  const devices = page.locator('#settings-devices');
  const group = page.locator('#settings-folders');
  await devices.waitFor({ timeout: 15_000 });
  assert.equal(await group.count(), 0, 'no group while nothing is synced');
  const shot = async (name) => { await group.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const head = group.locator('.folder-head');
  const rowOf = (name) => group.locator('.folder-device', { hasText: name });
  const says = (locator, text, ms = 60_000) => locator.filter({ hasText: text }).waitFor({ timeout: ms });

  // The AI sets the folder up: both hold files already, and nothing was asked of the person.
  put(here, 'Shopping list.md', 'milk');
  put(here, 'Contracts/Rent.txt', 'the lease');
  put(there, 'Holiday/Packing.md', 'sun cream');
  await rpc.call('messages.send', { conversationId: chat.id, body: `Do it [[tool:folders.sync ${JSON.stringify({ name: 'Household', places: [{ device: myNumber, path: here }, { device: laptopThere.n, path: there }] })}]]` });
  const done = await until(() => rpc.call('messages.list', { conversationId: chat.id }).then((list) => list.find((message) => message.state === 'final' && message.body.includes('folders.sync →'))?.body), Boolean, 'the AI to set it up');
  assert.match(done, /"folder"/, 'the AI set it up');
  await says(head, 'Up to date on both devices · 3 files', 90_000);
  for (const [name, where] of [['Studio PC', here], ['Laptop', there]]) {
    await says(rowOf(name), 'Up to date');
    assert.equal((await rowOf(name).locator('.folder-path').textContent()).trim(), where, `${name}: where the folder lies there`);
  }
  assert.deepEqual([read(there, 'Shopping list.md'), read(here, 'Holiday/Packing.md')], ['milk', 'sun cream']);
  await shot('folders-01-up-to-date-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('folders-02-up-to-date-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Laptop's app is closed: what is still to come there is said, and that nobody knows more.
  await laptop.stop();
  laptop = undefined;
  put(here, 'Shopping list.md', 'milk and bread');
  put(here, 'Contracts/Power.txt', 'the new contract');
  put(there, 'Shopping list.md', 'milk, butter and eggs');
  await says(rowOf('Laptop'), 'Offline', 90_000);
  await says(rowOf('Laptop'), '2 files still to come.');
  await says(head, 'Laptop offline, catches up later');
  await shot('folders-03-offline');

  // It is back: the list changed on both sides. Each keeps its own until the person says which one stays.
  laptop = await startRuntime({ dataDir: laptopData, keepData: true, env: LAPTOP_ENV });
  await says(head, '1 file to decide', 120_000);
  const asked = group.locator('.set-row', { hasText: 'Two versions, which one stays?' });
  await asked.waitFor({ timeout: 30_000 });
  await says(rowOf('Laptop'), 'Up to date', 90_000);
  assert.deepEqual([read(here, 'Shopping list.md'), read(there, 'Shopping list.md')], ['milk and bread', 'milk, butter and eggs'], 'neither is overwritten');
  assert.equal(read(there, 'Contracts/Power.txt'), 'the new contract', 'the rest went on');
  await shot('folders-04-to-decide-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('folders-05-to-decide-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height, label] of [[640, 480, 'folders-06-640x480'], [420, 860, 'folders-07-phone']]) {
    await size(width, height);
    await page.waitForTimeout(600);
    await shot(label);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll at ${width} px (${overflow}px)`);
  }
  await size(1280, 900);
  await asked.getByRole('button', { name: 'Keep Laptop' }).click();
  await asked.waitFor({ state: 'detached', timeout: 60_000 });
  await until(() => [here, there].map((folder) => read(folder, 'Shopping list.md')), (both) => both.every((text) => text === 'milk, butter and eggs'), 'the kept version on both');
  await says(head, 'Up to date on both devices · 4 files');

  // The folder is away on this device (a drive that is out, a folder moved by hand): paused, and never taken for a deletion.
  renameSync(here, `${here} away`);
  await says(rowOf('Studio PC'), 'Paused', 90_000);
  await says(head, 'Paused on Studio PC');
  await shot('folders-08-paused');
  assert.ok(existsSync(path.join(there, 'Contracts/Rent.txt')), 'nothing is deleted on the other');
  renameSync(`${here} away`, here);
  await says(head, 'Up to date on both devices · 4 files', 90_000);

  // The end: asked first, then the group goes and the files stay.
  await head.getByRole('button', { name: 'Stop syncing' }).click();
  await group.getByText('The files stay on every device.').waitFor({ timeout: 5_000 });
  await shot('folders-09-stop-asks');
  await group.getByRole('button', { name: 'Stop syncing' }).last().click();
  await group.waitFor({ state: 'detached', timeout: 30_000 });
  for (const folder of [here, there]) assert.equal(read(folder, 'Contracts/Rent.txt'), 'the lease');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
