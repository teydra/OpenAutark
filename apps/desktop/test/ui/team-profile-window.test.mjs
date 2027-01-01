// Electron window check of the team list (Settings › Team) and the agent and person pages, with the demo engine in an
// isolated test profile: everything is edited where it stands – no dialog, no edit button; the list has no field to add
//   an agent or a person by name (its "+" opens the small window of settings-team-window.test.mjs).
//   * an agent is renamed in place, put under another one, its "System prompt" and "Context" open;
//   * its voice is chosen among those of the provider calls speak with; its speed stays;
//   * the page title is the agent's menu; Archive moves its reports up, "Archived (n)" offers Restore;
//   * a person's permissions are ticked on their page;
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
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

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

  // The team list.
  await go('#/settings/team');
  const list = page.locator('.team-nav');
  await list.locator('.team-row', { hasText: 'Lena' }).waitFor({ timeout: 20_000 });
  assert.equal(await list.getByRole('button', { name: 'Add', exact: true }).count(), 0, 'no Add button or menu');
  await shot('team-01-list');
  // New agent and Add a person have distinct buttons.
  await list.getByRole('button', { name: /^New agent/ }).waitFor();
  assert.equal(await list.getByLabel('New person – their name').count(), 0, 'no name-only person field');
  await list.getByRole('button', { name: /^Add a person/ }).waitFor();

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
  const template = view.getByLabel('Instructions template', { exact: true });
  const original = await template.inputValue();
  const custom = original.replace('# How I work', '# Our way').replace('{{how}}', '{{how}}\nRead the brief first.');
  assert.notEqual(original, custom);
  await template.fill(custom);
  const company = view.getByRole('radio', { name: 'Company default' });
  assert.equal(await company.isDisabled(), true);
  await view.getByRole('button', { name: 'Save for this agent only' }).click();
  await view.getByText('What this agent reads · saved instructions', { exact: true }).click();
  const saved = view.getByLabel('Saved instructions', { exact: true });
  await until(async () => (await saved.inputValue()).includes('Read the brief first.'), 'saved agent edit reaches the preview');
  assert.match(await saved.inputValue(), /# Our way\n/);
  assert.doesNotMatch(await saved.inputValue(), /^# How I work$/m);
  const other = await rpc.call('agents.prompt', { agentId: ravi.id });
  assert.ok(!other.parts.some(({ text }) => text.includes('Read the brief first.')));
  await company.check();
  await until(async () => (await template.inputValue()) === original, 'company draft is independent');
  await template.fill('Company instructions.');
  await view.getByRole('button', { name: 'Save company default' }).click();
  await until(async () => (await rpc.call('agents.prompt', { agentId: ravi.id })).parts[0]?.text === 'Company instructions.', 'second agent follows company');
  assert.match(await saved.inputValue(), /Read the brief first/);
  await view.getByRole('radio', { name: 'This agent only' }).check();
  await view.getByRole('button', { name: 'Use inherited template' }).click();
  await view.getByRole('button', { name: 'Delete this agent’s template' }).click();
  await until(async () => (await saved.inputValue()) === 'Company instructions.', 'agent follows company again');
  await company.check();
  await view.getByRole('button', { name: 'Restore Autark default' }).click();
  await view.getByRole('button', { name: 'Delete company template' }).click();
  await until(async () => (await template.inputValue()) === original, 'reset restores the template');
  await view.getByRole('button', { name: 'System prompt' }).click();
  // Activity: its own page – the steps, newest first, and the context its model has.
  await view.getByRole('button', { name: 'Activity' }).click();
  const activity = page.locator('.agent-activity');
  await activity.getByText('Nothing yet', { exact: false }).or(activity.locator('.log-turn').first()).first().waitFor();
  await shot('team-04-activity');
  await activity.getByRole('tab', { name: 'Context' }).click();
  await activity.locator('.profile-preview, .activity-context').first().waitFor();
  await shot('team-05-activity-context');
  await go(`#/team/${lena.id}`);
  await view.getByLabel('Name', { exact: true }).waitFor();

  // Its voice: only the provider's in use, saved at once with the speed kept; on another provider the one of the same tone.
  const voice = view.getByRole('combobox', { name: 'Voice' });
  await voice.waitFor({ timeout: 10_000 }); // the demo engine is an OpenAI-compatible account, which can speak; no account, no row: profile-model.test.ts
  await rpc.call('settings.update', { voice: { engine: 'codex-live' } });
  await rpc.call('agents.update', { id: ravi.id, patch: { voice: { name: 'alloy' } } });
  await rpc.call('agents.update', { id: lena.id, patch: { voice: { name: 'cedar', speed: 1.1 } } });
  await until(async () => (await voice.textContent()).includes('Cedar'), 'the voice it has now is shown');
  await voice.click();
  const voices = (await page.getByRole('option').allTextContents()).map((text) => text.trim());
  assert.equal(voices.length, 10, voices.join(' | '));
  assert.ok(!voices.some((text) => /Charon|Kore|Puck/.test(text)), 'no voice of the other provider');
  assert.ok(voices.some((text) => /Marin.*Vale in ChatGPT.*Ravi/.test(text)), `Marin sounds like Ravi's Alloy on the plan: ${voices.join(' | ')}`);
  await shot('team-voice-list');
  await page.getByRole('option', { name: /^Coral/ }).click();
  await until(async () => (await get(lena.id)).voice?.name === 'coral', 'the voice is saved');
  assert.equal((await get(lena.id)).voice.speed, 1.1, 'its speed stays');
  for (const theme of ['light', 'dark']) {
    await rpc.call('settings.update', { preferences: { theme } });
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === theme, `${theme} is on`);
    await voice.click();
    await shot(`team-voice-${theme}`);
    await page.keyboard.press('Escape');
  }
  await rpc.call('settings.update', { preferences: { theme: 'system' } });
  await rpc.call('settings.update', { voice: { engine: 'gemini-live' } });
  await until(async () => (await voice.textContent()).includes('Aoede'), 'on Gemini it shows the voice of the same tone');
  assert.equal((await get(lena.id)).voice.name, 'coral', 'the choice itself stays');

  // Whom it reports to.
  await view.getByRole('combobox', { name: 'Reports to' }).click();
  await page.getByRole('option', { name: 'You', exact: true }).click();
  await until(async () => !(await get(lena.id)).managerId, 'reports to you');

  // The title is the agent's menu; Archive moves its report up and the list offers Restore.
  await page.locator('.agent-header .title-menu').click();
  const menu = page.getByRole('menu', { name: 'Lena menu' });
  await menu.waitFor();
  const items = (await menu.locator('[role="menuitem"] .menu-label > span:first-child').allTextContents()).map((text) => text.trim());
  assert.deepEqual(items, ['Message', 'Context', 'Browser', 'Open in side panel', 'Pause', 'Archive']);
  await menu.getByRole('menuitem', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Archive', exact: true }).last().click();
  await until(async () => !!(await get(lena.id)).archivedAt, 'Lena is archived');
  assert.equal((await get(ravi.id)).managerId || undefined, undefined, "Lena's report moved up to her manager (you)");
  // The page leaves Lena by itself, one step back at a time (router.ts leaveGone): an address set meanwhile is taken back by the step still under way.
  await page.waitForFunction(() => location.hash === '#/settings/team', null, { timeout: 15_000 });
  await list.locator('.team-archived-toggle', { hasText: 'Archived (1)' }).click();
  await list.locator('.team-row', { hasText: 'Lena' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
  await until(async () => !(await get(lena.id)).archivedAt, 'restored');

  // A person (joined through the Company ID – made here through the runtime): permissions on their page.
  const joined = await rpc.call('people.save', { name: 'Anna Berg', title: '', managerId: 'human' });
  await go(`#/team/person/${joined.id}`);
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
