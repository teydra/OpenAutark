// Confirm Restore with another installation's real backup. The refusal must leave the same runtime,
// window, local chat and backup intact, without staging a restore or importing the other chat.
// Screenshots light and dark; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { checkSettingsRestore } from './lib/restore-checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('a refused restore keeps the running desktop and its chats intact', { timeout: 300_000 }, async (t) => {
  const backups = await mkdtemp(path.join(os.tmpdir(), 'workforce-restore-backups-'));
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-restore-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  let app, rpc;
  t.after(async () => {
    rpc?.close();
    await app?.close().catch(() => undefined);
    await rm(backups, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  // The other installation: one chat, backed up into a temp folder.
  const other = await startRuntime();
  let backup, foreign;
  try {
    const manager = (await other.client.call('agents.list')).find((agent) => agent.template === 'manager');
    foreign = await other.client.call('chats.create', { title: 'Brought along by the backup', agentIds: [manager.id] });
    backup = await other.client.call('system.backup', { dir: path.join(backups, 'snapshot') });
  } finally {
    await other.stop();
  }

  app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  await page.waitForLoadState('load', { timeout: 20_000 });
  let loads = 0;
  page.on('load', () => { loads += 1; });

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token);
  await rpc.call('settings.update', { onboarding: { step: 'done' } }); // past the first run, which hides the sidebar
  const manager = (await rpc.call('agents.list')).find(agent => agent.template === 'manager');
  const local = await rpc.call('chats.create', { title: 'Kept on this desktop', agentIds: [manager.id] });
  await page.evaluate(() => { location.hash = '#/chats'; });
  const titles = page.locator('.chat-list .row-title');
  await titles.filter({ hasText: local.title }).waitFor({ timeout: 20_000 });
  const original = await rpc.call('chats.get', { id: local.id });
  // Independent companies can issue the same user.device.counter stamp. Compare the
  // whole local inventory, including hidden chats, without relying on list order.
  const inventory = async () => (await rpc.call('chats.list', { includeHidden: true }))
    .map(({ id, title, createdAt }) => ({ id, title, createdAt }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const before = await inventory();
  assert.ok(before.some(chat => chat.id === local.id && chat.title === local.title));
  assert.ok(!before.some(chat => chat.title === foreign.title));
  await page.evaluate(() => { location.hash = '#/settings/about'; });
  const { row: restoreRow, checkRuntime } = await checkSettingsRestore(app, page, profile, backup.path);
  await restoreRow.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, 'restore-01-refused-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'restore-02-refused-dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });

  await page.evaluate(() => { location.hash = '#/chats'; });
  await titles.filter({ hasText: local.title }).waitFor({ timeout: 20_000 });
  assert.equal(await titles.filter({ hasText: foreign.title }).count(), 0);
  assert.deepEqual(await rpc.call('chats.get', { id: local.id }), original);
  assert.deepEqual(await inventory(), before, 'same local chats and no imported chats');
  const status = await rpc.call('system.restoreStatus');
  assert.equal(status.staged, undefined);
  assert.equal(status.last, undefined);
  await checkRuntime();
  assert.equal(loads, 0, 'the window was not reloaded');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
