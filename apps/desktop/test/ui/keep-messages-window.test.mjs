// How long a chat's messages stay, as a person meets it in the built app (ui/chat/KeepMessages.tsx):
//   * a chat from before the setting with many old messages shows the orange bar with their number; "Keep all" takes the bar away
//     for good, "Remove" asks first, and Cancel there changes nothing;
//   * details › Advanced show the same time;
//   * a chat that starts new says at its very top that messages stay for a month, and lets the person change it there;
//   * screenshots light, dark, 640×480 and at phone width; no sideways scroll, no renderer errors.
// Old rows go straight into the test profile's database, no message can be sent with an old time.
// What goes and when: test/unit/chat/old-lines.test.ts.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const DAY = 86_400_000;

/** `days` read messages, one a day up to yesterday, in a chat as one from before the setting looks. */
function seed(profile, chatId, agentId, days) {
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  try {
    const insert = db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments,
      mentions, priority, state, silent, meta, created_at) VALUES (?, ?, ?, ?, ?, 'text', ?, '[]', '[]', 'normal', 'final', 0, '{}', ?)`);
    const before = Number(db.prepare('SELECT last_seq FROM conversations WHERE id = ?').get(chatId).last_seq);
    for (let i = 1; i <= days; i++) {
      const author = i % 2 ? ['human', 'human'] : [agentId, 'agent'];
      insert.run(`msg_${chatId}_${i}`, chatId, before + i, ...author, `Garden note ${i}`, Date.now() - (days - i + 1) * DAY);
    }
    db.prepare(`UPDATE conversations SET last_seq = ?, last_message_at = ?, settings = json_remove(settings, '$.keep', '$.keepSince') WHERE id = ?`)
      .run(before + days, Date.now() - DAY, chatId);
    db.prepare('UPDATE members SET read_seq = ? WHERE conversation_id = ?').run(before + days, chatId);
  } finally { db.close(); }
}

test('Keep messages: the bar of an old chat, the setting in the details, the line at the top of a new chat', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-keep-messages-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setMinimumSize(320, 400);
    win.setSize(w, h);
  }, [width, height]);
  await size(1280, 820);
  const noSideScroll = async (where) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 1, `no sideways scroll: ${where} (${over}px)`);
  };
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `keep-${name}.png`) }); await noSideScroll(name); };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const make = (title) => rpc.call('chats.create', { title, agentIds: [manager.id] });
  const chats = { garden: await make('Garden'), attic: await make('Attic'), fresh: await make('Fresh start') };
  for (const chat of [chats.garden, chats.attic]) seed(profile, chat.id, manager.id, 280);
  await page.reload(); // no events told the window about the seeded rows: it reads them as after a restart
  await page.waitForSelector('.shell', { timeout: 60_000 });

  const keepOf = async (chat) => (await rpc.call('chats.get', { id: chat.id })).settings.keep;
  const open = async (chat) => { await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id); await page.locator('.message-scroller').waitFor({ timeout: 15_000 }); };
  const bar = page.locator('.keep-bar');
  const dialog = page.locator('.panel-view'); // a confirm shows in the window's one fixed area
  const settle = async (chat, keep) => {
    const end = Date.now() + 10_000;
    while (await keepOf(chat) !== keep && Date.now() < end) await page.waitForTimeout(100);
    assert.equal(await keepOf(chat), keep);
  };

  // The bar of a chat from before: 280 days with one message each, 30 of them within the month.
  await open(chats.garden);
  await bar.waitFor({ timeout: 15_000 });
  assert.match(await bar.innerText(), /^25\d messages here are older than a month\. Remove old ones automatically\?/);
  await shot('01-bar-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('02-bar-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(640, 480);
  await shot('03-bar-640x480');
  await size(390, 844);
  await page.locator('.mobile-shell .keep-bar').waitFor({ timeout: 15_000 });
  await shot('04-bar-phone');
  const tops = await bar.locator('button').evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, `both answers stand side by side (${tops})`);
  await size(1280, 820);
  await page.locator('.shell .keep-bar').waitFor({ timeout: 15_000 });

  // Remove asks first, with the number; Cancel changes nothing.
  await bar.getByRole('button', { name: 'Remove', exact: true }).click();
  await dialog.waitFor({ timeout: 10_000 });
  assert.match((await dialog.locator('.dialog-text').first().innerText()).trim(), /^In a day or two this removes 25\d messages older than a month for good\. After that, old ones go every day\.$/);
  await shot('05-ask-light');
  await dialog.locator('.dialog-actions button', { hasText: /^Cancel$/ }).click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal(await keepOf(chats.garden), undefined);
  assert.equal(await bar.count(), 1, 'the offer still stands');
  await bar.getByRole('button', { name: 'Remove', exact: true }).click();
  await dialog.locator('.dialog-actions button', { hasText: /^Remove$/ }).click();
  await settle(chats.garden, 'month');
  await bar.waitFor({ state: 'detached', timeout: 10_000 });

  // Keep all: no question, and no bar again after a reload.
  await open(chats.attic);
  await bar.waitFor({ timeout: 15_000 });
  await bar.getByRole('button', { name: 'Keep all', exact: true }).click();
  await settle(chats.attic, 'always');
  await bar.waitFor({ state: 'detached', timeout: 10_000 });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await open(chats.attic);
  await page.waitForTimeout(1_500);
  assert.equal(await bar.count(), 0, 'asked once');

  // Details › Advanced show the same time.
  await page.locator('.chat-title-button').click();
  const advanced = page.locator('.chat-advanced');
  await advanced.locator('> button').click();
  const choice = advanced.getByLabel('Keep messages');
  await choice.scrollIntoViewIfNeeded();
  assert.match(await choice.innerText(), /Always/);
  await shot('06-details-light');

  // A new chat says it at its very top, and the time is changed right there. Nothing is old: nobody is asked.
  await open(chats.fresh);
  assert.equal(await keepOf(chats.fresh), 'month', 'a new chat starts with a month');
  const note = page.locator('.keep-note');
  await note.waitFor({ timeout: 15_000 });
  assert.match((await note.innerText()).replace(/\s+/g, ' '), /Keep messages A month Older ones are removed\. This is the standard\./);
  await shot('07-top-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('08-top-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(390, 844);
  await page.locator('.mobile-shell .keep-note').waitFor({ timeout: 15_000 });
  await shot('09-top-phone');
  await size(1280, 820);
  await page.locator('.shell .keep-note').waitFor({ timeout: 15_000 });
  await note.getByLabel('Keep messages').click();
  await shot('10-choice-open');
  await page.getByRole('option', { name: 'A year', exact: true }).click();
  await settle(chats.fresh, 'year');
  assert.doesNotMatch(await note.innerText(), /standard/);

  t.diagnostic(`screenshots: ${shots}`);
  assert.deepEqual(errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text)), [], 'no renderer errors');
});
