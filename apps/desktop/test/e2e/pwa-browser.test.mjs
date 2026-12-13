// The PWA in a real mobile-emulated browser against the headless runtime (demo engine, temp
// profile under test-results/): the page opens on localhost with the profile's own token (identity-sync P5/P8: the browser
// pairing and phone tokens are gone – a phone joins with a code over its link, hosted-iphone.test.mjs; one tier: the
// owner's phone has full access), the Tasks page's lists (Needs you, Yours – tasks rebuild P5) with an answer in a task's
// view, a chat message with the demo reply, the chat's controls on the phone (details, its area of tabs above the composer,
// the Plus and model menus – no permission chip), Settings › Devices › Notifications on the phone, the tab badge, the
// service worker, the offline snapshot and a runtime restart on the same address (the page is handed the new process's
// token: the person token lives in one process only). (A removed phone's locked state is the link's now: the hosted
// shell's "This phone was removed", devices/phones.)
// Uses an installed Chrome or Edge through playwright-core (runtime/browser/channel.ts; force one
// with WORKFORCE_PWA_CHANNEL=msedge|chrome) and skips with a message when neither exists – it
// never downloads a browser. WebSocket frames are tapped by an init script; any 'forbidden'
// answer while the phone boots or tours the chat fails the test.
// Screenshots (light/dark, 390 px) land in test-results/<date>-pwa for the design review.
// Owns: this flow. Never: prints a token, touches real data.
// Run: npm run build && node --test test/e2e/pwa-browser.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { countNow } from '../../src/shared/model/todo-later.ts';
import { MESSAGE_EVENTS, ownPageUrl, startRuntime } from './lib/runtime-client.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = path.join(root, 'test-results', `${new Date().toISOString().slice(0, 10)}-pwa`);

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
/** Browser notices that are not app errors. */
const BENIGN_CONSOLE = [/^Banner not shown/];

/** Runs in every document before the app: records refused calls (by method) and close codes – never frame contents. */
const SOCKET_TAP = `(() => {
  const Native = window.WebSocket;
  const log = { forbidden: [], closes: [] };
  Object.defineProperty(window, '__wfSocketLog', { value: log });
  class Tapped extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      const methods = new Map();
      const send = this.send.bind(this);
      this.send = (data) => {
        try { const frame = JSON.parse(data); if (frame && frame.id !== undefined && typeof frame.method === 'string') methods.set(frame.id, frame.method); } catch {}
        return send(data);
      };
      this.addEventListener('message', (event) => {
        try { const frame = JSON.parse(event.data); if (frame && frame.error && frame.error.code === 'forbidden') log.forbidden.push(methods.get(frame.id) || 'unknown'); } catch {}
      });
      this.addEventListener('close', (event) => log.closes.push(event.code));
    }
  }
  window.WebSocket = Tapped;
})();`;

const socketLog = (page) => page.evaluate(() => {
  const log = window.__wfSocketLog;
  return log ? { forbidden: [...log.forbidden], closes: [...log.closes] } : { forbidden: [], closes: [] };
});

/** Task ids in this device's offline copy (IndexedDB 'workforce-pwa' / kv / 'offline', ui/pwa/device-copy.ts), [] when none. */
const snapshotIds = (page) => page.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open('workforce-pwa', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kv');
  open.onerror = () => resolve([]);
  open.onsuccess = () => {
    const db = open.result;
    try {
      const request = db.transaction('kv', 'readonly').objectStore('kv').get('offline');
      // Einfach-Runde 2 point 14: the copy keeps one task list (the rows of the lists are computed from it).
      request.onsuccess = () => { db.close(); resolve((request.result?.tasks ?? []).map((item) => item.id)); };
      request.onerror = () => { db.close(); resolve([]); };
    } catch { db.close(); resolve([]); }
  };
}));

/** Same-origin scripts and styles this document loaded that the service worker has not cached yet. */
const uncachedAssets = (page) => page.evaluate(async () => {
  const urls = performance.getEntriesByType('resource').map((entry) => entry.name)
    .filter((url) => url.startsWith(location.origin) && /\.(js|css)$/.test(new URL(url).pathname) && !/^\/(sw\.js|sandbox\/)/.test(new URL(url).pathname));
  const missing = [];
  for (const url of new Set(urls)) if (!(await caches.match(url))) missing.push(new URL(url).pathname);
  return missing;
});

/** Re-checks a page condition until it holds; `what` may be a function for a detailed message. */
async function until(check, what, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${typeof what === 'function' ? what() : what}`);
    await delay(250);
  }
}

/** The restarted runtime must listen on the same port: the page's origin (token, snapshot, worker) depends on it. */
async function restartOnPort(dataDir, port) {
  for (let attempt = 1; ; attempt++) {
    const next = await startRuntime({ dataDir, keepData: true, port });
    if (next.port === port) return next;
    await next.stop();
    if (attempt >= 3) throw new Error(`the restarted runtime could not listen on port ${port} again (got ${next.port})`);
    await delay(1000);
  }
}

test('PWA on a phone-sized browser: the own token, the task lists, chat, badge, offline snapshot, restart', {
  timeout: 300_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  await mkdir(shots, { recursive: true });
  const dataDir = await mkdtemp(path.join(shots, 'runtime-'));
  let runtime = await startRuntime({ dataDir, keepData: true });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => undefined);
    await runtime?.stop().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  t.diagnostic(`browser channel: ${channel}; screenshots: ${shots}`);

  // ---------------------------------------------------------------- owner prepares the PC
  const owner = runtime.client;
  const manager = (await owner.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await owner.call('chats.create', { title: 'Phone check', agentIds: [manager.id] });
  await owner.call('events.subscribe', { topics: ['chats', 'tasks', 'org', `chat:${chat.id}`] });
  const choice = await owner.call('tasks.create', { // B-054: a chat-free to-do
    title: 'Pick a thumbnail', to: 'me', at: Date.now() - 60 * 60_000, // overdue: it needs the person now (the badge)
    widget: { type: 'choice', question: 'Which thumbnail?', options: ['Bright', 'Dark'] },
  });
  // "AI helps" off: the person's own note under Yours (tasks P5: else a typed line goes to their assistant)
  await owner.call('settings.update', { day: { aiHelps: false } });
  const [note] = (await owner.call('tasks.addLine', { text: 'Sign the delivery note', clientId: 'e2e-note' })).tasks;
  await owner.call('settings.update', { day: { aiHelps: true } });
  const port = runtime.port;

  // ---------------------------------------------------------------- the phone
  browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: 'light' });
  await context.addInitScript(SOCKET_TAP);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let online = true; // console errors count only while the PC is reachable
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (online && message.type() === 'error' && !BENIGN_CONSOLE.some((pattern) => pattern.test(message.text()))) consoleErrors.push(message.text());
  });
  const clean = (when) => {
    assert.deepEqual(pageErrors, [], `no uncaught page errors (${when})`);
    assert.deepEqual(consoleErrors, [], `no console errors (${when})`);
  };
  const bootChecked = async (when) => {
    await page.locator('.mobile-shell').waitFor({ timeout: 60_000 });
    await delay(1500); // late boot calls (system.info, overlay, done list) settle
    const { forbidden } = await socketLog(page);
    assert.deepEqual(forbidden, [], `no call is refused while the phone boots (${when})`);
  };
  /** A task's row on the Tasks page (Needs you or Yours); a tap opens the task as its chat, pushed (`detail`, Back goes back). */
  const item = (task) => page.locator(`.mobile-shell .tasks-list .todo-row[data-task-id="${task.id}"]`);
  const detail = page.locator('.mobile-shell .chat-view');
  const badgeMatches = async () => {
    const open = countNow(await owner.call('todos.list'), Date.now()); // B-041: the badge counts Needs you
    const want = open === 0 ? '' : open > 99 ? '99+' : String(open);
    await page.waitForFunction((text) => (document.querySelector('.tab-bar .tab-badge')?.textContent ?? '') === text, want, { timeout: 15_000 });
    return want;
  };
  const shoot = async (name, scheme) => {
    await page.emulateMedia({ colorScheme: scheme });
    await delay(400);
    await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
  };

  // 1. The profile's own token: kept by the page, and it leaves the URL.
  await page.goto(ownPageUrl(runtime)); // localhost: a secure context, as over adb reverse
  await bootChecked('first open');
  const kept = await page.evaluate(() => ({ tokenInUrl: location.href.includes('token='), token: Boolean(localStorage.getItem('wf.token')) }));
  assert.equal(kept.tokenInUrl, false, 'the token is removed from the URL');
  assert.equal(kept.token, true, 'the token is kept for the next start');
  await page.evaluate(() => { location.hash = '#/tasks'; }); // the person's own tasks: Needs you, Yours
  await item(choice).waitFor({ timeout: 30_000 });
  await item(note).waitFor();

  // 2. Service worker (localhost is a secure context); an online reload keeps the token and
  //    lets the now-controlled page fill the worker's cache.
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 30_000 });
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope === `${location.origin}/`), true, 'the service worker is registered for the whole app');
  await page.reload();
  await bootChecked('reload');
  await item(note).waitFor({ timeout: 30_000 });
  assert.equal(await badgeMatches(), '1', 'the overdue choice is on the badge, the own note is not');
  clean('boot');
  await shoot('01-for-you', 'light');
  await shoot('01-for-you', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // 3. Needs you: answering a choice in its chat resolves the task for the owner too; back on the list it is gone.
  // 04.12.2026 (a task opens as the normal chat): this is the person's own to-do (made by the owner for 'me'), so its tool
  // stands under its chat's start message
  await item(choice).locator('.todo-open').tap();
  await detail.locator('.task-start-tool .todo-tool .w-option', { hasText: 'Dark' }).tap({ timeout: 15_000 });
  const done = await owner.waitFor('task.upserted', (task) => task.id === choice.id && task.status === 'done', 30_000);
  assert.deepEqual(done.result?.answer, { choice: 'Dark' }, 'the owner sees the phone\'s answer');
  await detail.locator('.chat-header').getByRole('button', { name: 'Back' }).tap();
  await item(note).waitFor({ timeout: 15_000 });
  assert.equal(await item(choice).count(), 0, 'answered, it left the lists');
  assert.equal(await badgeMatches(), '', 'answered, it leaves the badge');

  // 4. Chats → the manager chat → send → the demo reply appears.
  await page.locator('.tab-bar .tab', { hasText: 'Chats' }).tap();
  await page.locator('.chat-row-open', { hasText: 'Phone check' }).tap();
  await page.locator('textarea.composer-input').fill('Hello from the phone');
  await page.locator('.send-button[aria-label="Send"]').tap();
  const sent = await owner.waitFor('message.created', (message) => message.conversationId === chat.id && message.authorId === 'human' && message.body.includes('Hello from the phone'), 30_000);
  const reply = await owner.waitFor(MESSAGE_EVENTS, (message) => message.conversationId === chat.id && message.authorId === manager.id && message.state === 'final' && message.seq > sent.seq, 90_000);
  await page.locator(`article.message.agent[data-message-id="${reply.id}"]`).waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('article.message.human', { hasText: 'Hello from the phone' }).count(), 1, 'the phone shows its own message once');
  clean('chat');
  await shoot('02-chat', 'light');
  await shoot('02-chat', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // 4b. The chat's controls on the phone: details, the Plus menu and the model menu work; no permission chip.
  const panel = page.locator('.chat-panel');
  await page.locator('.chat-title-button').tap();
  await panel.locator('.chat-details').waitFor({ timeout: 15_000 });
  await shoot('02b-chat-details', 'light');
  await shoot('02b-chat-details', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await panel.locator('.chat-panel-top button[aria-label="Close"]').first().tap();
  await panel.waitFor({ state: 'detached' });
  // the chat's area: the row's Chat tabs cell opens it above the composer (a phone has no browser: app tabs only) and closes it
  const tabsCell = page.locator('.chat-header [data-cell="workspace"] button');
  await tabsCell.tap();
  await page.locator('.chat-area .workspace-pane').waitFor({ timeout: 15_000 });
  assert.ok(await page.locator('.composer').isVisible(), 'the composer stays under the area');
  assert.equal(await tabsCell.getAttribute('aria-pressed'), 'true');
  await shoot('02c-chat-area', 'light');
  await shoot('02c-chat-area', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await tabsCell.tap();
  await page.locator('.chat-area').waitFor({ state: 'detached' });

  await page.locator('.composer-plus').tap();
  const plus = page.getByRole('menu', { name: 'Add' });
  await plus.waitFor();
  const plusItems = (await plus.locator('[role="menuitem"] .menu-label > span:first-child').allTextContents()).map((text) => text.trim());
  for (const entry of ['Files & folders', 'Photos & videos', 'Take photo', 'Record audio', 'Record video', 'Task']) assert.ok(plusItems.includes(entry), `Plus offers ${entry}: ${plusItems.join(' | ')}`);
  await page.keyboard.press('Escape');
  await plus.waitFor({ state: 'detached' });

  await page.locator('.composer-actions .model-chip').tap();
  await page.getByRole('menu', { name: 'Model' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.composer-actions .permission-chip').count(), 0, 'no permission chip');
  await delay(800); // answers of calls the tour started
  assert.deepEqual([...new Set((await socketLog(page)).forbidden)], [], 'no control of the chat tour is refused');
  clean('chat tour');

  // 4c. Settings › Devices on the phone – notifications are "on" only when the PC holds this browser's subscription
  //     (asked with pwa.pushConfig, allowed for every paired device); before that the row offers "Turn on".
  await page.evaluate(() => { location.hash = '#/settings/devices'; });
  const devices = page.locator('#settings-this-phone');
  await devices.waitFor({ timeout: 15_000 });
  await devices.locator('.set-row', { hasText: 'Notifications' }).locator('button', { hasText: 'Turn on' }).waitFor({ timeout: 15_000 });
  await delay(500);
  assert.deepEqual([...new Set((await socketLog(page)).forbidden)], [], 'pwa.pushConfig is allowed for the phone');
  assert.equal((await owner.call('pwa.pushConfig')).subscribed, false, 'no subscription stored for this browser yet');
  await devices.scrollIntoViewIfNeeded();
  await shoot('02e-this-browser', 'light');
  await shoot('02e-this-browser', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  clean('this browser');

  // 5. Offline: the snapshot holds the open item and a snoozed one (it waits under Yours' "Later"), every loaded
  //    asset is cached; stop the PC, reload. Round Schlank 26.11.2026: the copy is written when the page is put away or
  //    left or the connection goes, no longer while it is in use – so each look leaves the page first (pagehide).
  const nap = await owner.call('tasks.create', { title: 'Water the plants', to: 'me' });
  await owner.call('todos.snooze', { id: nap.id, minutes: 60 });
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await item(note).waitFor({ timeout: 15_000 });
  await until(async () => {
    await page.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
    const ids = await snapshotIds(page);
    return ids.includes(note.id) && ids.includes(nap.id); // the answered one may stay as a finished task; the reload below shows it is not listed
  }, 'the offline snapshot of the task lists');
  let missing = [];
  await until(async () => { missing = await uncachedAssets(page); return missing.length === 0; }, () => `the service worker to cache ${missing.join(', ')}`);
  online = false;
  await runtime.stop();
  runtime = undefined;
  await page.reload();
  // 19.11.2026 (Sicher-Runde D1–D3): the whole frame comes back with the last data – the lists' rows, the three tabs – and
  // one calm status line says the PC is away; no read-only screen, no Forget.
  await item(note).waitFor({ timeout: 30_000 });
  assert.equal(await item(choice).count(), 0, 'the answered item is not in the offline copy');
  assert.deepEqual(await page.locator('.mobile-shell .tab-bar .tab-label').allTextContents(), ['Tasks', 'Chats', 'Meetings'], 'the primary tabs stay available offline');
  const line = page.locator('.status-note[data-notice="connection"]');
  await line.waitFor({ timeout: 30_000 });
  assert.match(await line.locator('.status-text').textContent(), /not reachable · reconnecting by itself · as of /);
  assert.equal(await line.getByRole('button', { name: /Forget/ }).count(), 0, 'no Forget on the unreachable path');
  await shoot('03-offline', 'light');
  await shoot('03-offline', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // 6. Restart on the same address: the page goes live again without a reload. Its kept token is the stopped process's
  //    person token, which lives in that process only (runtime/cli.ts) – the new one closes it with 4404 –, so the page
  //    is handed the new process's token where it keeps one (localStorage 'wf.token', ui/lib/rpc-token.ts reads it at
  //    every attempt).
  runtime = await restartOnPort(dataDir, port);
  await page.evaluate((token) => { localStorage.setItem('wf.token', token); window.dispatchEvent(new Event('online')); }, runtime.token); // 'online' skips the backoff
  await bootChecked('after restart');
  await item(note).waitFor({ timeout: 30_000 });
  await page.locator('.status-note[data-notice="connection"]').waitFor({ state: 'detached', timeout: 30_000 }); // the line goes once the PC answers
  assert.deepEqual(pageErrors, [], 'no uncaught page errors (restart)');

  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
});
