// Electron window check of the waiting line (task 24.1.16, 09.12.2026: Sara's Gerda case on 0.3.42 – while a Manager's step
// waited for "Allow once" its work task said only "open" and nothing pointed at the card). Demo engine, isolated profile,
// Secure mode (set in Settings, commands ask):
//   * the Manager works a task whose step (shell.exec) is held: the Tasks list says "Waits for you: allow a step" on that
//     task and the task's header says it too; one tap on the line opens the ask's card, "Allow once" answers it;
//   * the answered ask takes its line with it (list and header), and the step ran.
// At phone width (390x844) the list says it as well. A step held in the chat turn counts for the to-do that turn made
// (10.12.2026). SCREENSHOTS=<dir> keeps the screenshots.
// Run: node --test test/ui/secure-waiting-window.test.mjs (needs a fresh build of main, preload, runtime and ui).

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
const LINE = 'Waits for you: allow a step';

/** A demo company in its own profile with Secure mode on, the Manager, and a chat with them. */
async function secureWindow(t) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-waiting-'));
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
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(w, h); }, [width, height]);
  await size(1280, 820);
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
  await page.evaluate(() => { location.hash = '#/settings/security'; });
  const mode = page.locator('.sec-mode');
  await mode.waitFor({ timeout: 15_000 });
  await mode.locator('button:not([role="radio"])').click(); // Edit
  await mode.locator('button:not([role="radio"])', { hasText: 'Yes' }).click(); // "Yes, change it"
  await mode.getByRole('radio', { name: 'Secure' }).click();
  await until(async () => (await rpc.call('settings.get')).security?.mode === 'secure', 'Secure mode is on');

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Documents check', agentIds: [manager.id] });
  return { page, rpc, errors, size, shot, until, manager, chat };
}

test('a held step: the work task says "Waits for you: allow a step", one tap opens the card, the answer takes the line away', { timeout: 240_000 }, async (t) => {
  const { page, rpc, errors, size, shot, until, manager, chat } = await secureWindow(t);
  const work = await rpc.call('tasks.create', { conversationId: chat.id, title: 'Check the Documents folder', to: manager.id });
  await rpc.call('messages.send', { conversationId: work.id, body: 'Look inside [[tool:shell.exec {"command":"echo moved"}]]' }); // in the task's room: the step is the task's
  await until(async () => (await rpc.call('security.requests')).length === 1, 'the closed switch asks');

  // The Tasks list: the work task says what it waits for; nothing else says "open".
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const row = page.locator('.work-row', { hasText: 'Check the Documents folder' });
  await row.waitFor({ timeout: 15_000 });
  const ask = row.locator('.ai-ask');
  await ask.waitFor({ timeout: 15_000 });
  assert.equal((await ask.textContent()).trim(), LINE);
  await shot('waiting-01-list');

  // The task's own header says it too; one tap leads to the card.
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, work.id);
  const head = page.locator('.chat-head .chat-ask');
  await head.waitFor({ timeout: 15_000 });
  assert.equal((await head.textContent()).trim(), LINE);
  await shot('waiting-02-task-header');
  await head.click();
  assert.ok(await page.evaluate((id) => location.hash === `#/tasks/${id}`, work.id), 'the card stands in this room: the tap stays here');
  assert.ok(await page.locator('.held-step').first().isVisible(), 'and the card is in view');
  const once = page.locator('button', { hasText: 'Allow once' });
  await once.first().waitFor({ timeout: 15_000 });
  await shot('waiting-03-card');

  // Phone width: the list says it as well.
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await size(390, 844);
  await page.waitForTimeout(600);
  await row.locator('.ai-ask').waitFor({ timeout: 15_000 });
  await row.locator('.ai-ask').scrollIntoViewIfNeeded(); // the card above it fills the first screen
  await shot('waiting-04-phone-list');
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, work.id);
  await page.locator('.chat-head .chat-ask').waitFor({ timeout: 15_000 });
  await shot('waiting-05-phone-header');
  await size(1280, 820);
  await page.waitForTimeout(600);

  // The answer from the card takes the line away, and the step ran.
  const todo = (await rpc.call('security.requests'))[0];
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, work.id);
  await page.locator('.chat-head .chat-ask').click();
  await page.locator('button', { hasText: 'Allow once' }).first().click();
  await until(async () => (await rpc.call('security.requests')).length === 0, 'the click answers the request');
  await until(() => page.evaluate((id) => location.hash === `#/tasks/${id}`, work.id), 'back in the work task');
  await until(async () => (await page.locator('.chat-head .chat-ask').count()) === 0, 'the header line is gone');
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await row.waitFor({ timeout: 15_000 });
  await until(async () => (await page.locator('.ai-ask').count()) === 0, 'the list line is gone');
  await shot('waiting-06-answered');
  assert.ok(todo.summary.includes('echo moved'));
  assert.deepEqual(errors, []);
});

// 10.12.2026 (Sara on public 0.3.44): "make yourself a task and list my Documents" – the step is held in the chat turn,
// not in a turn of that task, and the to-do said only "open".
test('asked in chat: the to-do the Manager makes for itself says it waits, while the chat turn holds the step', { timeout: 240_000 }, async (t) => {
  const { page, rpc, errors, shot, chat } = await secureWindow(t);
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Make yourself a task [[tool:tasks.add {"title":"List my Documents","plan":[{"text":"List the folder","done":false}]}]] and list them [[tool:shell.exec {"command":"echo moved"}]]' });
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const row = page.locator('.work-row', { hasText: 'List my Documents' });
  await row.locator('.ai-ask').waitFor({ timeout: 30_000 });
  assert.equal((await row.locator('.ai-ask').textContent()).trim(), LINE);
  await shot('waiting-07-chat-ask-list');
  assert.equal((await rpc.call('security.requests')).length, 1);
  await row.locator('.ai-ask').click();
  await page.locator('button', { hasText: 'Allow once' }).first().waitFor({ timeout: 15_000 });
  assert.deepEqual(errors, []);
});
