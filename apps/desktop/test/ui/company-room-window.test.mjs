// Electron window check of the meeting a new company starts with (2.1.157, runtime/chat/company-room.ts) in an isolated test
// profile with the demo engine:
//   * no meeting before the setup; the setup's end makes one, "Company room", on the Meetings page;
//   * its settings are any meeting's: "Invite everyone" (on), Archive and Delete;
//   * deleted there it is gone from the page, and a restart of the app and "Set up team again" bring none back;
//   * screenshots light and dark; no renderer errors.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const ROOM = 'ch_default_company_room';

async function launch(profile) {
  const since = Date.now();
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/Autofill|DevTools|Electron Security Warning/i.test(message.text())) errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  const info = await runtimeInfo(profile, 60_000, since);
  const rpc = await connect(info.port, info.token, 'cli');
  return { app, page, errors, rpc, close: async () => { rpc.close?.(); await app.close().catch(() => undefined); } };
}

test('the company room: made by the setup, set and deleted like any meeting, gone for good', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-company-room-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  let current;
  t.after(async () => {
    await current?.close();
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const shot = async (page, name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  const meetings = async ({ page }) => {
    await page.evaluate(() => { location.hash = '#/calls'; });
    await page.locator('.calls-page').first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    return page.locator('.calls-page .meeting-card[data-chat]');
  };
  const stored = async ({ rpc }) => (await rpc.call('chats.list', { includeHidden: true })).filter((chat) => chat.settings.room).map((chat) => chat.id);

  current = await launch(profile);
  assert.deepEqual(await stored(current), [], 'no meeting before the setup');
  await current.rpc.call('onboarding.start');
  assert.deepEqual(await stored(current), [ROOM], 'the setup makes one');

  const { page } = current;
  const cards = await meetings(current);
  await cards.first().waitFor({ timeout: 15_000 }); // on a busy machine the list comes later than the page
  assert.equal(await cards.count(), 1);
  const card = page.locator(`.meeting-card[data-chat="${ROOM}"]`);
  assert.equal((await card.locator('.calls-title').textContent()).trim(), 'Company room');
  await shot(page, 'company-room-01-list');

  await card.locator('.meeting-card-settings').click();
  const panel = page.locator('.panel-view.meeting-settings');
  await panel.waitFor({ timeout: 15_000 });
  const everyone = panel.getByRole('switch', { name: 'Invite everyone' });
  assert.equal(await everyone.getAttribute('aria-checked'), 'true', 'everyone is invited');
  await panel.getByText('Archive meeting', { exact: true }).waitFor();
  const remove = panel.getByRole('button', { name: 'Delete', exact: true });
  await shot(page, 'company-room-02-settings');
  await remove.scrollIntoViewIfNeeded();
  await shot(page, 'company-room-03-settings-end');

  await remove.click();
  const confirm = page.locator('.panel-view', { has: page.locator('.dialog-actions') });
  await confirm.waitFor({ timeout: 10_000 });
  await confirm.locator('.dialog-actions button', { hasText: /^Delete$/ }).click();
  await card.waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual(await stored(current), [], 'deleted');
  assert.equal(await (await meetings(current)).count(), 0);
  await shot(page, 'company-room-04-list-after-deletion');
  const errors = [...current.errors];
  await current.close();
  current = undefined;

  current = await launch(profile);
  assert.deepEqual(await stored(current), [], 'a restart brings none back');
  await current.rpc.call('onboarding.reset');
  await current.rpc.call('onboarding.start');
  assert.deepEqual(await stored(current), [], '"Set up team again" neither');
  assert.equal(await (await meetings(current)).count(), 0);
  await shot(current.page, 'company-room-05-list-after-restart');

  t.diagnostic(`screenshots: ${shots}`);
  assert.deepEqual([...errors, ...current.errors], [], 'no renderer errors');
});
