// Electron window check of R10 and R40 at phone width (the mobile shell) with the fake engine in an isolated profile:
//   * a finger that swipes the agent's answer towards the right pulls it along: the message moves with the finger and a
//     reply arrow fades in (data-reply-pull "on"), at the swipe's length it is "armed"; the release lets it slide back and
//     the composer shows "Replying to <Manager>"; a touch that starts vertical (a scroll) pulls nothing;
//   * the phone's Browser sheet and the split-part page end their top row with the feedback cell (placeholder or button –
//     the same box either way, feedback/cell.tsx);
//   * no horizontal page scroll while a message is pulled; screenshots light and dark; no renderer errors.
// Touches go through the DevTools protocol (Input.dispatchTouchEvent) with touch emulation on.
// Run: npm run build && node --test test/ui/phone-swipe-reply-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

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

test('phone: swipe a message to reply pulls it along with an arrow; feedback cell on the browser sheet and the split page', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-swipe-reply-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' });
  env.WORKFORCE_FEEDBACK_RECEIVER = path.join(profile, 'no-receiver.json'); // never a letter into the real mailbox
  const app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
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
  await app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setMinimumSize(320, 480);
    win.setContentSize(390, 844);
  });
  const shot = async (name) => { await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  /** One touch step, then a frame or three: the page gets moves once per frame (a second move in the same frame replaces the first). */
  const touch = async (type, x, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await page.waitForTimeout(50);
  };

  // ---- a chat with the agent's answer
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Launch plan', agentIds: [manager.id] });
  await rpc.call('events.subscribe', { topics: ['chats', `chat:${chat.id}`] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.mobile-shell .message-scroller').waitFor({ timeout: 15_000 });
  const sent = await rpc.call('messages.send', { conversationId: chat.id, body: 'Plan the launch for Friday' });
  const answer = await rpc.waitFor('message.created', (message) => message.conversationId === chat.id && message.authorId === manager.id
    && message.state === 'final' && message.seq > sent.seq, 60_000);
  const item = page.locator(`article.message[data-message-id="${answer.id}"]`);
  await item.locator('.message-content').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(300);
  const box = await item.locator('.message-content').boundingBox();
  const x0 = 80;
  const y0 = Math.round(box.y + Math.min(box.height / 2, 20));
  const pull = () => item.evaluate((el) => ({ state: el.getAttribute('data-reply-pull'), transform: getComputedStyle(el).transform, arrow: Number(getComputedStyle(el, '::after').opacity) }));

  // ---- swipe towards the right: the message follows the finger, the arrow fades in, at the swipe's length it is armed
  await touch('touchStart', x0, y0);
  await touch('touchMove', x0 + 10, y0);
  await touch('touchMove', x0 + 40, y0);
  const half = await pull();
  await touch('touchMove', x0 + 40, y0 + 1); // the same place again: the screenshot below waits, a held finger stays where it is
  await shot('swipe-reply-01-pulling-light');
  assert.equal(half.state, 'on', 'the message is on its way to a reply');
  assert.match(half.transform, /matrix\(1, 0, 0, 1, 40, 0\)/, `it follows the finger (${half.transform})`);
  assert.ok(half.arrow > 0.4 && half.arrow < 1, `the arrow fades in (${half.arrow})`);
  await touch('touchMove', x0 + 70, y0);
  await touch('touchMove', x0 + 90, y0);
  await page.waitForFunction((id) => document.querySelector(`article.message[data-message-id="${id}"]`)?.getAttribute('data-reply-pull') !== 'on', answer.id, { timeout: 3000 }).catch(() => undefined);
  const armed = await pull();
  await shot('swipe-reply-02-armed-light');
  assert.equal(armed.state, 'armed', 'a release now replies');
  assert.equal(armed.arrow, 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'no horizontal page scroll while pulled');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('swipe-reply-02-armed-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await touch('touchEnd');
  const chip = page.locator('.composer .reply-quote.in-composer');
  await chip.waitFor({ timeout: 5_000 });
  assert.match((await chip.textContent()) ?? '', new RegExp(`Replying to ${manager.name}`));
  assert.equal((await pull()).state, null, 'it lets go on release');
  await page.waitForTimeout(300);
  await shot('swipe-reply-03-replying-light');
  await page.locator('.composer-input').press('Escape');
  await chip.waitFor({ state: 'detached', timeout: 5_000 });

  // ---- a touch that starts as a scroll pulls nothing
  await touch('touchStart', x0, y0);
  await touch('touchMove', x0 + 2, y0 + 30); // past the browser's touch slop (smaller moves never reach the page)
  await touch('touchMove', x0 + 90, y0 + 36);
  assert.equal((await pull()).state, null, 'a scroll never pulls');
  await touch('touchEnd');

  // ---- the feedback cell on the Browser sheet and the split page (the same box as on every phone row)
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const browser = page.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true });
  await browser.click();
  const sheet = page.locator('.phone-pane');
  await sheet.waitFor();
  await page.waitForTimeout(300);
  await shot('feedback-cell-browser-sheet-light');
  assert.equal(await sheet.locator('[data-cell="feedback"]').count(), 1, 'the browser sheet ends its row with the feedback cell');
  await sheet.getByRole('button', { name: 'Close browser', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.evaluate((id) => { location.hash = `#/team/${id}/split/split_gone`; }, manager.id);
  const splitHeader = page.locator('.split-view .split-header');
  await splitHeader.waitFor();
  await page.waitForTimeout(800); // the read answers (a split that is gone: its page says so under the same row)
  await shot('feedback-cell-split-page-light');
  assert.equal(await splitHeader.locator('[data-cell="feedback"]').count(), 1, 'the split page ends its row with the feedback cell');
  assert.deepEqual(errors, []);
  t.diagnostic(`screenshots: ${shots}`);
});
