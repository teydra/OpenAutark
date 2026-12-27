// Electron window check of the marks an agent gives its line (Stanislaus, 25.12.2026; rules in src/shared/text/chat-marks.ts)
// with the fake engine in an isolated profile, at PC and at phone width, dark and light:
//   * ":finished:" at the start of a text: the chat list shows our green sign instead of the number, the chat shows it big
//     alone or before its words; a silent message after it leaves the sign, a normal one brings the number back;
//   * a silent message: the list shows its first sentence and counts nothing, the chat shows that sentence, fades the rest
//     and opens it in place, also when a search hit leads there; a short one and one with a question stand whole;
//   * a mark that would be wrong (a question to the person, a silent message) sends nothing;
//   * a message of one emoji is drawn bigger; all of it is the same after the window was loaded anew.
// Run: npm run build && node --test test/ui/chat-marks-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const FIRST = 'The photos of the bakery are on the new page now.';
const REST = 'I cut each of them to the same size and made them smaller, so the page opens fast on a phone too. The old ones are kept in the folder "photos-old". '
  + 'Two of them were dark, and I made them a little brighter. The picture of the oven stands at the top, the shop window comes second, and the team is at the end of the page.';

test('an agent\'s finished sign and silent message, in the list and in the chat', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-chat-marks-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' });
  env.WORKFORCE_FEEDBACK_RECEIVER = path.join(profile, 'no-receiver.json');
  let rpc;
  const app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile, 60_000);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, preferences: { theme: 'dark' } });
  const until = async (what, check) => {
    for (let i = 0; i < 120; i++) { const hit = await check(); if (hit) return hit; await sleep(500); }
    throw new Error(`waited 60 s for ${what}`);
  };
  const width = (w, h) => app.evaluate(({ BrowserWindow }, [x, y]) => {
    const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setContentSize(x, y);
  }, [w, h]);
  const shot = async (name) => { // once every movement that ends has ended: a sign half drawn shows nothing
    await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter((move) => move.effect?.getComputedTiming().endTime !== Infinity).map((move) => move.finished.catch(() => undefined))).then(() => undefined),
      new Promise((done) => { setTimeout(done, 3000); }),
    ]));
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
  };

  // The agent writes into "Bakery website" while the person has "Office" open: its own answers stay in "Office".
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const office = await rpc.call('chats.create', { title: 'Office', agentIds: [manager.id] });
  const bakery = await rpc.call('chats.create', { title: 'Bakery website', agentIds: [manager.id] });
  const lines = async (chat) => (await rpc.call('messages.list', { conversationId: chat.id, limit: 100 })).filter((line) => line.authorId === manager.id && line.kind === 'text');
  /** One chat.send of the agent into "Bakery website"; its answer in "Office" shows that the turn is through. */
  const send = async (args) => {
    const [before, answers] = [(await lines(bakery)).length, (await lines(office)).length];
    await rpc.call('messages.send', { conversationId: office.id, body: `Please [[tool:chat.send ${JSON.stringify({ to: bakery.id, ...args })}]]` });
    await until(`the turn that sends "${args.text.slice(0, 40)}"`, async () => (await lines(office)).length > answers);
    return (await lines(bakery)).slice(before);
  };
  const row = page.locator('.chat-row', { hasText: 'Bakery website' }).first();
  const sign = row.locator('.finished-sign');
  const badge = row.locator('.unread-badge');
  const preview = () => row.locator('.row-preview').innerText();
  const openChat = async (name) => { await page.locator('.chat-row', { hasText: name }).first().locator('.chat-row-open').click(); };

  // ---- the list: number, sign, sign and first sentence, number again
  await width(1280, 860);
  await page.evaluate(() => { location.hash = '#/chats'; });
  await openChat('Office');
  await send({ text: 'The header is ready, the photos come next.' });
  await until('the number', async () => (await badge.count()) === 1 && (await badge.innerText()) === '1');
  assert.equal(await sign.count(), 0);

  const [done] = await send({ text: ':finished: The new page is online.' });
  assert.equal(done.meta.finished, true);
  assert.equal(done.body, '✅ The new page is online.', 'a device without the sign shows a green check');
  await until('the green sign', async () => (await sign.count()) === 1);
  assert.equal(await badge.count(), 0, 'the sign stands instead of the number');
  assert.equal(await preview(), 'The new page is online.');
  await shot('01-list-finished-dark');

  const [silent] = await send({ text: `${FIRST} ${REST}`, quiet: true });
  assert.equal(silent.silent, true);
  await until('the silent message\'s first sentence', async () => (await preview()) === FIRST);
  assert.equal(await sign.count(), 1, 'a silent message leaves the sign');
  await shot('02-list-silent-dark');
  await page.reload();
  await row.waitFor({ timeout: 60_000 });
  await until('the same after a new load', async () => (await preview()) === FIRST && (await sign.count()) === 1 && (await badge.count()) === 0);

  assert.deepEqual(await send({ text: ':finished: All done.', quiet: true }), [], 'a silent message carries no sign: nothing goes out');
  const question = '```ui\n{"type":"choice","title":"Which logo?","options":[{"label":"Bread"},{"label":"Wheat"}]}\n```';
  assert.deepEqual(await send({ text: `:finished: Nearly.\n\n${question}` }), [], 'a question to the person carries no sign: nothing goes out');

  await send({ text: 'One thing is open: the phone number on the page is an old one.' });
  await until('the number again', async () => (await badge.count()) === 1 && (await badge.innerText()) === '3');
  assert.equal(await sign.count(), 0, 'a normal message brings the number back');
  assert.match(await preview(), /^One thing is open/);

  // ---- the chat: the sign before its words, the fold, a short silent message, the sign alone, one emoji
  await send({ text: 'The page loads in one second.', quiet: true });
  await send({ text: ':finished:' });
  await send({ text: '🎉' });
  await send({ text: `The shop window can carry two pictures. ${REST}\n\n${question}`, quiet: true });
  await openChat('Bakery website');
  const message = (text) => page.locator('.chat-view article.message.agent', { hasText: text }).first();
  await message('The new page is online.').locator('.finished-line .finished-sign').waitFor({ timeout: 20_000 });
  assert.ok(!(await message('The new page is online.').innerText()).includes('✅'), 'our sign stands there, not the emoji');
  const fold = message(FIRST).locator('.silent-fold');
  const more = message(FIRST).locator('.silent-fold-more');
  const height = () => fold.evaluate((node) => node.offsetHeight);
  await until('the fold', async () => /\bfolded\b/.test(await fold.getAttribute('class')));
  const closed = await height();
  const clear = await fold.evaluate((node) => Number.parseFloat(getComputedStyle(node).getPropertyValue('--clear')));
  const line = await fold.evaluate((node) => Number.parseFloat(getComputedStyle(node.querySelector('p')).lineHeight));
  assert.ok(clear >= line * 0.8 && clear < line * 2.5, `the first sentence stands clear, one line or two: ${clear} px at ${line} px a line`);
  assert.equal(await message('The page loads in one second.').locator('.silent-fold-more').count(), 0, 'a short silent message stands whole');
  await message('The shop window can carry two pictures.').getByText('Which logo?').first().waitFor({ timeout: 20_000 });
  assert.equal(await message('The shop window can carry two pictures.').locator('.silent-fold').count(), 0, 'a question never folds away');
  assert.equal(await page.locator('.chat-view .message-content > .finished-sign').count(), 1, 'the sign alone');
  await until('the whole check in the sign', async () => page.locator('.chat-view .message-content > .finished-sign path').evaluate((node) => Number.parseFloat(getComputedStyle(node).strokeDashoffset) === 0));
  const emoji = page.locator('.chat-view .message-content.emoji-only p');
  assert.ok(await emoji.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize)) >= 40, 'one emoji is drawn bigger');
  await message('The new page is online.').scrollIntoViewIfNeeded();
  await shot('03-chat-sign-before-words-dark');
  await fold.scrollIntoViewIfNeeded();
  await shot('03-chat-folded-dark');
  await message(FIRST).locator('.silent-fold-open').click();
  await until('the open text', async () => (await height()) > closed + 20);
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  await shot('04-chat-open-dark');
  await more.click();
  await until('folded again', async () => (await height()) === closed);
  await page.getByRole('button', { name: 'Search chats' }).click();
  await page.locator('.sidebar .frame-header-search').fill('the shop window comes second');
  await page.locator('.search-hit', { hasText: 'Bakery website' }).last().click();
  await until('the text a search hit leads to', async () => (await height()) > closed + 20);
  await page.locator('.sidebar .frame-header-search').press('Escape');
  await more.click();
  await until('folded once more', async () => (await height()) === closed);

  // ---- phone width, light
  await rpc.call('settings.update', { preferences: { theme: 'light' } });
  await width(390, 844);
  await page.locator('.mobile-shell .chat-view .silent-fold').first().waitFor({ timeout: 20_000 }); // the phone layout draws the chat anew: before it, the fold is the wide one
  await until('the fold at phone width', async () => /\bfolded\b/.test(await fold.getAttribute('class')));
  await fold.scrollIntoViewIfNeeded();
  await shot('05-phone-chat-light');
  await page.evaluate(() => { location.hash = '#/chats'; });
  await row.waitFor({ timeout: 20_000 });
  await send({ text: ':finished: The phone number is right now.' });
  await until('the green sign at phone width', async () => (await sign.count()) === 1 && (await badge.count()) === 0);
  await shot('06-phone-list-light');
  await rpc.call('settings.update', { preferences: { theme: 'dark' } });
  await sleep(500);
  await shot('07-phone-list-dark');
});
