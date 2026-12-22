// 22.12.2026: a drop-down in a browser an agent shares, by a real click on the PC's picture and a real tap on the owner's
// phone (390 × 844 with touch): real Electron, the app's real runtime and the agent's own browser on a local test page.
// The entries have colours of their own, so the test does what a person does: it looks for the entry in the picture and
// presses where it sees it. Chrome alone opens the list in a window of the system, which no picture holds
// (shared/model/page-select.ts). On both devices:
//   * the first press on the closed drop-down takes the browser over and its entries are in the picture;
//   * a disabled entry sets nothing and leaves the list open; a press beside the list closes it without a change;
//   * a pick sets the value, the page's own input and change handlers run as for a person's (trusted), the list is gone;
//   * a long list scrolls – by the wheel, by a finger – to its last entry, and that one can be picked;
//   * after Hand back the agent's snapshot has the entry that was picked.
// Needs Chrome or Edge from 135 on (the agent's browser and the phone page) and skips without either. Screenshots:
// SCREENSHOTS names the folder. A temp profile, the demo engine, a local fixture server, no real sites.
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
const PERSON_TOKEN = randomBytes(24).toString('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The entries' colours, far apart: a JPEG shifts them a little. */
const COLOR = { green: [0, 150, 0], off: [200, 0, 200], blue: [0, 0, 220], last: [230, 120, 0] };
const css = (name) => `background:rgb(${COLOR[name].join(',')});color:white`;
/** Where to press, as shares of the picture: the two drop-downs and an empty place beside every list. */
const AT = { colour: [0.2, 0.08], number: [0.8, 0.08], beside: [0.5, 0.95] };
/** Two drop-downs at the top. Each reports what it opened with and its input and change events to this server. */
const PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Drop-downs</title>
<style>body{margin:0} select{position:fixed;top:3vh;height:10vh;width:36vw;font:36px sans-serif}</style>
<select id="colour" aria-label="Colour" style="left:2vw"><option value="">None</option><option value="green" style="${css('green')}">Green</option>
<option value="off" disabled style="${css('off')}">Off</option><option value="blue" style="${css('blue')}">Blue</option></select>
<select id="number" aria-label="Number" style="left:62vw">${Array.from({ length: 60 }, (_, n) => `<option value="${n + 1}"${n === 59 ? ` style="${css('last')}"` : ''}>Entry ${n + 1}</option>`).join('')}</select>
<script>for (const select of document.querySelectorAll('select')) for (const type of ['input', 'change'])
  select.addEventListener(type, (event) => fetch('/event?what=' + encodeURIComponent([select.id, type, event.isTrusted, select.value].join(' '))));</script>`;

test('22.12.2026: a drop-down in a shared agent browser shows its entries and takes a pick – the PC and the owner\'s phone', { timeout: 420_000, skip: channel ? false : 'no Chrome or Edge here: the agent has no browser' }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-shared-select-'));
  const shots = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(shots, { recursive: true });
  const step = (line) => appendFileSync(path.join(shots, 'progress.log'), `${new Date().toISOString().slice(11, 19)} ${line}\n`);
  const events = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    if (url.pathname === '/event') events.push(url.searchParams.get('what') ?? '');
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end(url.pathname === '/' ? PAGE : '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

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
  const errors = [];
  page.on('pageerror', (error) => errors.push(`window: ${error.message}`));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON_TOKEN, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { agentIds: [manager.id] });

  const until = async (what, check, ms = 45_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) assert.fail(`waited for ${what}`);
      await sleep(150);
    }
  };
  /** Sends the agent the directive; returns its answer's text once the turn ended. */
  const agentDoes = async (body) => {
    const sent = await rpc.call('messages.send', { conversationId: chat.id, body: `@${manager.name} ${body}`, mentions: [manager.id] });
    return until(`${manager.name}'s answer`, async () => (await rpc.call('messages.list', { conversationId: chat.id, limit: 30 }))
      .find((message) => message.authorId === manager.id && message.seq > sent.seq && message.body && message.state === 'final')?.body, 90_000);
  };
  const taken = async () => Boolean((await rpc.call('browser.pull', { agentId: manager.id, waitMs: 1000 })).state?.takeover);

  /** One device's way through both drop-downs. `press` presses a spot of the picture, `scroll` turns the list down. */
  const through = async (who, picture, { press, scroll, shot }) => {
    /** The middle of what the picture shows in this colour, as shares of it; null while it shows none. */
    const seen = (name) => picture.evaluate((img, [r, g, b]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      if (!canvas.width) return null;
      const draw = canvas.getContext('2d');
      draw.drawImage(img, 0, 0);
      const { data } = draw.getImageData(0, 0, canvas.width, canvas.height);
      let n = 0; let x = 0; let y = 0;
      for (let at = 0; at < data.length; at += 4) {
        if (Math.abs(data[at] - r) + Math.abs(data[at + 1] - g) + Math.abs(data[at + 2] - b) > 60) continue;
        n += 1; x += (at / 4) % canvas.width; y += Math.floor(at / 4 / canvas.width);
      }
      return n < 200 ? null : [x / n / canvas.width, y / n / canvas.height];
    }, COLOR[name]);
    const gone = (name, why) => until(`${who}: ${why}`, async () => !(await seen(name)), 10_000);
    /** Both events of one pick, once each, trusted. */
    const picked = async (select, value) => {
      await until(`${who}: the page to hear of ${value}`, () => events.length >= 2, 10_000);
      await sleep(500);
      assert.deepEqual(events.splice(0), [`${select} input true ${value}`, `${select} change true ${value}`], `${who}: the page's own handlers ran, once each`);
      step(`${who}: picked ${value}`);
    };
    assert.equal(await taken(), false, `${who}: nobody has taken the browser over yet`);

    await press(AT.colour);
    const off = await until(`${who}: the first press to show the entries in the picture`, () => seen('off'), 15_000);
    await until(`${who}: the press to take the browser over`, taken);
    await shot('1-open');
    await press(off);
    await sleep(1200);
    assert.ok(await seen('blue'), `${who}: a disabled entry leaves the list open`);
    await press(AT.beside);
    await gone('blue', 'a press beside the list to close it');
    assert.deepEqual(events, [], `${who}: nothing was picked so far`);

    await press(AT.colour);
    await press(await until(`${who}: the entries again`, () => seen('blue'), 15_000));
    await picked('colour', 'blue');
    await gone('green', 'the list to close after the pick');
    await shot('2-picked');

    await press(AT.number);
    await sleep(1200);
    assert.equal(await seen('last'), null, `${who}: the last of 60 entries is further down`);
    const last = await until(`${who}: the long list to scroll to its last entry`, async () => { await scroll([AT.number[0], 0.6]); await sleep(700); return seen('last'); }, 30_000);
    await shot('3-scrolled');
    await press(last);
    await picked('number', '60');
    await gone('last', 'the long list to close');
  };
  /** The agent has its browser again and finds in it what the person picked. */
  const agentSees = async (who) => {
    await until(`${who}: the takeover to end`, async () => !(await taken()));
    const snapshot = await agentDoes('[[tool:browser.snapshot {}]]');
    for (const entry of ['Blue', 'Entry 60']) assert.match(snapshot, new RegExp(`option "${entry}" \\[selected\\]`), `${who}: the agent sees ${entry} picked`);
  };
  const open = async () => assert.match(await agentDoes(`[[tool:browser.open {"url":"http://127.0.0.1:${server.address().port}/"}]]`), /browser\.open →/);

  // ---- the PC: the CEO's pane shows the agent's browser live
  await open();
  await until('the page to load in the agent\'s browser', async () => (await rpc.call('browser.list')).length > 0);
  assert.match(await agentDoes('[[tool:browser.show {}]]'), /browser\.show →/);
  // the shown browser opens the pane by itself (workspace/pages.ts); a click of the test's own could close it again
  await page.locator('.frame-workspace-cell button[aria-expanded="true"]').waitFor();
  const pane = page.locator('.global-pane');
  const picture = pane.locator('.browser-touch img');
  try {
    await picture.waitFor({ timeout: 15_000 });
  } catch {
    await pane.locator('.browser-strip-tab', { hasText: manager.name }).first().locator('.browser-strip-choose').click();
    await picture.waitFor({ timeout: 45_000 });
  }
  await until('the live picture', async () => (await picture.evaluate((img) => img.naturalWidth)) > 0);
  const spot = async (img, [x, y]) => { const box = await img.boundingBox(); return { x: box.width * x, y: box.height * y }; };
  await through('pc', picture, {
    press: async (at) => picture.click({ position: await spot(picture, at) }),
    scroll: async (at) => { await picture.hover({ position: await spot(picture, at) }); await page.mouse.wheel(0, 1200); },
    shot: (name) => page.screenshot({ path: path.join(shots, `pc-${name}.png`) }),
  });
  await pane.getByRole('button', { name: 'Hand back', exact: true }).click();
  await agentSees('pc');
  assert.deepEqual(errors, [], 'no page errors in the window');

  // ---- the owner's phone: a session as a pairing leaves it (a token row and the device's row, pwa/service.ts authenticate)
  await open(); // the page as it was at first
  await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });
  db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  const token = randomBytes(32).toString('base64url');
  const hash = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
  db.prepare('INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('tok_selectphone01', 'dev_ownerphone0001', 'device', hash(token), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), 'Test phone', Date.now());
  db.prepare(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow)
    VALUES (?, ?, 'phone', 'client', ?, NULL, '[]', '{}', 'offline', 0, ?, NULL, NULL, '{}')`).run('dev_ownerphone0001', 'Test phone', hash('dev_ownerphone0001'), Date.now());
  browser = await chromium.launch({ channel, headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const phone = await context.newPage();
  phone.on('pageerror', (error) => errors.push(`phone: ${error.message}`));
  await phone.goto(`http://localhost:${info.port}/#token=${token}`); // loopback: a secure transport, as over adb reverse
  await phone.waitForSelector('.mobile-shell', { timeout: 60_000 });
  await phone.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).tap({ timeout: 30_000 });
  const sheet = phone.locator('.phone-pane');
  const live = sheet.locator('.browser-touch img');
  try {
    await live.waitFor({ timeout: 15_000 });
  } catch {
    await sheet.locator('.browser-strip-tab', { hasText: manager.name }).first().locator('.browser-strip-choose').tap();
    await live.waitFor({ timeout: 45_000 });
  }
  await until('the phone\'s live picture', async () => (await live.evaluate((img) => img.naturalWidth)) > 0);
  const touch = await context.newCDPSession(phone);
  const shot = (name) => phone.screenshot({ path: path.join(shots, `phone-${name}.png`) });
  try {
    await through('phone', live, {
      press: async (at) => live.tap({ position: await spot(live, at) }),
      scroll: async (at) => { // a finger drags the list up
        const box = await live.boundingBox();
        const from = { x: box.x + box.width * at[0], y: box.y + box.height * at[1] };
        const send = (type, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: from.x, y, id: 1 }] });
        await send('touchStart', from.y);
        for (let moved = 15; moved <= 90; moved += 15) { await send('touchMove', from.y - moved); await sleep(30); }
        await send('touchEnd');
      },
      shot,
    });
  } catch (error) {
    await shot('failed').catch(() => {});
    throw error;
  }
  await sheet.getByRole('button', { name: 'Hand back', exact: true }).tap();
  await agentSees('phone');
  assert.deepEqual(errors, [], 'no page errors, in the window or on the phone');
});
