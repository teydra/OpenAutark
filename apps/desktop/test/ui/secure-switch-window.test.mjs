// Electron window check of "Switch to Trust AI" on a permission ask (task 3.4.14, 10.12.2026: a first-day user was held
// and the switch was four clicks away). Demo engine, isolated profile, Secure mode (set in Settings, commands ask):
//   * a held step: its card offers the button under Tasks and in the ask's own view, behind the card's "More"
//     (11.12.2026), also at phone width (390x844);
//   * one tap asks Settings' own "Change the mode?" line and nothing changes; Escape takes it back;
//   * "Yes, change it" switches to Trust AI: the ask ends by itself, its card goes and the step runs.
// SCREENSHOTS=<dir> keeps the screenshots.
// Run: node --test test/ui/secure-switch-window.test.mjs (needs a fresh build of main, preload, runtime and ui).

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
const SWITCH = 'Switch to Trust AI';
const QUESTION = 'Trust AI opens everything to the team. Change the mode?';

test('a step held by Secure mode alone: its card switches to Trust AI in two taps and the ask ends by itself', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-switch-'));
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
  const modeNow = async () => (await rpc.call('settings.get')).security?.mode;
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await page.evaluate(() => { location.hash = '#/settings/security'; });
  const mode = page.locator('.sec-mode');
  await mode.waitFor({ timeout: 15_000 });
  await mode.locator('button:not([role="radio"])').click(); // Edit
  await mode.locator('button:not([role="radio"])', { hasText: 'Yes' }).click(); // "Yes, change it"
  await mode.getByRole('radio', { name: 'Secure' }).click();
  await until(async () => (await modeNow()) === 'secure', 'Secure mode is on');

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Documents check', agentIds: [manager.id] });
  const work = await rpc.call('tasks.create', { conversationId: chat.id, title: 'Check the Documents folder', to: manager.id });
  // The task's room is made lazily (its owner's first turn, or the person opening it): open it as TaskChat.tsx does, never race that turn.
  const room = await rpc.call('chats.thread', { taskId: work.id });
  await rpc.call('messages.send', { conversationId: room.id, body: 'Look inside [[tool:shell.exec {"command":"echo moved"}]]' });
  await until(async () => (await rpc.call('security.requests')).length === 1, 'the closed switch asks');
  const [request] = await rpc.call('security.requests');
  assert.equal(request.trustOpens, true);

  // The button stands inside the card, whole, below or beside the answers, at either width.
  const check = async (card, width) => {
    // 11.12.2026 (task 24.1.16): the card shows Allow once, No, More – the switch stands behind More
    const more = card.locator('.w-more'); // the choice's own "More" (the row's menu button is called More too)
    await more.waitFor({ timeout: 15_000 });
    if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
    const button = card.getByRole('button', { name: SWITCH });
    await button.waitFor({ timeout: 15_000 });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    const decline = await card.getByRole('radio', { name: 'No', exact: true }).boundingBox();
    const frame = await card.locator('.ask-answers').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.x + box.width <= frame.x + frame.width + 1, `the button is not cut off at ${width}: ${JSON.stringify({ box, frame })}`);
    assert.ok(box.y >= decline.y + decline.height || box.x >= decline.x + decline.width, 'it never covers an answer');
    assert.equal(await button.evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'its words fit');
    return button;
  };
  const listCard = page.locator('.ask-card', { hasText: /run echo on this PC/i });
  // the ask's page shows the plain sentence as its title (the block does not repeat it); the exact step sits behind Details inside the tool
  const askView = page.locator('.todo-tool', { hasText: 'echo moved' });
  const askPage = () => page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, request.todoId);

  await page.evaluate(() => { location.hash = '#/tasks'; });
  await check(listCard, 1280);
  await shot('switch-01-list');
  await askPage();
  const button = await check(askView, 1280);
  await shot('switch-02-card');

  // One tap only asks; Escape takes the question back.
  await button.click();
  const question = askView.locator('.trust-switch [role="alert"]');
  await question.waitFor({ timeout: 5_000 });
  assert.equal((await question.textContent()).trim(), QUESTION);
  assert.equal(await modeNow(), 'secure', 'nothing switched yet');
  await shot('switch-03-confirm');
  await page.keyboard.press('Escape');
  await question.waitFor({ state: 'detached', timeout: 5_000 });
  assert.equal(await modeNow(), 'secure');

  await size(390, 844);
  await page.waitForTimeout(600);
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await check(listCard, 390);
  const answers = await listCard.locator('.ask-answers').boundingBox();
  const once = await listCard.getByRole('radio', { name: 'Allow once' }).boundingBox();
  assert.ok(once.width >= answers.width - 2, `the stacked answers keep the card's width: ${once.width} of ${answers.width}`);
  await shot('switch-04-phone-list');
  await askPage();
  const phoneButton = await check(askView, 390);
  await shot('switch-05-phone-card');
  await phoneButton.click();
  const yes = askView.getByRole('button', { name: 'Yes, change it' });
  await yes.waitFor({ timeout: 5_000 });
  const yesBox = await yes.boundingBox();
  assert.ok(yesBox.x >= 0 && yesBox.x + yesBox.width <= 390, `"Yes, change it" is whole at 390: ${JSON.stringify(yesBox)}`);
  await shot('switch-06-phone-confirm');

  await yes.click();
  await until(async () => (await modeNow()) === 'trust', 'Trust AI is on');
  await until(async () => (await rpc.call('security.requests')).length === 0, 'the switch ends the ask');
  await until(async () => (await rpc.call('tasks.get', { id: request.todoId })).status === 'done', 'its to-do is done');
  await until(async () => (await page.getByRole('button', { name: SWITCH }).count()) === 0 && (await page.getByRole('radio', { name: 'Allow once' }).count()) === 0, 'the card is gone');
  await shot('switch-07-phone-after');
  await size(1280, 820);
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await page.waitForTimeout(600);
  assert.equal(await page.getByRole('radio', { name: 'Allow once' }).count(), 0, 'nothing waits under Tasks');
  await shot('switch-08-after');
  assert.deepEqual(errors, []);
});
