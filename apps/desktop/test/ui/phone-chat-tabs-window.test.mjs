// Electron window check of a chat with an open browser tab in the phone layout, 412 × 892 (1.10.5: the tab took the whole
// chat body, so no message of that chat could be read while it was open). With the fake engine, a temp profile and a
// local page:
//   * the tab opens above the messages: the newest line is in view, the list scrolls, the composer stays where it was and
//     sends; a message there still answers to the reply swipe, and the tab stays open;
//   * the tab menu's Full view gives the tab the chat body and Exit full view brings the messages back;
//   * with little height (a keyboard up) messages and composer are still there; closing gives the messages all their room;
//   * the desktop layout keeps its own share.
// Run: npm run build && node --test test/ui/phone-chat-tabs-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.
// Owns: that path. Never: the person's profile or external websites.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('phone: with a browser tab open the messages of the chat stay readable and scrollable, and the composer works', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-phone-tabs-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Venue plan</title><style>:root{color-scheme:light dark}body{font:16px system-ui;padding:24px}</style><h1>Venue plan</h1><p>A local fixture.</p>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 400); win.setContentSize(w, h); }, [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `${name}.png`) }); };

  // ---- a chat with more lines than fit
  await size(412, 892);
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Launch plan', agentIds: [manager.id] });
  await rpc.call('events.subscribe', { topics: ['chats', `chat:${chat.id}`] });
  let sent;
  for (let line = 1; line <= 12; line += 1) {
    sent = await rpc.call('messages.send', { conversationId: chat.id, body: `Point ${line} of the launch\nThe room, the time and who opens the door.\nWrite down what is missing.` });
  }
  const answer = await rpc.waitFor('message.created', (message) => message.conversationId === chat.id && message.authorId === manager.id
    && message.state === 'final' && message.seq > sent.seq, 90_000);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const list = page.locator('.mobile-shell .message-scroller');
  const composer = page.locator('.mobile-shell .composer');
  const newest = page.locator(`article.message[data-message-id="${answer.id}"]`);
  await newest.waitFor();
  await page.waitForTimeout(500);
  const listAlone = await list.boundingBox();
  const composerAlone = await composer.boundingBox();

  // ---- the tab opens: the messages stay
  await page.locator('.mobile-shell [data-cell="workspace"] button').click();
  const area = page.locator('.mobile-shell .chat-area');
  await area.waitFor();
  await area.locator('.browser-strip').getByRole('button', { name: 'New tab', exact: true }).click();
  await area.locator('.new-tab').waitFor();
  const field = area.getByRole('textbox', { name: 'Website address' });
  await field.fill(`http://127.0.0.1:${server.address().port}/`);
  await field.press('Enter');
  await page.waitForFunction(() => document.querySelector('.chat-area .browser-strip-tab.selected .browser-strip-title')?.textContent?.includes('Venue plan'));
  await page.waitForTimeout(400);
  await shot('01-tab-open-412x892-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('02-tab-open-412x892-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.ok(await list.isVisible(), 'the messages show while a tab is open');
  const listBox = await list.boundingBox();
  const areaBox = await area.boundingBox();
  const composerBox = await composer.boundingBox();
  t.diagnostic(`412x892: tab ${Math.round(areaBox.height)} px, messages ${Math.round(listBox.height)} px (alone ${Math.round(listAlone.height)} px)`);
  assert.ok(listBox.height >= 300, `room to read (${listBox.height} px)`);
  assert.ok(areaBox.height >= 250, `room for the page too (${areaBox.height} px)`);
  assert.ok(areaBox.y + areaBox.height <= listBox.y + 1 && listBox.y + listBox.height <= composerBox.y + 1, 'tab, messages, composer – one under the other');
  assert.ok(Math.abs(composerBox.y - composerAlone.y) <= 1 && Math.abs(composerBox.height - composerAlone.height) <= 1, 'the composer stays where it was');
  const inView = await newest.boundingBox();
  assert.ok(inView.y + inView.height > listBox.y && inView.y + inView.height <= listBox.y + listBox.height + 1, 'the newest line is in view');

  // ---- it scrolls, up to the first line and back
  const top = () => list.evaluate((el) => el.scrollTop);
  const atEnd = await top();
  await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2);
  await page.mouse.wheel(0, -200);
  await page.waitForFunction((from) => document.querySelector('.message-scroller').scrollTop < from - 50, atEnd);
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);

  // ---- the reply swipe on a visible message replies; the tab stays open
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const touch = async (type, x, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await page.waitForTimeout(50);
  };
  const words = await newest.locator('.message-content').boundingBox();
  const y = Math.round(words.y + words.height - Math.min(words.height / 2, 12));
  await touch('touchStart', 80, y);
  for (const x of [90, 120, 150, 170]) await touch('touchMove', x, y);
  assert.equal(await newest.getAttribute('data-reply-pull'), 'armed', 'the message follows the finger');
  await touch('touchEnd');
  const quote = page.locator('.composer .reply-quote.in-composer');
  await quote.waitFor();
  assert.equal(await area.count(), 1, 'the tab stays open');
  await page.locator('.composer-input').press('Escape');
  await quote.waitFor({ state: 'detached' });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // ---- the composer sends, and the line shows under the tab
  await page.locator('.composer-input').fill('Is the door open at nine?');
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  const mine = page.locator('article.message', { hasText: 'Is the door open at nine?' }).first();
  await mine.waitFor();
  await page.waitForTimeout(500);
  const listNow = await list.boundingBox();
  const mineBox = await mine.boundingBox();
  assert.ok(mineBox.y + mineBox.height > listNow.y && mineBox.y < listNow.y + listNow.height, 'the sent line is in view');
  await shot('03-sent-under-the-tab');

  // ---- full view on request, and back
  await area.getByRole('button', { name: 'Browser menu' }).click();
  await page.getByRole('menuitem', { name: 'Full view', exact: true }).click();
  await page.waitForSelector('.chat-column.area-full');
  await list.waitFor({ state: 'hidden' });
  assert.ok((await area.boundingBox()).height > areaBox.height + 200, 'the tab has the chat body');
  assert.ok(await composer.isVisible(), 'the composer stays');
  await shot('04-full-view');
  await area.getByRole('button', { name: 'Browser menu' }).click();
  await page.getByRole('menuitem', { name: 'Exit full view' }).click();
  await list.waitFor();
  assert.ok(Math.abs((await area.boundingBox()).height - areaBox.height) <= 1, 'the tab takes its share again');

  // ---- little height, as with a keyboard up
  await size(412, 480);
  await shot('05-little-height-412x480');
  const low = { area: await area.boundingBox(), list: await list.boundingBox(), composer: await composer.boundingBox() };
  assert.ok(low.list.height >= 80, `messages still show (${low.list.height} px)`);
  assert.ok(low.area.height >= 100, `the tab too (${low.area.height} px)`);
  assert.ok(low.composer.y + low.composer.height <= 480, 'the composer is whole');

  // ---- closing gives the messages all their room
  await size(412, 892);
  await page.locator('.mobile-shell [data-cell="workspace"] button').click();
  await area.waitFor({ state: 'detached' });
  assert.ok(Math.abs((await list.boundingBox()).height - listAlone.height) <= 1, 'the messages have their room back');
  await shot('06-tab-closed');

  // ---- the desktop layout keeps its own share of the column
  await page.locator('.mobile-shell [data-cell="workspace"] button').click();
  await area.waitFor();
  await size(1280, 800);
  await page.waitForSelector('.shell .chat-column > .chat-area');
  await page.waitForTimeout(400);
  const wide = await page.evaluate(() => {
    const height = (selector) => document.querySelector(selector).getBoundingClientRect().height;
    return { column: height('.chat-column'), area: height('.chat-column > .chat-area'), list: height('.chat-column > .message-scroller') };
  });
  assert.ok(Math.abs(wide.area - Math.max(220, Math.min(wide.column * 0.48, wide.column - 240))) <= 1, `48 % of the column (${wide.area} of ${wide.column} px)`);
  assert.ok(wide.list >= 100, `the messages under it (${wide.list} px)`);
  await shot('07-desktop-1280x800');
  assert.deepEqual(errors, [], 'no renderer errors');
  t.diagnostic(`screenshots: ${out}`);
});
