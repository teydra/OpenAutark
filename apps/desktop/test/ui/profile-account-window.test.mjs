// The gear in the profile menu's bar (Stanislaus 23.12.2026): it shows the account in the menu itself, and a new name is
// saved and shown in the bar, at desktop and phone width. The full app with its runtime; the menu alone: profile-menu.test.mjs.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const executablePath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('Profile menu: the gear shows the account in place and the own name is changed there, at desktop and phone width', { timeout: 120_000 }, async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'autark-profile-account-'));
  const app = await electron.launch({
    executablePath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(home, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close();
    await app.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(home);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name: 'Test Person' } });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const shot = async (name) => {
    if (!process.env.SCREENSHOTS) return;
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `${name}.png`) });
  };

  let before = 'Test Person';
  for (const [width, name] of [[1440, 'Test Orchard'], [412, 'Test Meadow']]) {
    await page.setViewportSize({ width, height: 860 });
    await button('Profile menu').click();
    const head = page.locator('.profile-head-row');
    await head.getByText(before, { exact: true }).waitFor();
    await shot(`menu-${width}`);
    await button('Your account').click();
    const field = head.getByRole('textbox', { name: 'Your name', exact: true }); // in the same bar, no pop-up
    await field.waitFor();
    assert.equal(await field.inputValue(), before);
    assert.equal(await page.locator('.popover').count(), 1);
    await shot(`account-${width}`);
    await field.fill(name);
    await field.press('Enter');
    await page.keyboard.press('Escape'); // one step back: the companies, with the new name above them
    await field.waitFor({ state: 'detached' });
    await head.getByText(name, { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await head.waitFor({ state: 'detached' });
    before = name;
  }
  assert.equal((await rpc.call('settings.get')).profile.name, before);
});
