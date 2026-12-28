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
const executablePath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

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
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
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
  const row = (name) => page.locator('.team-nav:visible .team-row').filter({ hasText: name });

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
    if (mobile) {
      // At the same width a PC keeps Settings in the profile menu to make room for its window buttons.
      const gear = page.locator('.mobile-top').getByRole('button', { name: 'Settings', exact: true });
      assert.equal(await gear.count(), 0, 'no gear in a 412px desktop window');
      await page.evaluate(() => { document.documentElement.dataset.platform = 'pwa'; });
      await gear.click();
    } else {
      await button('Profile menu').click();
      await page.getByRole('menuitem', { name: /^Settings/ }).click();
    }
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

    // New agent is separate from adding a person via the Company ID.
    const add = page.locator('.team-nav:visible').getByRole('button', { name: /^Add a person/ });
    await add.waitFor();
    const hire = page.locator('.team-nav:visible').getByRole('button', { name: /^New agent/ });
    const [hireBox, addBox] = [await hire.boundingBox(), await add.boundingBox()];
    assert.deepEqual([hireBox.x, hireBox.width, hireBox.height], [addBox.x, addBox.width, addBox.height], 'both rows have one form');
    assert.equal(await page.getByLabel('New person – their name').count(), 0, 'no name-only person field');
    assert.equal(await page.getByRole('dialog').count(), 0, 'nothing is open before the click');
    await hire.click();
    const agentWindow = page.getByRole('dialog', { name: 'New agent', exact: true });
    await agentWindow.getByLabel('Name', { exact: true }).waitFor();
    if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `team-new-agent-${width}.png`) });
    await agentWindow.getByRole('button', { name: 'Cancel', exact: true }).click();
    await agentWindow.waitFor({ state: 'detached' });
    await add.click();
    const personWindow = page.getByRole('dialog', { name: 'Add a person', exact: true });
    await personWindow.waitFor();
    await personWindow.getByText('Company ID', { exact: true }).waitFor();
    assert.equal(await personWindow.getByText('My ID', { exact: true }).count(), 0, 'a new person gets the Company ID only');
    await page.waitForTimeout(600);
    if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `team-plus-window-${width}.png`) });
    await page.keyboard.press('Escape');
    await personWindow.waitFor({ state: 'detached' });

    // The settings search leads here for the Company ID: the row that shows it stands, not "Nobody found".
    await button('Search settings').click();
    for (const words of ['Company ID', 'add a colleague']) {
      await page.locator('.frame-header-search').fill(words);
      await row('Test Orchard').waitFor({ state: 'detached' });
      await add.waitFor();
      assert.equal(await page.locator('.team-nav:visible').getByText('Nobody found', { exact: true }).count(), 0, words);
    }
    await add.click();
    await personWindow.getByText('Company ID', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await personWindow.waitFor({ state: 'detached' });
    if (!await page.locator('.frame-header-search').count()) await button('Search settings').click();
    await page.locator('.frame-header-search').fill('Test Orchard');
    await row('Test Orchard').waitFor();
    assert.equal(await row('Test Meadow').count(), 0, 'Settings search filters the directory');
    await row('Test Orchard').click();
    await page.waitForFunction(() => document.querySelector('.agent-view .profile-name')?.value === 'Test Orchard');
    await profile.getByRole('button', { name: 'Start a direct chat', exact: true }).waitFor();
    await page.locator('.agent-header .title-menu').click();
    await item('Archive').waitFor();
    await page.keyboard.press('Escape');
    await item('Archive').waitFor({ state: 'hidden' });
    await back(mobile);
    // the screen before: the directory, under the address it was last opened with (the old link stays in history)
    await page.waitForURL(/#\/settings\/(team|agents)$/);
    await add.waitFor();

    await go('#/team/person/human');
    await person.getByRole('textbox', { name: 'Name', exact: true }).waitFor();
    // your own entry: "Add a device" opens the small window with My ID
    await person.getByRole('button', { name: 'Add a device', exact: true }).click();
    const deviceWindow = page.getByRole('dialog', { name: 'Add a device', exact: true });
    await deviceWindow.waitFor();
    await deviceWindow.getByText('My ID', { exact: true }).waitFor();
    assert.equal(await deviceWindow.getByText('Company ID', { exact: true }).count(), 0, 'another device gets My ID only');
    await page.waitForTimeout(600);
    if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `person-plus-window-${width}.png`) });
    await page.keyboard.press('Escape');
    await deviceWindow.waitFor({ state: 'detached' });
  }
});
