// Electron window check of a chat with an open browser tab in the phone layout, 412 × 892. With the fake engine, a temp
// profile and a local page:
//   * the tab takes the messages' place (the owner, 30.12.2026: "so it is the whole chat"), the composer stays where it
//     was and sends; Full view is not in its menu, as it always is;
//   * with little height (a keyboard up) the composer is whole; the header's cell brings the messages back with all their room
//     (a phone's own Back, window.autarkBack, exists only on a phone's page: test/unit/ui/phone-b078.test.ts);
//   * a chat opens on its messages, also when its tab was open when the person left;
//   * on a computer the tab stands beside the messages; where the chat's column is too narrow for both it covers them, with Back.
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

test('phone: the browser tab of a chat is the whole chat, the composer works beside it and its cell brings the messages back', { timeout: 300_000 }, async (t) => {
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

  // ---- the tab opens in the messages' place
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
  await list.waitFor({ state: 'hidden' });
  const bodyBox = await page.locator('.mobile-shell .chat-column').boundingBox();
  const areaBox = await area.boundingBox();
  const composerBox = await composer.boundingBox();
  t.diagnostic(`412x892: tab ${Math.round(areaBox.height)} px (the messages alone ${Math.round(listAlone.height)} px)`);
  assert.ok(Math.abs(areaBox.y - bodyBox.y) <= 1 && areaBox.height >= listAlone.height - 1, `the tab has all the messages' room (${areaBox.height} px)`);
  assert.ok(Math.abs(composerBox.y - composerAlone.y) <= 1 && Math.abs(composerBox.height - composerAlone.height) <= 1, 'the composer stays where it was');
  await area.getByRole('button', { name: 'Browser menu' }).click();
  await page.getByRole('menu', { name: 'Browser menu' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: 'All tabs' }).count(), (await area.locator('.browser-strip-tab').count()) > 1 ? 1 : 0, 'All tabs from two tabs on');
  assert.equal(await page.getByRole('menuitem', { name: /full view/i }).count(), 0, 'nothing to switch');
  await page.keyboard.press('Escape');

  // ---- little height, as with a keyboard up
  await size(412, 480);
  await shot('03-little-height-412x480');
  const low = { area: await area.boundingBox(), composer: await composer.boundingBox() };
  assert.ok(low.area.height >= 200, `the page still shows (${low.area.height} px)`);
  assert.ok(low.composer.y + low.composer.height <= 480, 'the composer is whole');
  await size(412, 892);

  // ---- the composer sends beside the page; closing the tab shows the line among the messages
  await page.locator('.composer-input').fill('Is the door open at nine?');
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.composer-input').value);
  assert.equal(await area.count(), 1, 'the page stays');
  await page.locator('.mobile-shell [data-cell="workspace"] button').click();
  await area.waitFor({ state: 'detached' });
  await list.waitFor();
  await page.locator('article.message', { hasText: 'Is the door open at nine?' }).first().waitFor();
  assert.ok(Math.abs((await list.boundingBox()).height - listAlone.height) <= 1, 'the messages have their room back');
  await shot('04-back-to-the-messages');

  // ---- left with the tab open, the chat opens on its messages
  await page.locator('.mobile-shell [data-cell="workspace"] button').click();
  await area.waitFor();
  await page.evaluate(() => { location.hash = '#/chats'; });
  await area.waitFor({ state: 'detached' });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await list.waitFor();
  assert.equal(await area.count(), 0, 'the messages first');

  // ---- on a computer: beside the messages; a narrow window puts it over them, and Back takes it away
  await size(1280, 800);
  await page.waitForSelector('.shell .chat-header');
  const paneCell = page.locator('.frame-workspace-cell button');
  if ((await paneCell.getAttribute('aria-expanded')) === 'true') await paneCell.click();
  await page.locator('.shell .chat-header [data-cell="browser"] button').click();
  await page.waitForSelector('.shell .chat-column.area-beside > .chat-area');
  await page.waitForTimeout(400);
  const wide = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
    return { column: box('.chat-column'), area: box('.chat-column > .chat-area'), list: box('.chat-column > .message-scroller') };
  });
  assert.ok(Math.abs(wide.area.height - wide.column.height) <= 1, `the column's whole height (${wide.area.height} of ${wide.column.height} px)`);
  assert.ok(wide.area.width >= 480 && wide.list.width >= 370, `both have a readable width (${wide.area.width} and ${wide.list.width} px)`);
  assert.ok(wide.list.right <= wide.area.left + 1, 'side by side');
  await shot('07-desktop-1280x800');
  await size(1000, 800);
  await page.waitForSelector('.shell .chat-column.area-full > .chat-area');
  assert.equal(await page.locator('.shell .message-scroller').isVisible(), false, 'over the messages');
  await shot('08-desktop-1000x800');
  await page.locator('.shell .chat-header').getByRole('button', { name: 'Back', exact: true }).click();
  await page.locator('.chat-area').waitFor({ state: 'detached' });
  await page.locator('.shell .message-scroller').waitFor();
  assert.deepEqual(errors, [], 'no renderer errors');
  t.diagnostic(`screenshots: ${out}`);
});
