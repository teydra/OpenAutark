// Window check of the kept ticks (ui/lib/kept-ticks.ts): a line a device has confirmed shows its two ticks again at once after the
// page is loaded again or the app is closed and opened – never one tick first, also while the PC gives no answer or is away.
// Two real pages with the demo engine: the app's Electron window (reloaded, then the whole app closed and started again on the same
// profile; the PC answers everything but `sync.receipts`), and a phone-width page of a runtime whose sockets are closed (reloaded,
// then closed and opened as a new page). Every state the ticks are drawn in is recorded from the page's first element on, so one
// short flash is seen too. What is kept, for how long and when it goes is in the unit tests (kept-ticks.test.ts).
// Run: npm run build && node --test --import ./test/ui/lib/env.mjs test/ui/kept-ticks-window.test.mjs   SCREENSHOTS=<dir> keeps the
// pictures. Owns: this check. Never: a real phone, a real model call.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { channel } from '../e2e/lib/guest-rig.mjs';
import { connect, ownPageUrl, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const CONFIRMED = ['seen', 'delivered']; // the first line was read by the agent's turn, the quiet one after it only reached the PC

/** In the page, before its own code: each different state the own lines' ticks are drawn in, in order. */
const record = () => {
  window.__ticks = [];
  const look = () => {
    const now = [...document.querySelectorAll('article.message.human')].map((line) => line.querySelector('.receipt')?.classList[1] ?? 'none');
    if (now.length && now.join() !== window.__ticks.at(-1)?.join()) window.__ticks.push(now);
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
};
/** In the app window, before its own code: its questions about ticks get no answer while HOLD is set; all else passes. The window
 *  speaks with its runtime over a MessagePort (ui/lib/rpc.ts), so they are held there. `window.__held` counts them. */
const HOLD = 'test.hold-ticks';
const holdTicks = (key) => {
  window.__held = 0;
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function postMessage(frame, ...rest) {
    if (frame?.method === 'sync.receipts' && sessionStorage.getItem(key)) { window.__held += 1; return; }
    post.call(this, frame, ...rest);
  };
};
const drawn = (page) => page.evaluate(() => window.__ticks);
const states = (page) => page.evaluate(() => [...document.querySelectorAll('article.message.human')].map((line) => line.querySelector('.receipt')?.classList[1] ?? 'none'));
const openChat = (page, id) => page.evaluate((to) => { location.hash = `#/chat/${to}`; }, id);
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };

/** A chat with one read and one delivered own line; its id. */
async function chatWithTicks(rpc) {
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Ticks', agentIds: [manager.id] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Please confirm with OK.' });
  return chat.id;
}
async function confirmed(page, rpc, chat) {
  const lines = page.locator('article.message.human');
  await lines.nth(0).locator('.receipt.seen').waitFor({ timeout: 60_000 });
  await rpc.call('messages.send', { conversationId: chat, body: 'A quiet note after it.', silent: true }); // wakes nobody: it stays delivered
  await lines.nth(1).locator('.receipt.delivered').waitFor({ timeout: 30_000 });
}
const bothLines = (page) => page.locator('article.message.human').nth(1).waitFor({ timeout: 30_000 });

/** The ticks this device keeps for the chat (undefined: none). */
const keptRow = (page, chat) => page.evaluate((key) => new Promise((resolve, reject) => {
  const open = indexedDB.open('workforce-pwa');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const get = open.result.transaction('kv').objectStore('kv').get(key);
    get.onsuccess = () => { open.result.close(); resolve(get.result); };
    get.onerror = () => reject(get.error);
  };
}), `ticks:${chat}`);

test('the app window: loaded again, and closed and started again, it shows two ticks while the PC has not answered', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-kept-ticks-'));
  let app;
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app?.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const errors = [];
  /** The app started on the profile. */
  const start = async () => {
    const since = Date.now();
    app = await electron.launch({
      executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
      env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
    });
    const page = await app.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
    await app.context().addInitScript(record);
    await app.context().addInitScript(holdTicks, HOLD);
    const info = await runtimeInfo(profile, 60_000, since);
    rpc = await connect(info.port, info.token, 'cli');
    return page;
  };
  /** The page loaded again with the receipts held back: what it draws until well after it asked. */
  const againWithoutAnswer = async (page, chat, name) => {
    await page.evaluate((key) => sessionStorage.setItem(key, '1'), HOLD);
    await page.reload();
    await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
    await openChat(page, chat);
    await bothLines(page);
    await page.waitForTimeout(1500);
    await shot(page, name);
    assert.ok(await page.evaluate(() => window.__held) > 0, `${name}: the page asked for its ticks and got no answer`);
    const all = await drawn(page);
    t.diagnostic(`${name}: ${JSON.stringify(all)}`);
    assert.deepEqual(await states(page), CONFIRMED, `${name}: both lines show what was confirmed before`);
    assert.ok(!all.flat().includes('sent'), `${name}: never one tick, not even for a moment: ${JSON.stringify(all)}`);
    await page.evaluate((key) => sessionStorage.removeItem(key), HOLD);
  };

  let page = await start();
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const chat = await chatWithTicks(rpc);
  await openChat(page, chat);
  await confirmed(page, rpc, chat);
  await page.waitForTimeout(500);
  await againWithoutAnswer(page, chat, 'window-loaded-again');

  // answered again: the same ticks, and still never one tick on the way there
  await page.reload();
  await openChat(page, chat);
  await bothLines(page);
  await page.waitForTimeout(1500);
  assert.deepEqual(await states(page), CONFIRMED);
  assert.ok(!(await drawn(page)).flat().includes('sent'));

  const before = await keptRow(page, chat);
  assert.equal(before?.ticks.length, 2, 'the device keeps one small entry for each line');
  rpc.close();
  await app.close();
  page = await start();
  assert.deepEqual(await keptRow(page, chat), before, 'what was kept is there after the app was closed');
  await againWithoutAnswer(page, chat, 'window-started-again');
  assert.deepEqual(errors, []);
});

test('a phone-width page: loaded again, and closed and opened again, it shows two ticks while its PC is away', { timeout: 180_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  // The installed browser, as in the other tests that open the whole page: in Playwright's bare headless shell its tab crashed (25.12.2026).
  const executablePath = process.env.AUTARK_TEST_CHROMIUM;
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : channel ? { channel } : {}), headless: true, args: ['--disable-gpu', '--mute-audio'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await context.addInitScript(record);
  let away = false;
  const sockets = new Set();
  await context.routeWebSocket(/\/ws$/, (ws) => {
    if (away) { ws.close(); return; }
    ws.connectToServer();
    sockets.add(ws);
  });
  const errors = [];
  const said = []; // what the page's console and its failed requests say, for a page that does not open
  const open = async () => {
    const page = await context.newPage();
    page.on('console', (line) => { if (line.type() === 'error') said.push(line.text().slice(0, 300)); });
    page.on('requestfailed', (request) => said.push(`${request.url().split('#')[0]} ${request.failure()?.errorText}`));
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('crash', () => errors.push('the tab crashed'));
    return page;
  };
  const noPc = (page) => page.locator('.chat-sub .chat-away').waitFor({ timeout: 15_000 }); // over an open chat its header says it, not the status line
  const check = async (page, name) => {
    await noPc(page);
    await bothLines(page);
    await page.waitForTimeout(500);
    await shot(page, name);
    const all = await drawn(page);
    t.diagnostic(`${name}: ${JSON.stringify(all)}`);
    assert.deepEqual(await states(page), CONFIRMED, `${name}: both lines show what was confirmed before`);
    assert.ok(all.flat().every((state) => CONFIRMED.includes(state)), `${name}: two ticks from the first drawing on: ${JSON.stringify(all)}`);
  };

  let page = await open();
  await page.goto(ownPageUrl(runtime));
  await page.locator('.mobile-shell').waitFor().catch(async (error) => {
    await shot(page, 'phone-did-not-open').catch(() => undefined); // a crashed tab gives neither picture nor content
    const body = await page.locator('body').innerHTML({ timeout: 2_000 }).catch(() => 'no content');
    throw new Error([error.message, page.url().replace(/#token=.*/, '#token'), ...errors, ...said, body.slice(0, 1500)].join('\n'));
  });
  await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')), null, { timeout: 30_000 });
  const chat = await chatWithTicks(runtime.client);
  await openChat(page, chat);
  await confirmed(page, runtime.client, chat);
  await page.waitForTimeout(2500); // the page's own copy of the chat is written a moment after its last change

  away = true;
  for (const ws of sockets) await ws.close().catch(() => undefined);
  await noPc(page);
  await page.reload();
  await check(page, 'phone-loaded-again');

  await page.close();
  page = await open();
  await page.goto(`http://localhost:${runtime.port}/#/chat/${chat}`);
  await check(page, 'phone-opened-again');
  assert.deepEqual(errors, []);
});
