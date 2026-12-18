// 3.1.240 – Electron window check: a call that starts while the side pane shows a website page. The page is a native view
// laid over the window (main's WebContentsView), so it always paints above HTML; the call bar (calls/CallPill.tsx
// `.global-call-bar`, fixed at the window's right) used to show only a strip of its card under it. Now the placement loop
// (ui/workspace/native-surface.ts) keeps the bar's room:
//   * the call's panel opens by itself over the pane: no visible page view reaches it, so the whole card shows at once;
//   * "Shrink the call" turns it into the pill: the page comes back, and its view lies clear of the pill;
//   * opening the panel again hides the page again. The demo call (localStorage 'autark.demoCall') starts no audio.
// Runs with the other window tests (npm run test:ui); a local fixture server, a temp profile, no real sites.
// Owns: this user path. Never: the person's profile or external websites.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('a call over the side pane\'s page shows its whole card; the page makes room', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-callpane-'));
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Fixture site</title><body style="font:20px system-ui;padding:24px"><h1>Fixture</h1></body>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}/`;
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const ava = await rpc.call('agents.create', { name: 'Ava', role: 'Head of Software', managerId: manager.id });
  const direct = await rpc.call('chats.direct', { memberId: ava.id });
  const chatId = direct.id ?? direct.conversationId;

  // the side pane shows a website page
  const cell = page.locator('.frame-workspace-cell button');
  if ((await cell.getAttribute('aria-expanded')) !== 'true') await cell.click();
  const bar = page.locator('.global-pane .browser-bar');
  await bar.waitFor();
  await page.locator('.global-pane .browser-strip').getByRole('button', { name: 'New tab', exact: true }).click();
  const field = bar.getByRole('textbox', { name: 'Website address' });
  await field.fill(address);
  await field.press('Enter');
  await page.waitForFunction(() => document.querySelector('.global-pane .browser-strip-tab.selected .browser-strip-title')?.textContent === 'Fixture site', null, { timeout: 30_000 });

  /** The window's visible website views as [x, y, width, height] (DIPs, the page's CSS pixels). */
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
    .filter((view) => view.constructor.name === 'WebContentsView' && view.getVisible())
    .map((view) => { const b = view.getBounds(); return [b.x, b.y, b.width, b.height]; }));
  const rectOf = (selector) => page.locator(selector).first().boundingBox();
  const meets = ([x, y, w, h], rect) => x < rect.x + rect.width - 1 && x + w > rect.x + 1 && y < rect.y + rect.height - 1 && y + h > rect.y + 1;
  const settle = async (done) => { // the placement loop answers within a frame or two
    let seen = await views();
    for (let i = 0; i < 60 && !done(seen); i += 1) { await page.waitForTimeout(100); seen = await views(); }
    return seen;
  };
  assert.equal((await settle((seen) => seen.length === 1)).length, 1, 'the page is shown before the call');

  // a call starts in the chat (the demo call: the same call bar, no audio): its panel opens at once
  await page.evaluate((id) => { localStorage.setItem('autark.demoCall', JSON.stringify({ state: 'normal', chat: id })); }, chatId);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chatId);
  const panel = page.locator('.global-call-bar .in-call.panel');
  await panel.waitFor({ timeout: 20_000 });
  const card = await rectOf('.global-call-bar .in-call.panel');
  assert.ok(card && card.height > 300, 'the whole panel is laid out, not a strip');
  const underPanel = await settle((seen) => !seen.some((view) => meets(view, card)));
  assert.deepEqual(underPanel.filter((view) => meets(view, card)), [], `no page view reaches the call card: ${JSON.stringify(underPanel)} vs ${JSON.stringify(card)}`);

  // shrunk to the pill: the page comes back, clear of the pill
  await panel.getByRole('button', { name: 'Shrink the call' }).click();
  const pill = page.locator('.global-call-bar .call-pill');
  await pill.waitFor();
  const pillBox = await rectOf('.global-call-bar .call-pill');
  const back = await settle((seen) => seen.length === 1 && !meets(seen[0], pillBox));
  assert.equal(back.length, 1, `the page is shown again beside the pill: ${JSON.stringify(back)}`);
  assert.equal(meets(back[0], pillBox), false, `the page lies clear of the pill: ${JSON.stringify(back[0])} vs ${JSON.stringify(pillBox)}`);
  assert.ok(back[0][3] > 300, 'the pane\'s page keeps most of its height');

  // opened again: the card is whole again, the page makes room
  await pill.click();
  await panel.waitFor();
  const again = await rectOf('.global-call-bar .in-call.panel');
  const hidden = await settle((seen) => !seen.some((view) => meets(view, again)));
  assert.deepEqual(hidden.filter((view) => meets(view, again)), [], 'no page view reaches the reopened card');
  assert.deepEqual(errors, [], `no renderer errors: ${errors.join(' | ')}`);
});
