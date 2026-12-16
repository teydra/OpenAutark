// Electron window check of a security approval answered where the notice leads (benchmark 08.12.2026: toast → Open showed
// the request's text with no buttons, a typed "yes" stayed chat and the agent waited). Demo engine, isolated profile,
// Secure mode (set in Settings, commands ask):
//   * an agent's shell.exec makes a real approval request and its to-do; the person is in the agent's chat;
//   * the notice's Open leads to the to-do's room, which shows the to-do's own choice (the one widget – Tasks page too);
//   * "Allow once" there answers the request: the person is back in the chat that asked, the command runs, the to-do ends
//     and its room says what was answered.
// SCREENSHOTS=<dir> keeps the screenshots.
// Run: node --test test/ui/approval-window.test.mjs (needs a fresh build of main, preload, runtime and ui).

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

test('a security approval: the notice opens the to-do with its choice, "Allow once" there lets the command run', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-approval-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: { ...process.env, WORKFORCE_TEST_DATA: profile, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' },
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 15_000))]);
    try { app.process().kill(); } catch { /* gone already */ }
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  const shot = async (name) => { await page.waitForTimeout(400); await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve()))); await page.screenshot({ path: path.join(shots, `${name}.png`), timeout: 15_000 }); };
  const until = async (check, what, ms = 30_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await check()) return;
      if (Date.now() > end) assert.fail(`timed out: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  // The security mode is the person's own switch: set it the way they do, in Settings › Security (Secure asks before commands).
  await page.evaluate(() => { location.hash = '#/settings/security'; });
  const mode = page.locator('.sec-mode');
  await mode.waitFor({ timeout: 15_000 });
  await mode.locator('button:not([role="radio"])').click(); // Edit
  await mode.locator('button:not([role="radio"])', { hasText: 'Yes' }).click(); // "Yes, change it"
  await mode.getByRole('radio', { name: 'Secure' }).click();
  await until(async () => (await rpc.call('settings.get')).security?.mode === 'secure', 'Secure mode is on');

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Sort the receipts', agentIds: [manager.id] });
  // The person is in ANOTHER chat (in the chat that asked, its card stands there and no notice shows).
  const other = await rpc.call('chats.create', { title: 'Something else', agentIds: [manager.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, other.id);
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Move them [[tool:shell.exec {"command":"echo moved"}]]' });

  await until(async () => (await rpc.call('security.requests')).length === 1, 'the closed switch asks');

  // The notice, while the person is in another chat: Open leads to the to-do.
  // The notice says the plain sentence (3.4.26), not the raw command.
  const line = page.locator('.status-note', { hasText: /run echo on this PC/i }).first();
  await line.waitFor({ timeout: 20_000 });
  await shot('approval-01-notice');
  await line.getByRole('button', { name: 'Open', exact: true }).click();
  await until(() => page.evaluate(() => location.hash.startsWith('#/tasks/')), 'Open leads to the to-do');
  await page.locator('.task-start').waitFor({ timeout: 15_000 });
  await shot('approval-02-opened');

  const asked = await page.evaluate(() => location.hash);
  const tool = page.locator('.task-start-tool');
  const once = tool.locator('button', { hasText: 'Allow once' });
  await once.waitFor({ timeout: 10_000 });
  assert.equal(await page.locator('button', { hasText: 'Allow once' }).count(), 1, 'one widget, once');
  await once.click();
  await until(async () => (await rpc.call('security.requests')).length === 0, 'the click answers the request');
  await until(() => page.evaluate((id) => location.hash === `#/chat/${id}`, chat.id), 'back in the chat that asked');
  await shot('approval-03-back-in-chat');
  await page.evaluate((hash) => { location.hash = hash; }, asked);
  await until(async () => /Allow once/.test((await tool.locator('.todo-finished').textContent().catch(() => '')) ?? ''), 'the room says what was answered', 15_000);
  await shot('approval-04-answered');
  // The waiting call went on: the command ran in the same turn.
  const ran = async () => {
    const { runs, items } = await rpc.call('agents.log', { id: manager.id });
    const mine = new Set(runs.map((run) => run.id));
    return items.some((item) => mine.has(item.runId) && item.kind === 'tool_result' && /moved/.test(JSON.stringify(item)) && !/BLOCKED/.test(JSON.stringify(item)));
  };
  await until(ran, 'the command ran');
  assert.deepEqual(errors, []);
});
