// Electron window check of a step held inside a chat turn (task 24.1.16, 11.12.2026 – a tester's older-person run on
// 0.3.53: the held step ran in the chat turn and the chat showed only the live bar; the card was in Tasks, behind a notice,
// with five choices). Demo engine, isolated profile, Secure mode (set in Settings, commands ask):
//   * the person is in the chat: under the live bar stands the step's card – the same to-do as under Tasks – with
//     Allow once, No and More; "Always: …" and "Switch to Trust AI" only after More; no "Settings › Security" line;
//   * the same at phone width (390x844), the card whole and above the composer;
//   * "Allow once" there: the card goes, she stays in the chat, the command runs, nothing waits under Tasks;
//   * a second held step answered from its row under Tasks opens the chat that asked.
// SCREENSHOTS=<dir> keeps the screenshots.
// Run: node --test test/ui/held-step-window.test.mjs (needs a fresh build of main, preload, runtime and ui).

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

test('a step held in a chat turn: its card stands in the chat under the live bar – Allow once, No, More – and Allow once goes on there', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-held-'));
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
  const chat = await rpc.call('chats.create', { title: 'My documents', agentIds: [manager.id] });
  const inChat = () => page.evaluate((id) => location.hash === `#/chat/${id}`, chat.id);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'List them [[tool:shell.exec {"command":"echo listed"}]]' });
  await until(async () => (await rpc.call('security.requests')).length === 1, 'the closed switch asks');
  const [request] = await rpc.call('security.requests');

  // The card, in the chat, under the live bar, above the composer: the same to-do as under Tasks.
  const card = page.locator('.held-step');
  await card.waitFor({ timeout: 20_000 });
  assert.equal(await card.getAttribute('data-task-id'), request.todoId, 'one card, one source: the request\'s own to-do');
  const bar = await page.locator('.live-bar').boundingBox();
  const cardBox = await card.boundingBox();
  const composer = await page.locator('.composer').boundingBox();
  assert.ok(bar && cardBox.y >= bar.y + bar.height - 1, `the card stands under the live bar: ${JSON.stringify({ bar, cardBox })}`);
  assert.ok(cardBox.y + cardBox.height <= composer.y + 1, 'and above the composer');
  // Three things in front: Allow once, No, More.
  const front = async () => (await card.locator('.ask-answers > .w-choice > .w-options').first().locator('button').allTextContents()).map((text) => text.trim());
  assert.deepEqual(await front(), ['Allow once', 'No', 'More']);
  assert.equal(await card.getByText(/^Always: /).count(), 0, 'no "Always" before More');
  assert.equal(await card.getByRole('button', { name: 'Switch to Trust AI' }).count(), 0, 'no Trust switch before More');
  assert.doesNotMatch(await card.textContent(), /Settings › Security/, 'no Settings line on the card');
  assert.match(await card.textContent(), /Secure mode is on/, 'the reason stays, in one line');
  // One notice, not two: the card is the notice – no toast beside it – and the live line says what the run waits for, not "Running …".
  const toast = page.locator('[data-notice^="toast-"]');
  await page.waitForTimeout(800); // a toast, if one were coming, has come by now
  assert.equal(await toast.count(), 0, 'no toast in the chat that shows the card');
  assert.equal((await page.locator('.live-bar-text').first().textContent()).trim(), 'Waits for you: allow a step', 'the live bar says it waits for the person');
  assert.doesNotMatch(await page.locator('.chat-sub').textContent(), /Running/, 'and so does the header');
  await shot('held-01-chat-card');
  const more = card.locator('.w-more');
  await more.click();
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  await card.getByRole('radio', { name: /^Always: / }).first().waitFor({ timeout: 5_000 });
  await card.getByRole('button', { name: 'Switch to Trust AI' }).waitFor({ timeout: 5_000 });
  await shot('held-02-chat-more');
  await more.click(); // closed again

  // Phone width: the card whole, above the composer.
  await size(390, 844);
  await page.waitForTimeout(600);
  const phoneCard = await card.boundingBox();
  const phoneComposer = await page.locator('.composer').boundingBox();
  assert.ok(phoneCard.x >= 0 && phoneCard.x + phoneCard.width <= 390, `the card is whole at 390: ${JSON.stringify(phoneCard)}`);
  assert.ok(phoneCard.y + phoneCard.height <= phoneComposer.y + 1, 'above the composer at 390');
  assert.deepEqual(await front(), ['Allow once', 'No', 'More']);
  assert.equal(await toast.count(), 0, 'no toast at 390 either');
  await shot('held-03-phone-card');
  await card.locator('.w-more').click();
  await card.getByRole('button', { name: 'Switch to Trust AI' }).scrollIntoViewIfNeeded();
  await shot('held-04-phone-more');
  await size(1280, 820);
  await page.waitForTimeout(400);

  // Allow once in the chat: the card goes, she stays here, the command runs.
  await card.getByRole('radio', { name: 'Allow once' }).click();
  await until(async () => (await rpc.call('security.requests')).length === 0, 'the click answers the request');
  await card.waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(await inChat(), true, 'no jump: still in the chat');
  const ran = async (word) => {
    const { runs, items } = await rpc.call('agents.log', { id: manager.id });
    const mine = new Set(runs.map((run) => run.id));
    return items.some((item) => mine.has(item.runId) && item.kind === 'tool_result' && word.test(JSON.stringify(item)) && !/BLOCKED/.test(JSON.stringify(item)));
  };
  await until(() => ran(/listed/), 'the command ran');
  assert.equal((await rpc.call('tasks.get', { id: request.todoId })).status, 'done', 'answered in the chat: the to-do under Tasks is done too');
  await shot('held-05-after-allow');

  // A second held step answered from its row under Tasks: the chat that asked opens.
  await until(async () => (await rpc.call('agents.list')).find((agent) => agent.id === manager.id)?.status !== 'working', 'the first turn ended', 30_000).catch(() => undefined);
  // While another chat is open the notice still comes: the person is not where the card stands.
  const other = await rpc.call('chats.create', { title: 'Something else', agentIds: [manager.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, other.id);
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'And sort them [[tool:shell.exec {"command":"echo sorted"}]]' });
  await until(async () => (await rpc.call('security.requests')).length === 1, 'the second step asks');
  const [second] = await rpc.call('security.requests');
  await until(async () => (await toast.count()) === 1, 'the notice shows while another chat is open');
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const row = page.locator(`[data-task-id="${second.todoId}"] .ask-card`);
  await row.waitFor({ timeout: 15_000 });
  await row.getByRole('radio', { name: 'Allow once' }).click();
  await until(inChat, 'Allow once under Tasks opens the chat that asked');
  await until(() => ran(/sorted/), 'the second command ran');
  await shot('held-06-from-tasks-back-in-chat');
  assert.deepEqual(errors, []);
});
