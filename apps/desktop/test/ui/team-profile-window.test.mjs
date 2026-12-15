// Electron window check of the team list (Settings › Team) and the agent and person pages, with the demo engine in an
// isolated test profile: everything is added and edited where it stands – no dialog, no edit button.
//   * an agent is added by its role, renamed in place, put under another one, its "System prompt" and "Context" open;
//   * the page title is the agent's menu; Archive moves its reports up, "Archived (n)" offers Restore;
//   * a person is added by name, their permissions are ticked on their page;
//   * both pages fit at 390 px; screenshots light, dark and phone; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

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
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('team list, agent page and person page: added and edited in place, desktop and 390 px', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-team-profile-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 90_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 90_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 860);
  const go = (hash) => page.evaluate((target) => { location.hash = target; }, hash);
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const until = async (check, what) => {
    for (let tries = 0; tries < 100; tries += 1) { if (await check()) return; await page.waitForTimeout(150); }
    assert.fail(what);
  };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const agents = () => rpc.call('agents.list', { includeArchived: true });
  const manager = (await agents()).find((agent) => agent.template === 'manager');
  const lena = await rpc.call('agents.create', { name: 'Lena', role: 'Marketing lead', managerId: manager.id });
  const ravi = await rpc.call('agents.create', { name: 'Ravi', role: 'Writer', managerId: lena.id });
  const get = (id) => rpc.call('agents.get', { id });

  // The team list: one list, two fields.
  await go('#/settings/team');
  const list = page.locator('.team-nav');
  await list.locator('.team-row', { hasText: 'Lena' }).waitFor({ timeout: 20_000 });
  assert.equal(await list.getByRole('button', { name: 'Add' }).count(), 0, 'no Add button or menu');
  await shot('team-01-list');
  await list.getByLabel('New agent – its role').fill('Video editor');
  await list.getByLabel('New agent – its role').press('Enter');
  await until(async () => (await agents()).some((agent) => agent.role === 'Video editor'), 'the agent is added');
  // Enter also opens the new agent's page (TeamNav: go.agent after the create): wait for it, or that late jump lands on top of ours
  const editor = (await agents()).find((agent) => agent.role === 'Video editor');
  await until(async () => (await page.evaluate(() => location.hash)).includes(editor.id), 'the new agent\'s page opens');

  // The agent page: name and role edited in place.
  await go(`#/team/${lena.id}`);
  const view = page.locator('.agent-view .profile');
  await view.getByLabel('Name', { exact: true }).waitFor();
  // the page fills its fields from the loaded agent: type only once they show it, or the load overwrites the typing
  await until(async () => (await view.getByLabel('Role', { exact: true }).inputValue()) === 'Marketing lead', 'the agent page shows the loaded role');
  await view.getByLabel('Role', { exact: true }).fill('Head of marketing');
  await view.getByLabel('Role', { exact: true }).press('Enter');
  await until(async () => (await get(lena.id)).role === 'Head of marketing', 'the role is saved on Enter');
  await view.getByLabel('Name', { exact: true }).fill('Helena');
  await view.getByLabel('Name', { exact: true }).press('Escape');
  assert.equal(await view.getByLabel('Name', { exact: true }).inputValue(), 'Lena', 'Escape takes the draft back');
  assert.equal((await get(lena.id)).name, 'Lena');
  await shot('team-02-agent');

  // System prompt: closed it shows its first sentences, open every text of it.
  await view.getByRole('button', { name: 'System prompt' }).click();
  await view.locator('.profile-text textarea').first().waitFor();
  await shot('team-03-prompt-open');
  await view.getByRole('button', { name: 'System prompt' }).click();
  // Activity: its own page – the steps, newest first, and the context the model is sent, with Copy.
  await view.getByRole('button', { name: 'Activity' }).click();
  const activity = page.locator('.agent-activity');
  await activity.getByText('Nothing yet', { exact: false }).or(activity.locator('.log-turn').first()).first().waitFor();
  await shot('team-04-activity');
  await activity.getByRole('tab', { name: 'Context' }).click();
  await activity.getByRole('button', { name: 'Copy all' }).waitFor();
  await activity.locator('.profile-preview, .profile-raw').first().waitFor();
  await shot('team-05-activity-context');
  await go(`#/team/${lena.id}`);
  await view.getByLabel('Name', { exact: true }).waitFor();

  // Whom it reports to.
  await view.getByRole('combobox', { name: 'Reports to' }).click();
  await page.getByRole('option', { name: 'You', exact: true }).click();
  await until(async () => !(await get(lena.id)).managerId, 'reports to you');

  // The title is the agent's menu; Archive moves its report up and the list offers Restore.
  await page.locator('.agent-header .title-menu').click();
  const menu = page.getByRole('menu', { name: 'Lena menu' });
  await menu.waitFor();
  const items = (await menu.locator('[role="menuitem"] .menu-label > span:first-child').allTextContents()).map((text) => text.trim());
  assert.deepEqual(items, ['Message', 'Browser', 'Open in side panel', 'Pause', 'Archive']);
  await menu.getByRole('menuitem', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Archive', exact: true }).last().click();
  await until(async () => !!(await get(lena.id)).archivedAt, 'Lena is archived');
  assert.equal((await get(ravi.id)).managerId || undefined, undefined, "Lena's report moved up to her manager (you)");
  await go('#/settings/team');
  await list.locator('.team-archived-toggle', { hasText: 'Archived (1)' }).click();
  await list.locator('.team-row', { hasText: 'Lena' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
  await until(async () => !(await get(lena.id)).archivedAt, 'restored');

  // A person: added by name, permissions on their page.
  await list.getByLabel('New person – their name').fill('Anna Berg');
  await list.getByLabel('New person – their name').press('Enter');
  const person = page.locator('.person-view .profile');
  await person.getByLabel('Name', { exact: true }).waitFor({ timeout: 15_000 });
  const anna = async () => (await rpc.call('people.list')).find((entry) => entry.name === 'Anna Berg');
  assert.ok(await anna(), 'Anna is added');
  const tasks = person.getByRole('checkbox', { name: 'Gives tasks to agents' });
  const before = (await anna()).scopes.assignAgents;
  await tasks.click();
  await until(async () => (await anna()).scopes.assignAgents !== before, 'the tick is saved at once');
  await shot('team-05-person');

  // Dark and phone width.
  await page.emulateMedia({ colorScheme: 'dark' });
  await go(`#/team/${lena.id}`);
  await view.getByLabel('Name', { exact: true }).waitFor();
  await shot('team-06-agent-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(390, 844);
  await page.waitForTimeout(800);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(await overflow() <= 0, 'the agent page fits at 390 px');
  await shot('team-07-phone-agent');
  await go('#/settings/team');
  await page.locator('.team-nav .team-row').first().waitFor();
  assert.ok(await overflow() <= 0, 'the list fits at 390 px');
  await shot('team-08-phone-list');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
