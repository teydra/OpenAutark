// Settings > Team reaches the existing directory and management surfaces from both layouts.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const executablePath = path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('Settings Team: directory, Add, management and Back at desktop and phone width', { timeout: 120_000 }, async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'autark-settings-team-'));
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
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { language: 'en' } });
  const agent = await rpc.call('agents.create', { name: 'Test Orchard', role: 'Invented team fixture' });
  await rpc.call('agents.create', { name: 'Test Meadow', role: 'Invented team fixture' });
  const go = (hash) => page.evaluate((target) => { location.hash = target; }, hash);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const item = (name) => page.getByRole('menuitem', { name, exact: true });
  const back = async (mobile) => {
    if (mobile) await button('Back').click();
    else await page.evaluate(() => history.back());
  };
  const profile = page.locator('.agent-view .profile');
  const person = page.locator('.person-view .profile');
  const row = (name) => page.locator('.team-nav:visible .team-row-open').filter({ hasText: name });

  for (const width of [1440, 412]) {
    const mobile = width < 500;
    await app.evaluate(({ BrowserWindow }, w) => {
      const [win] = BrowserWindow.getAllWindows();
      win.setMinimumSize(320, 480);
      win.setContentSize(w, 830);
    }, width);
    await page.waitForFunction((w) => innerWidth === w, width);
    await go('#/tasks');
    const primary = page.locator(mobile ? '.tab-bar' : '.rail');
    await primary.waitFor();
    assert.equal(await primary.getByRole('button', { name: 'Team', exact: true }).count(), 0, 'Team is not duplicated in primary navigation');
    await button('Profile menu').click();
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
    await page.locator('.settings-nav').getByRole('button', { name: 'Team', exact: true }).click();
    await page.waitForURL(/#\/settings\/team$/);
    await row('Test Orchard').waitFor();
    await row('Test Meadow').waitFor();

    for (const legacy of ['#/team', '#/settings/agents']) {
      await go('#/tasks');
      await page.locator('.settings-nav').waitFor({ state: 'detached' });
      await go(legacy);
      await row('Test Orchard').waitFor();
      await button('Search settings').waitFor();
    }
    await go('#/settings/team');
    await page.waitForURL(/#\/settings\/team$/);

    const add = page.locator('.team-nav .team-add');
    await add.click();
    await item('Set up with AI…').waitFor();
    await item('Agent').click();
    const dialog = page.getByRole('dialog', { name: 'New agent' });
    await dialog.getByLabel('Role').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await add.click();
    await item('Person').click();
    await page.getByRole('form', { name: 'Add person' }).waitFor();
    await back(mobile);
    await page.waitForURL(/#\/settings\/team$/);

    await button('Search settings').click();
    await page.locator('.frame-header-search').fill('Test Orchard');
    await row('Test Orchard').waitFor();
    assert.equal(await row('Test Meadow').count(), 0, 'Settings search filters the directory');
    await row('Test Orchard').click();
    await profile.getByRole('heading', { name: 'Test Orchard', exact: true }).waitFor();
    await profile.getByRole('button', { name: 'Open chat', exact: true }).waitFor();
    await page.locator('.agent-header .title-menu').click();
    await item('Archive').waitFor();
    await page.keyboard.press('Escape');
    await item('Archive').waitFor({ state: 'hidden' });
    await back(mobile);
    await page.waitForURL(/#\/settings\/team$/);
    await add.waitFor();

    await go('#/team/person/human');
    await person.getByRole('button', { name: 'Edit', exact: true }).waitFor();
    await go(`#/team/${agent.id}/prompt`);
    await profile.getByRole('heading', { name: 'Texts you can change for Test Orchard' }).waitFor();
  }
});
