// The first start of a company opened from a backup, in a real window: the status line says that its agents wait, the
// backed-up chat is there, and Start lets the agents work. The note in the new folder is written here as Restore and Import
// a company write it (runtime/portability/new-company.ts): a test profile cannot open a second company (main/index.ts).
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { stageNewCompany } from '../../src/runtime/portability/new-company.ts';
import { connect, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('a company opened from a backup says that its agents wait, and Start lets them work', { timeout: 300_000 }, async (t) => {
  const backups = await mkdtemp(path.join(os.tmpdir(), 'workforce-copy-backups-'));
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-copy-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(backups, 'shots');
  await mkdir(shots, { recursive: true });
  let app, rpc;
  t.after(async () => {
    rpc?.close();
    await app?.close().catch(() => undefined);
    for (const dir of [backups, profile]) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const original = await startRuntime();
  let backup, chat;
  try {
    await original.client.call('settings.update', { onboarding: { step: 'done' } }); // past the first run, which hides the sidebar
    const manager = (await original.client.call('agents.list')).find((agent) => agent.template === 'manager');
    chat = await original.client.call('chats.create', { title: 'Brought along by the backup', agentIds: [manager.id] });
    backup = await original.client.call('system.backup', { dir: path.join(backups, 'snapshot') });
  } finally {
    await original.stop();
  }
  stageNewCompany(profile, backup.path, Date.now());

  app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token);
  assert.ok(!existsSync(path.join(profile, 'restore-from.json')), 'the first start put the backup in');

  const waiting = page.getByText('Opened from a backup. Agents wait until you press Start.');
  await waiting.waitFor({ timeout: 20_000 });
  await page.evaluate(() => { location.hash = '#/chats'; });
  await page.locator('.chat-list .row-title').filter({ hasText: chat.title }).waitFor({ timeout: 20_000 });
  const work = await rpc.call('work.state');
  assert.deepEqual([work.stopped, work.why], [true, 'restored']);
  await page.screenshot({ path: path.join(shots, 'copy-01-waits.png') });

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await waiting.waitFor({ state: 'detached', timeout: 20_000 });
  assert.equal((await rpc.call('work.state')).stopped, false);
  await page.evaluate(() => { location.hash = '#/settings/about'; });
  await page.locator('#settings-about .set-row', { has: page.locator('.set-row-label', { hasText: /^Restore$/ }) }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, 'copy-02-started-about.png') });
  assert.deepEqual(errors, [], 'no renderer errors');
});
