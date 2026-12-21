// 2.1.93 (owner 21.12.2026: "wenn ein Agent den Browser mit einem Mensch teilt, dann kann der dort nichts rumklicken"):
// real Electron, the app's real runtime and the agent's own browser. The agent opens a local test page in its own browser
// and shows it to the CEO, shared with a colleague (browser.show share). Without pressing Take over:
//   * on the PC the first click on the picture presses the page's button and takes the browser over; typed keys land in
//     the page's field; the agent's next browser call answers that the person has taken over; Hand back wakes it;
//   * until then the status line says what a click (a tap) does, in one readable line (review of PR 918);
//   * inline in the agent's confirm to-do (a card in a list) after Hand back, a wheel turn over the picture scrolls the
//     list and takes nothing, a click there still takes it over, and a quiet hand back from elsewhere takes the
//     keyboard off the picture (review of PR 918);
//   * on the owner's paired phone (a device session) and on a colleague's phone (a person session the browser is shared
//     with), both 390 × 844 with touch, the first tap presses the button and takes it over, Type plus keys land.
// The phones' sessions come from token rows written into the test profile's database, as a pairing leaves them
// (pwa/tokens.ts, people/tokens.ts). Needs Chrome or Edge (the agent's browser and the phone pages) and skips without.
// Screenshots: SCREENSHOTS names the folder. A temp profile, the demo engine, a local fixture server, no real sites.
// Owns: these user paths. Never: prints a token, touches the person's profile or external websites.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const executablePath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const channel = (() => { try { return detectChannel(); } catch { return undefined; } })();
const PERSON_TOKEN = randomBytes(24).toString('hex'); // a test profile hands main the person token (main/runtime-link.ts personTokenOf)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** What each one types: letters that never occur in ids or hex. */
const TYPED = { pc: 'qzkw', owner: 'vxjy', colleague: 'mnop' };

/** The top half is a button, the bottom half a field; both report to this server. */
const PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Shared page</title>
<body style="margin:0">
<button id="go" style="position:fixed;left:0;top:0;width:100vw;height:50vh;font-size:40px" onclick="fetch('/clicked')">Press</button>
<input id="name" aria-label="Name" style="position:fixed;left:0;top:50vh;width:100vw;height:50vh;font-size:40px;box-sizing:border-box" onmousedown="fetch('/field')" oninput="fetch('/typed?v=' + encodeURIComponent(this.value))">
</body>`;

/** Records the session kind and the methods answered 'forbidden' (methods only, never frames). */
const SOCKET_TAP = `(() => {
  const Native = window.WebSocket;
  const log = { forbidden: [], kind: '' };
  Object.defineProperty(window, '__wfSocketLog', { value: log });
  class Tapped extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      const methods = new Map();
      const send = this.send.bind(this);
      this.send = (data) => {
        try { const frame = JSON.parse(data); if (frame && typeof frame.method === 'string') methods.set(frame.id, frame.method); } catch {}
        return send(data);
      };
      this.addEventListener('message', (event) => {
        try {
          const frame = JSON.parse(event.data);
          const method = frame && methods.get(frame.id);
          if (frame && frame.error && frame.error.code === 'forbidden') log.forbidden.push(method || 'unknown');
          if (method === 'session.info' && frame.result && typeof frame.result.kind === 'string') log.kind = frame.result.kind;
        } catch {}
      });
    }
  }
  window.WebSocket = Tapped;
})();`;

test('2.1.93: a shared agent browser takes the first click, tap and keys – the PC, the owner\'s phone and a colleague\'s', { timeout: 540_000, skip: channel ? false : 'no Chrome or Edge here: the agent has no browser' }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-shared-input-'));
  const shots = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(shots, { recursive: true });
  const step = (line) => appendFileSync(path.join(shots, 'progress.log'), `${new Date().toISOString().slice(11, 19)} ${line}\n`);
  const hits = { clicked: 0, field: 0, typed: [] };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    if (url.pathname === '/clicked') hits.clicked++;
    if (url.pathname === '/field') hits.field++;
    if (url.pathname === '/typed') hits.typed.push(url.searchParams.get('v') ?? '');
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end(url.pathname === '/' ? PAGE : '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}/`;

  const app = await electron.launch({ executablePath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  let rpc;
  let browser;
  let db;
  const page = await app.firstWindow();
  t.after(async () => {
    await page.screenshot({ path: path.join(shots, 'last.png'), timeout: 5000 }).catch(() => {});
    await browser?.close().catch(() => {});
    db?.close();
    rpc?.close?.();
    await app.close().catch(() => {});
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  page.setDefaultTimeout(20_000);
  // the status line is readable, not only present: the controls row has a fixed height (four buttons once wrapped it out
  // of the row on a phone) and one line cut "… waits until you hand it back" off in a side pane
  const readable = async (scope, who) => {
    const clipped = await scope.locator('.browser-live-bar').evaluate((bar) => {
      const row = bar.getBoundingClientRect();
      return [...bar.querySelectorAll('[role="status"], .button')]
        .filter((element) => { const box = element.getBoundingClientRect(); return box.top < row.top - 0.5 || box.bottom > row.bottom + 0.5; })
        .map((element) => element.textContent.trim().slice(0, 40));
    });
    assert.deepEqual(clipped, [], `${who}: the status line and the buttons fit the controls row`);
    const line = scope.locator('.browser-live-bar > [role="status"]');
    const whole = await line.evaluate((element) => element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1);
    assert.ok(whole, `${who}: the whole status line is readable, "${await line.textContent()}"`);
  };
  const errors = [];
  page.on('pageerror', (error) => errors.push(`window: ${error.message}`));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON_TOKEN, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { agentIds: [manager.id] });
  const saved = await rpc.call('people.save', { name: 'Anna Berg', title: '', managerId: 'human' });
  const anna = saved.person ?? saved;
  assert.match(anna.id, /^per_/);

  const until = async (what, check, ms = 45_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) assert.fail(`waited for ${what}`);
      await sleep(150);
    }
  };
  /** Sends the agent the directives; returns its answer's text once the turn ended. */
  const agentDoes = async (body) => {
    step(`${manager.name}: ${body.slice(0, 160)}`);
    const sent = await rpc.call('messages.send', { conversationId: chat.id, body: `@${manager.name} ${body}`, mentions: [manager.id] });
    return until(`${manager.name}'s answer`, async () => {
      const messages = await rpc.call('messages.list', { conversationId: chat.id, limit: 30 });
      const answer = messages.find((message) => message.authorId === manager.id && message.seq > sent.seq && message.body && message.state === 'final')?.body;
      if (answer) step(`  → ${answer.replace(/\s+/g, ' ').slice(0, 400)}`);
      return answer;
    }, 90_000);
  };
  const taken = async () => Boolean((await rpc.call('browser.pull', { agentId: manager.id, waitMs: 1000 })).state?.takeover);
  const clicks = async (what, before) => { await until(what, () => hits.clicked > before); step(`${what}: ${hits.clicked} clicks`); };
  const typed = async (what, text) => { await until(what, () => hits.typed.some((value) => value.endsWith(text))); step(`${what}: ${hits.typed.at(-1)}`); };

  // ---- the agent opens the page in its own browser and shows it to the CEO, shared with Anna
  const opened = await agentDoes(`[[tool:browser.open {"url":"${address}"}]]`);
  assert.match(opened, /browser\.open →/, opened.slice(0, 300));
  await until('the page to load in the agent\'s browser', async () => (await rpc.call('browser.list')).length > 0);
  const shown = await agentDoes(`[[tool:browser.show {"share":["${anna.id}"]}]]`);
  assert.match(shown, /browser\.show →/, shown.slice(0, 300));
  assert.equal(await taken(), false, 'nobody has taken the browser over yet');

  // ---- the PC: the CEO's pane shows it live; the first click presses the button, no Take over first
  const cell = page.locator('.frame-workspace-cell button');
  if ((await cell.getAttribute('aria-expanded')) !== 'true') await cell.click();
  const pane = page.locator('.global-pane');
  const picture = pane.locator('.browser-touch img');
  try {
    await picture.waitFor({ timeout: 15_000 });
  } catch {
    await pane.locator('.browser-strip-tab', { hasText: manager.name }).first().locator('.browser-strip-choose').click();
    await picture.waitFor({ timeout: 45_000 });
  }
  await until('the live picture', async () => (await picture.evaluate((img) => img.naturalWidth)) > 0);
  await pane.getByRole('button', { name: 'Take over', exact: true }).waitFor();
  // before anyone has it the status line says what a click does (review of PR 918), in one readable line
  await pane.locator('[role="status"]', { hasText: `a click here pauses ${manager.name}` }).waitFor({ timeout: 20_000 });
  await readable(pane, 'pc, before the takeover');
  await page.screenshot({ path: path.join(shots, '01-pc-shared.png') });
  let box = await picture.boundingBox();
  let before = hits.clicked;
  await picture.click({ position: { x: box.width / 2, y: box.height * 0.25 } });
  await clicks('the first click to press the page\'s button', before);
  await until('the takeover', taken);
  await pane.getByRole('button', { name: 'Hand back', exact: true }).waitFor({ timeout: 20_000 });
  await pane.locator('[role="status"]', { hasText: 'You are using' }).waitFor({ timeout: 20_000 });
  await readable(pane, 'pc');
  let field = hits.field;
  await picture.click({ position: { x: box.width / 2, y: box.height * 0.75 } });
  await until('the click to reach the page\'s field', () => hits.field > field);
  await page.keyboard.type(TYPED.pc, { delay: 60 });
  await typed('the keys to land in the page\'s field', TYPED.pc);
  await sleep(800); // the next frame shows them
  await page.screenshot({ path: path.join(shots, '02-pc-using.png') });

  // ---- the agent's next browser call hears that the person uses it; Hand back wakes it
  const refused = await agentDoes('[[tool:browser.snapshot {}]]');
  assert.match(refused, /The person has taken over my browser/, refused.slice(0, 300));
  const runsBefore = new Set((await rpc.call('agents.runs', { id: manager.id, limit: 20 })).map((run) => run.id));
  await pane.getByRole('button', { name: 'Hand back', exact: true }).click();
  await until('the takeover to end', async () => !(await taken()));
  await until('the agent to be woken (a new run)', async () => (await rpc.call('agents.runs', { id: manager.id, limit: 5 })).some((run) => !runsBefore.has(run.id)), 90_000);
  step('the agent was woken by Hand back');
  await pane.getByRole('button', { name: 'Take over', exact: true }).waitFor({ timeout: 20_000 });
  await page.screenshot({ path: path.join(shots, '03-pc-handed-back.png') });
  assert.deepEqual(errors, [], 'no page errors in the window');

  // ---- review of PR 918: the browser inline in the agent's confirm to-do sits in a list that scrolls. Opened there and
  // handed back, a wheel turn over its picture is the list's (not taken, not held) while a click still takes it over
  // an ask says what it is about (catalog.ts askProblem): its notes carry the context
  const asked = await agentDoes(`[[tool:tasks.add ${JSON.stringify({ title: 'Press the test page\'s button', for: 'person', notes: 'The test page\'s button shows that the shared browser reaches the page; I go on once you hand it back.', ask: { type: 'confirm', instructions: 'Press the button, then hand back.', url: address, confirmLabel: 'Done' } })}]]`);
  assert.match(asked, /tasks\.add →/, asked.slice(0, 300));
  const todo = await until(`the confirm to-do (the agent's answer: ${asked.replace(/\s+/g, ' ').slice(0, 300)})`, async () => (await rpc.call('todos.list')).find((task) => task.widget?.type === 'confirm' && task.createdBy === manager.id));
  if ((await cell.getAttribute('aria-expanded')) === 'true') await cell.click(); // the side pane closed: nothing covers the card
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, todo.id);
  const openBrowser = page.getByRole('button', { name: 'Open browser', exact: true }).first();
  try {
    await openBrowser.waitFor({ timeout: 10_000 });
  } catch { // the tool stands in the task's details
    await page.locator('.chat-header .chat-title-button').first().click();
    await openBrowser.waitFor({ timeout: 20_000 });
  }
  await openBrowser.click();
  await until('Open browser to take it over', taken);
  const inline = page.locator('.workspace-screen:not(.global-pane .workspace-screen)').filter({ has: page.locator('.browser-touch') }).first();
  await inline.getByRole('button', { name: 'Hand back', exact: true }).click();
  await until('the to-do\'s takeover to end', async () => !(await taken()));
  const card = inline.locator('.browser-touch[data-list-scroll] img');
  await until('the card\'s live picture', async () => (await card.evaluate((img) => img.naturalWidth)) > 0);
  await inline.locator('[role="status"]', { hasText: `a click here pauses ${manager.name}` }).waitFor({ timeout: 20_000 });
  await page.evaluate(() => { window.__wheels = []; document.addEventListener('wheel', (event) => window.__wheels.push(event.defaultPrevented)); });
  box = await card.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 240);
  await until('the wheel turn over the card', () => page.evaluate(() => window.__wheels.length > 0));
  assert.ok((await page.evaluate(() => window.__wheels)).every((held) => held === false), 'the wheel turn over the card\'s picture stays the list\'s');
  await sleep(1500); // what the turn would have sent is on its way by now
  assert.equal(await taken(), false, 'a wheel turn over the card\'s picture does not take the browser');
  await page.screenshot({ path: path.join(shots, '04-pc-todo-card.png') });
  before = hits.clicked;
  box = await card.boundingBox(); // the list may have scrolled
  await card.click({ position: { x: box.width / 2, y: box.height * 0.25 } });
  await clicks('a click on the card\'s picture to press the page\'s button', before);
  await until('the click to take it over', taken);
  // the takeover ends elsewhere (a quiet hand back, as another device or the to-do's Done gives it) while the picture
  // holds the keyboard: the keyboard leaves the picture, so the next plain key does not take the browser again
  const keyboardInPicture = () => page.evaluate(() => Boolean(document.activeElement?.closest('.browser-touch')));
  await until('the card\'s picture to hold the keyboard while taken over', keyboardInPicture, 10_000);
  await rpc.call('browser.takeover', { agentId: manager.id, on: false, wake: false });
  await until('the card\'s takeover to end elsewhere', async () => !(await taken()));
  await until('the keyboard to leave the card\'s picture', async () => !(await keyboardInPicture()), 10_000);
  assert.deepEqual(errors, [], 'no page errors in the window (to-do card)');

  // ---- the phones: sessions as a pairing leaves them (a device token of the owner's phone, a person token of Anna's)
  await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });
  db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  /** A token row and the device's row in the devices list – a device token counts only with its row (pwa/service.ts authenticate). */
  const tokenRow = (kind, deviceId, scope, name, device) => {
    const token = randomBytes(32).toString('base64url');
    const id = `tok_${randomBytes(8).toString('hex')}`;
    const now = Date.now();
    db.prepare('INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, deviceId, kind, createHash('sha256').update(token, 'utf8').digest('hex'), JSON.stringify(scope), name, now);
    db.prepare(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow)
      VALUES (?, ?, ?, 'client', ?, NULL, '[]', '{}', 'offline', 0, ?, NULL, NULL, ?)`)
      .run(deviceId, name, device.kind, createHash('sha256').update(deviceId).digest('hex'), now, JSON.stringify(device.personId ? { personId: device.personId } : {}));
    return { token, id };
  };
  /** The session's own word on who it is (the page's session.info answer, store.loadAll asks it first). */
  const sessionKind = (phone) => phone.evaluate(() => window.__wfSocketLog.kind);
  browser = await chromium.launch({ channel, headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const phoneUses = async (who, { token, id }, kind) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await context.addInitScript(SOCKET_TAP);
    const phone = await context.newPage();
    try {
      await phoneSteps(who, phone, token, id, kind);
    } catch (error) {
      await phone.screenshot({ path: path.join(shots, `${who}-failed.png`) }).catch(() => {});
      throw error;
    } finally {
      await context.close();
    }
  };
  const phoneSteps = async (who, phone, token, id, kind) => {
    const phoneErrors = [];
    phone.on('pageerror', (error) => phoneErrors.push(error.message));
    await phone.goto(`http://localhost:${info.port}/#token=${token}`); // loopback: a secure transport, as over adb reverse
    await phone.waitForSelector('.mobile-shell', { timeout: 60_000 });
    await until(`${who}: the session to name itself`, async () => Boolean(await sessionKind(phone)));
    const seen = await sessionKind(phone);
    assert.equal(seen, kind, `${who} is a ${kind} session`);
    step(`${who}: signed in as a ${seen} session`);
    await phone.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).tap({ timeout: 30_000 });
    const sheet = phone.locator('.phone-pane');
    const live = sheet.locator('.browser-touch img');
    try {
      await live.waitFor({ timeout: 15_000 });
    } catch {
      await sheet.locator('.browser-strip-tab', { hasText: manager.name }).first().locator('.browser-strip-choose').tap();
      await live.waitFor({ timeout: 45_000 });
    }
    await until(`${who}: the live picture`, async () => (await live.evaluate((img) => img.naturalWidth)) > 0);
    await sheet.getByRole('button', { name: 'Take over', exact: true }).waitFor();
    await sheet.locator('[role="status"]', { hasText: `a tap here pauses ${manager.name}` }).waitFor({ timeout: 20_000 });
    await readable(sheet, `${who}, before the takeover`);
    await phone.screenshot({ path: path.join(shots, `${who}-1-shared.png`) });
    box = await live.boundingBox();
    before = hits.clicked;
    await live.tap({ position: { x: box.width / 2, y: box.height * 0.25 } });
    await clicks(`${who}: the first tap to press the page's button`, before);
    await until(`${who}: the takeover`, taken);
    await sheet.locator('[role="status"]', { hasText: 'tap to click, drag to scroll' }).waitFor({ timeout: 20_000 });
    await readable(sheet, who);
    field = hits.field;
    await live.tap({ position: { x: box.width / 2, y: box.height * 0.75 } });
    await until(`${who}: the tap to reach the page's field`, () => hits.field > field);
    await sheet.getByRole('button', { name: 'Type', exact: true }).tap();
    await phone.keyboard.type(TYPED[who], { delay: 60 });
    await typed(`${who}: Type and keys to land in the page's field`, TYPED[who]);
    await phone.screenshot({ path: path.join(shots, `${who}-2-using.png`) });
    await sheet.getByRole('button', { name: 'Hand back', exact: true }).tap();
    await until(`${who}: the takeover to end`, async () => !(await taken()));
    const forbidden = [...new Set(await phone.evaluate(() => window.__wfSocketLog.forbidden))];
    if (forbidden.length) t.diagnostic(`${who}: refused (not the browser) ${forbidden.join(', ')}`);
    assert.deepEqual(forbidden.filter((method) => method.startsWith('browser.')), [], `${who}: no browser call refused`);
    assert.deepEqual(phoneErrors, [], `${who}: no page errors`);
  };
  await phoneUses('owner', tokenRow('device', 'dev_ownerphone0001', ['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions'], 'Test phone', { kind: 'phone' }), 'device');
  await phoneUses('colleague', tokenRow('person', 'dev_annaphone00001', { personId: anna.id }, 'Anna phone', { kind: 'browser', personId: anna.id }), 'person');
  assert.equal(hits.typed.some((value) => value.includes(PERSON_TOKEN)), false);
});
