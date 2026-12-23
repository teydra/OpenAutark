// Electron window check of the agent's Activity page (#/team/<agentId>/activity) with the demo engine in an isolated profile:
//   * the newest turn is the first thing on the page – a running turn (a native tool that never ends) above the finished one,
//     with its Stop button; the Now line says it works;
//   * the Context area is one text – the prompt, the tools, the chat of the running turn – with its rail and Copy as file; tools, calls
//     and results stand folded to one row each, a click or Expand all opens them; Stop ends the turn;
//   * the profile's Activity row opens the page and the header's back arrow returns to the profile.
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

test('Activity page: newest turn first, the context to copy, Stop', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-activity-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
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
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Release', agentIds: [manager.id] });
  await rpc.call('events.subscribe', { topics: ['chats', `chat:${chat.id}`, 'org', 'system'] });

  // One finished turn, then one that keeps working.
  const done = rpc.waitFor('message.created', (message) => message.conversationId === chat.id && message.authorId === manager.id && message.state === 'final', 30_000);
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Check the release notes' });
  await done;
  const working = rpc.waitFor('agent.activity', (event) => event.active.some((run) => run.agentId === manager.id && run.conversationId === chat.id), 30_000);
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Ship it [[hang:bash {"command":"deploy --long"}]]' });
  await working;

  // The profile's Activity row opens the page.
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, manager.id);
  // the profile's one Model row names the model that ran – no "Start model", no "Last used"
  await page.locator('.agent-view .profile .profile-field', { hasText: 'Model' }).locator('.select-value:not(.is-empty)').waitFor({ timeout: 15_000 });
  assert.doesNotMatch(await page.locator('.agent-view .profile').innerText(), /Start model|Last used/);
  await page.locator('.agent-view .profile').getByRole('button', { name: 'Activity' }).click();
  const view = page.locator('.agent-activity');
  await view.locator('.log-turn').first().waitFor({ timeout: 15_000 });
  assert.match(await page.evaluate(() => location.hash), /\/activity$/);
  assert.match(await view.locator('.activity-now').textContent(), /\S/);

  // Newest first: the running turn is the first one, the finished one after it.
  await view.locator('.log-turn.status-running').waitFor({ timeout: 15_000 });
  await view.locator('.log-turn.status-done').first().waitFor({ timeout: 15_000 });
  const statuses = await view.locator('.log-turn').evaluateAll((nodes) => nodes.map((node) => node.className));
  assert.match(statuses[0], /status-running/, 'the newest turn is on top');
  assert.ok(await view.locator('.log-turn').first().getByRole('button', { name: 'Stop' }).isVisible(), 'a running turn has its Stop');
  await shot('activity-01-steps');

  // The dispatch to the engine: the latest turn, not the append log or a previous session.
  await view.getByRole('tab', { name: 'Context' }).click();
  const context = view.locator('.activity-context');
  await context.waitFor({ timeout: 15_000 });
  assert.deepEqual(await context.locator('.ctx-stop').allTextContents(), ['Tools', 'System prompt', 'Chat'], 'the rail names the areas in the request\'s order');
  assert.deepEqual(await context.locator('[data-area]').evaluateAll((nodes) => nodes.map((node) => node.dataset.area)), ['tools', 'system', 'chat'], 'one text: each area starts once');
  assert.ok(await context.locator('.ctx-block.tool').count() > 5, 'the offered tools are there');
  assert.equal(await context.locator('h4, h5, .ctx-blocks button').count(), 0, 'no headings, no buttons in the text');
  assert.equal(await context.locator('.ctx-block.tool:not(details)').count(), 0, 'every tool stands folded');
  assert.equal(await context.locator('details.ctx-fold[open]').count(), 0, 'folded at first');
  const tool = context.locator('.ctx-block.tool').first();
  assert.equal(await tool.locator('.ctx-name').textContent(), 'tools 1', 'a folded tool shows its place in the request …');
  assert.match(await tool.locator('.ctx-line').textContent(), /^\S+ \S/, '… then its name and what it does');
  assert.match(await context.textContent(), /Check the release notes[\s\S]*Ship it[\s\S]*bash/, 'the earlier turn, this one and its running call');
  assert.match(await context.textContent(), /about [\d,]+ tokens/);
  await context.locator('.ctx-block.tool > summary').first().click();
  await tool.locator('.ctx-text').waitFor();
  assert.match(await tool.textContent(), /^tools 1 · name: [\s\S]*description:[\s\S]*inputSchema/, 'opened, a tool whole, under the names it was offered with');
  // Expand all opens every fold, Collapse all closes them again.
  const folds = await context.locator('details.ctx-fold').count();
  await context.getByRole('button', { name: 'Expand all' }).click();
  await context.getByRole('button', { name: 'Collapse all' }).waitFor();
  assert.equal(await context.locator('details.ctx-fold[open]').count(), folds, 'Expand all opens every tool, call and result');
  // The rail still marks what is on screen: Expand all keeps the very blocks it marks.
  await context.locator('.ctx-stop', { hasText: 'Chat' }).click();
  await context.locator('.ctx-stop[aria-current]', { hasText: 'Chat' }).waitFor({ timeout: 5_000 });
  await context.locator('.ctx-stop', { hasText: 'System prompt' }).click();
  await context.locator('.ctx-stop[aria-current]', { hasText: 'System prompt' }).waitFor({ timeout: 5_000 });
  await context.locator('.ctx-block.tool > summary').first().click();
  await context.getByRole('button', { name: 'Collapse all' }).click();
  await context.getByRole('button', { name: 'Expand all' }).waitFor();
  assert.equal(await context.locator('details.ctx-fold[open]').count(), 0, 'Collapse all closes them');
  await context.getByRole('button', { name: 'Expand all' }).click();
  await context.getByRole('button', { name: 'Collapse all' }).waitFor();
  assert.equal(await context.locator('details.ctx-fold[open]').count(), folds, 'a fold closed by hand opens again with the next Expand all');
  await context.getByRole('button', { name: 'Collapse all' }).click();
  await context.getByRole('button', { name: 'Expand all' }).waitFor();
  assert.equal(await context.locator('details.ctx-fold[open]').count(), 0, 'and closes with the next Collapse all');
  await context.locator('.ctx-stop', { hasText: 'Chat' }).click();
  await context.locator('.ctx-stop[aria-current]', { hasText: 'Chat' }).waitFor();
  assert.ok(await context.getByRole('button', { name: 'Copy as file' }).isEnabled());
  // Copy as JSON hands over the request itself (Linux has no file clipboard, so the page downloads it).
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { window.copied = blob; return create(blob); };
    HTMLAnchorElement.prototype.click = () => {};
  });
  await context.getByRole('button', { name: 'Copy as JSON' }).click();
  await page.waitForFunction(() => window.copied);
  const copied = JSON.parse(await page.evaluate(() => window.copied.text()));
  assert.match(JSON.stringify(copied), /Ship it/, 'the running turn is in the JSON');
  assert.ok(copied.system && copied.tools.length > 5, 'with the system prompt and the tools');
  await shot('activity-02-context');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('activity-02-context-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Stop ends the running turn.
  await view.getByRole('tab', { name: 'Steps' }).click();
  await view.locator('.log-turn.status-running').getByRole('button', { name: 'Stop' }).click();
  await view.locator('.log-turn.status-running').waitFor({ state: 'detached', timeout: 15_000 });

  // Back returns to the profile.
  await page.getByRole('button', { name: 'Back' }).first().click();
  await page.locator('.agent-view .profile').waitFor();
  assert.deepEqual(errors, [], 'no renderer errors');
});
