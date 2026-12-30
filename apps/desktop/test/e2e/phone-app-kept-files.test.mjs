// 24.12.2026: a chat's pictures and voice messages stay on the phone (ui/pwa/kept-files.ts, file-lines.ts), inside the phone
// app: the built interface with the Android app's user agent, a stand-in for the app's port that carries the link's frames
// to a headless runtime (demo engine, temp profile), and a real browser at phone size. A picture is fetched when its line
// arrives, with the chat closed; a voice message when it is played. The app is closed and started again without its PC:
// both are there, without a loading sign, and a voice message never played says where it is and comes with the connection.
// The runtime gives the changes of a chat (feed.pull) only to a device that joined; this page has the owner's token, so the
// stand-in answers that one call itself, with the rows of the lines the runtime holds.
// Uses an installed Chrome or Edge through playwright-core (never downloads one), or AUTARK_TEST_CHROMIUM; skipped without.
// Owns: this flow. Never: a real phone or app, real data, a printed token.
// Run: npm run build && node --test test/e2e/phone-app-kept-files.test.mjs (SCREENSHOTS=<dir> keeps pictures)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { startRuntime } from './lib/runtime-client.mjs';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const executablePath = process.env.AUTARK_TEST_CHROMIUM;
const channel = executablePath ? undefined : process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.SCREENSHOTS;
const LONG = { timeout: 30_000 };
const ON_PC = 'On your PC – comes when this phone is connected'; // ui/pwa/away.ts

/** A tone as a WAV file (16 kHz, one channel). */
function tone(seconds, pitch) {
  const rate = 16_000;
  const sound = Buffer.alloc(seconds * rate * 2);
  for (let at = 0; at < seconds * rate; at += 1) sound.writeInt16LE(Math.round(9_000 * Math.sin((2 * Math.PI * pitch * at) / rate)), at * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + sound.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(sound.length, 40);
  return Buffer.concat([head, sound]);
}

/** The app's side of the port, in the page: link frames to the socket and back, up once the socket's other end says so. */
function standInApp(token) {
  window.spinners = 0;
  addEventListener('DOMContentLoaded', () => {
    new MutationObserver(() => { if (document.querySelector('.attachment-image .spinner, .voice-player .spinner')) window.spinners += 1; })
      .observe(document.body, { childList: true, subtree: true });
  });
  addEventListener('load', () => {
    const { port1, port2 } = new MessageChannel();
    const say = (msg) => port1.postMessage(JSON.stringify(msg));
    const link = (up) => { say({ t: 'status', connected: up, saveMax: 100 * 1024 * 1024 }); say({ t: 'link.state', up }); };
    let socket;
    const connect = () => {
      let up = false;
      socket = new WebSocket(`ws://${location.host}/ws`);
      socket.onopen = () => socket.send(JSON.stringify({ protocol: 1, token, client: 'pwa' }));
      socket.onmessage = ({ data }) => {
        const f = JSON.parse(data);
        if (f.standIn === 'up') { up = true; link(true); } else say({ t: 'link', f });
      };
      socket.onclose = () => { if (up) link(false); setTimeout(connect, 300); };
    };
    port1.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.t === 'link' && socket?.readyState === 1) socket.send(JSON.stringify(msg.f));
    };
    window.postMessage('autark-port', location.origin, [port2]);
    link(false);
    connect();
  });
}

/** The PC's changes for this phone, and what the page asked of it; `away` is a PC nobody reaches. */
class Pc {
  rows = [];
  asked = [];
  away = false;
  sockets = new Set();

  /** A row changes; a page that is there is told so, as the sync does. */
  change(k, id, s) {
    const l = this.rows.length + 1;
    this.rows.push({ k, id, l, at: Date.now(), by: 'dev_pc', s });
    // Link calls have numeric ids. Keep the PC’s apart from the page’s positive ones.
    for (const ws of this.sockets) ws.send(JSON.stringify({ id: -l, method: 'feed.changed' }));
  }

  serve(ws) {
    const server = this.away ? undefined : ws.connectToServer();
    if (server) this.sockets.add(ws);
    ws.onMessage((raw) => {
      if (!server) { void ws.close(); return; }
      const frame = JSON.parse(String(raw));
      if (frame.protocol) { server.send(raw); ws.send(JSON.stringify({ standIn: 'up' })); return; }
      if (frame.id < 0) return; // the page's answer to feed.changed
      if (frame.method?.startsWith('files.')) this.asked.push(`${frame.method} ${frame.params?.id}`);
      if (frame.method !== 'feed.pull') { server.send(raw); return; }
      const after = frame.params?.epoch === 'pc' ? frame.params.after ?? 0 : 0;
      ws.send(JSON.stringify({ id: frame.id, result: { rows: this.rows.slice(after), next: this.rows.length, more: false, epoch: 'pc' } }));
    });
  }

  async leave() {
    this.away = true;
    const open = [...this.sockets];
    this.sockets.clear();
    for (const ws of open) await ws.close().catch(() => undefined);
  }
}

/** The keys of the phone's own database. */
const keptKeys = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('workforce-pwa');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const keys = open.result.transaction('kv').objectStore('kv').getAllKeys();
    keys.onsuccess = () => { open.result.close(); resolve(keys.result.map(String)); };
  };
}));

/** Takes a kept file's bytes out of that database and leaves its small rows. */
const loseBytes = (page, id) => page.evaluate((key) => new Promise((resolve, reject) => {
  const open = indexedDB.open('workforce-pwa');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const change = open.result.transaction('kv', 'readwrite');
    change.objectStore('kv').delete(key);
    change.onerror = () => reject(change.error);
    change.oncomplete = () => { open.result.close(); resolve(); };
  };
}), `file:${id}`);

async function until(what, check) {
  const end = Date.now() + LONG.timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) assert.fail(`did not happen in ${LONG.timeout / 1000} s: ${what}`);
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
}

test('phone app: pictures and voice messages of a chat are there after a start without the PC', {
  timeout: 300_000,
  skip: channel || executablePath ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-'));
  const home = path.join(dataDir, 'home');
  const workspace = path.join(dataDir, 'workspace');
  await mkdir(workspace, { recursive: true });
  const runtime = await startRuntime({ dataDir, env: { HOME: home, USERPROFILE: home } });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => undefined);
    await runtime.stop();
  });
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 AutarkAndroid/0.3.39',
  });

  // What the PC holds: a chat, a picture, a short voice message and one of 80 s (2.4 MB, three pieces over the link).
  const owner = runtime.client;
  const blank = await context.newPage();
  const png = await blank.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 400;
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#1f7a4d'; pen.fillRect(0, 0, 640, 400);
    pen.fillStyle = '#fff'; pen.fillRect(80, 80, 480, 240);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await blank.close();
  const picture = await owner.call('files.upload', { name: 'plan.png', mime: 'image/png', dataBase64: png });
  const note = await owner.call('files.upload', { name: 'plan.md', mime: 'text/markdown', dataBase64: Buffer.from('Plant the tomatoes').toString('base64') });
  const recording = async (name, seconds, pitch) => {
    const file = path.join(workspace, name);
    await writeFile(file, tone(seconds, pitch));
    return { ...await owner.call('files.uploadPath', { path: file }), durationMs: seconds * 1000 };
  };
  const short = await recording('short.wav', 3, 440);
  const long = await recording('long.wav', 80, 330);
  const chat = await owner.call('chats.create', { title: 'Garden plan', agentIds: [] });
  const attachment = ({ id, name, mime, size, durationMs, width, height }) => ({ fileId: id, name, mime, size, ...(durationMs ? { durationMs } : {}), ...(width ? { width, height } : {}) });

  const pc = new Pc();
  /** Sends a line at the PC and lets it travel: its row as the sync gives it. */
  const say = async (body, file, spoken) => {
    const line = await owner.call('messages.send', { conversationId: chat.id, body, attachments: [attachment(file)], ...(spoken ? { speech: { source: 'endpoint', recording: file.id } } : {}) });
    assert.equal(line.meta.dictation?.fileId, spoken ? file.id : undefined);
    pc.change('messages', line.id, {
      id: line.id, conversation_id: chat.id, chat_ref: chat.chatRef, author_id: line.authorId, author_kind: line.authorKind, kind: line.kind, body: line.body, reply_to: null, run_id: null, task_id: null,
      attachments: JSON.stringify(line.attachments), mentions: '[]', priority: 'normal', state: line.state, silent: 0, meta: JSON.stringify(line.meta), created_at: line.createdAt, edited_at: null,
    });
    return line;
  };
  const now = chat.createdAt;
  pc.change('conversations', chat.id, {
    id: chat.id, chat_ref: chat.chatRef, title: 'Garden plan', title_named: 1, space_id: null, created_by: 'human', pinned: 0, settings: '{}', created_at: now, updated_at: now, archived_at: null,
    members: [{ member_id: 'human', kind: 'human', role: 'owner', read_id: null, joined_at: now, left_at: null }],
  });

  await context.addInitScript(standInApp, runtime.token);
  await context.routeWebSocket(/\/ws$/, (ws) => pc.serve(ws));
  const errors = [];
  const overHttp = [];
  const startApp = async () => {
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => { if (/\/files\//.test(request.url())) overHttp.push(request.url()); });
    // Start on the list, not the default Tasks tab. The chat stays closed until openChat.
    await page.goto(`http://localhost:${runtime.port}/#/chats`);
    await page.locator('.tab-bar').waitFor({ timeout: 60_000 });
    return page;
  };
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const openChat = async (page) => {
    await page.locator('.chat-row-open').filter({ hasText: 'Garden plan' }).first().tap(LONG);
    await page.locator('.chat-view').waitFor(LONG);
  };
  const pictureDrawn = (page) => page.waitForFunction(() => {
    const img = document.querySelector('.attachment-image img');
    return Boolean(img?.complete && img.naturalWidth);
  }, undefined, LONG);
  const playerIn = (page, line) => page.locator(`[data-message-id="${line.id}"] .voice-player`);
  const piecesOf = (file) => pc.asked.filter((call) => call === `files.piece ${file.id}`).length;
  const heard = (player) => player.locator('audio').evaluate((el) => new Promise((resolve) => {
    const look = () => { if (el.currentTime > 0) resolve(true); else setTimeout(look, 50); };
    setTimeout(() => resolve(false), 15_000);
    look();
  }));

  // Connected, the chat list open: the lines arrive.
  let page = await startApp();
  await page.locator('.chat-row-open').filter({ hasText: 'Garden plan' }).first().waitFor(LONG);
  const withPicture = await say('The plan', picture);
  const first = await say('Two beds on the left', short, true);
  const second = await say('And the long version', long, true);
  await until('the picture is fetched with the chat closed', async () => (await keptKeys(page)).includes(`file:${picture.id}`));
  assert.equal(await page.locator('.attachment-image').count(), 0, 'nothing has drawn it yet');

  await openChat(page);
  await pictureDrawn(page);
  await playerIn(page, second).waitFor(LONG);
  assert.equal(piecesOf(picture), 1, 'drawing it asked the PC for nothing more');
  assert.equal(await playerIn(page, first).locator('.voice-player-time').innerText(), '0:03', 'its length stands there without the file');
  assert.equal(await playerIn(page, second).locator('.voice-player-time').innerText(), '1:20');
  await page.waitForTimeout(1500);
  assert.equal(piecesOf(short) + piecesOf(long), 0, 'a voice message is not fetched because it is drawn');
  await shot(page, '1-connected');

  await playerIn(page, first).getByRole('button', { name: 'Play voice message' }).tap();
  assert.equal(await heard(playerIn(page, first)), true, 'the tap that loads it plays it');
  await until('the played voice message is kept', async () => (await keptKeys(page)).includes(`file:${short.id}`));
  const closeArea = async () => {
    await page.locator('.chat-header [data-cell="workspace"] button').tap(LONG);
    await page.locator('.chat-area').waitFor({ state: 'detached', ...LONG });
  };
  const notes = () => page.locator('.chat-view .file-chip-open').filter({ hasText: 'plan.md' });
  await say('Planting notes', note);
  await notes().tap(LONG);
  await page.locator('.pane-media-doc').getByText('Plant the tomatoes').waitFor(LONG);
  await until('the open document is kept', async () => (await keptKeys(page)).includes('file:' + note.id));
  await closeArea();
  await page.close();

  // The PC is out of reach and the app starts again.
  await pc.leave();
  pc.asked.length = 0;
  page = await startApp();
  await openChat(page);
  await pictureDrawn(page);
  await playerIn(page, first).waitFor(LONG);
  await shot(page, '2-without-the-pc');
  await playerIn(page, first).getByRole('button', { name: 'Play voice message' }).tap();
  assert.equal(await heard(playerIn(page, first)), true, 'the voice message plays from the phone');
  assert.equal(await page.evaluate(() => window.spinners), 0, 'no loading sign on what the phone has');

  // A picture opens large over the chat from what the phone keeps, and Back closes only it.
  await page.locator('.chat-view .attachment-image').tap(LONG);
  await page.waitForFunction(() => document.querySelector('.viewer-room > img')?.naturalWidth === 640, undefined, LONG);
  await shot(page, '2b-picture-large');
  assert.equal(await page.locator('.chat-area').count(), 0, 'no tab opens for it');
  await page.locator('.viewer').getByRole('button', { name: 'Close' }).tap();
  await page.locator('.viewer').waitFor({ state: 'detached', ...LONG });
  assert.ok(await page.locator('.chat-view').isVisible(), 'the chat is where it was');

  // A chat must not give up its room to an empty area, even for one frame. Check each
  // opening from a closed area, and the actual words, not just the tab title.
  for (const [kind, button] of [['document', notes()], ['slow document', notes()]]) {
    await page.evaluate(({ kind, id }) => {
      const chatTop = () => document.querySelector('.chat-view .message-scroller').getBoundingClientRect().top;
      const before = chatTop();
      const probe = window.firstFile = { empty: 0, ready: 0, loading: 0 };
      // On a slow phone the first loading sign can go away while the second read is still
      // waiting. Delay delivery of just these two local reads, not the browser or its frames.
      if (kind === 'slow document') {
        const get = IDBObjectStore.prototype.get;
        window.restoreReads = () => { IDBObjectStore.prototype.get = get; };
        IDBObjectStore.prototype.get = function (key) {
          const request = get.call(this, key);
          if (key === 'file-ref:' + id || key === 'file:' + id) {
            request.addEventListener('success', (event) => {
              event.stopImmediatePropagation();
              setTimeout(() => request.onsuccess(event), 400);
            }, { once: true });
          }
          return request;
        };
      }
      const frame = () => {
        if (probe !== window.firstFile) return;
        const stage = document.querySelector('.chat-area .pane-stage');
        const visible = (el) => el?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().height > 0;
        if (visible(stage)) {
          const words = stage.querySelector('.pane-media-doc');
          const ready = visible(words) && words.textContent.includes('Plant the tomatoes');
          if (ready) probe.ready++;
          else if (visible(document.querySelector('.chat-area > .spinner')) || visible(stage.querySelector('.spinner'))) probe.loading++;
          else probe.empty++;
        } else if (stage && chatTop() > before + 1) {
          probe.empty++; // hiding a panel that still pushes the messages down leaves a gap too
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }, { kind, id: note.id });
    await button.tap(LONG);
    await page.waitForFunction(() => window.firstFile.ready >= 3, undefined, LONG);
    const result = await page.evaluate(() => {
      const probe = window.firstFile;
      window.restoreReads?.();
      delete window.restoreReads;
      delete window.firstFile;
      return probe;
    });
    assert.equal(result.empty, 0, kind + ': no empty frame');
    if (kind === 'slow document') assert.ok(result.loading > 0, 'a long read shows the Autark sign');
    await closeArea();
  }

  // One that was never played: where it is, in plain words, and it comes with the connection.
  await playerIn(page, second).getByRole('button', { name: 'Play voice message' }).tap();
  await playerIn(page, second).getByText(ON_PC).waitFor(LONG);
  await shot(page, '3-on-the-pc');
  pc.away = false;
  await until('it comes with the connection', async () => (await keptKeys(page)).includes(`file:${long.id}`));
  await page.waitForFunction((id) => document.querySelector(`[data-message-id="${id}"] audio`)?.src.startsWith('blob:'), second.id, LONG);
  await page.waitForTimeout(500);
  assert.equal(await playerIn(page, second).locator('audio').evaluate((el) => el.paused && el.currentTime === 0), true, 'minutes later it does not start to sound by itself');
  assert.equal(piecesOf(long), 3, 'in pieces, each once');
  assert.equal(piecesOf(picture) + piecesOf(short) + piecesOf(note), 0, 'what the phone has is not asked for again');
  await shot(page, '4-connected-again');
  await page.close();

  // The phone lost the bytes of a picture it kept (an iPhone empties part of the storage): the next start without the PC says
  // where it is, long before a load over the link would give up (two minutes), and it comes with the connection.
  await pc.leave();
  page = await startApp();
  await loseBytes(page, picture.id);
  await openChat(page);
  const pictureLine = page.locator(`[data-message-id="${withPicture.id}"]`);
  await pictureLine.getByText(ON_PC).waitFor({ timeout: 15_000 });
  await shot(page, '5-bytes-lost');
  pc.away = false;
  await pictureDrawn(page);
  await until('it is kept again', async () => (await keptKeys(page)).includes(`file:${picture.id}`));
  assert.equal(piecesOf(picture), 1, 'loaded once');

  // The line with the picture is deleted: its picture does not stay behind on the phone.
  pc.change('messages', withPicture.id, null);
  await until('the picture of a deleted line leaves the phone', async () => !(await keptKeys(page)).some((key) => key.endsWith(picture.id)));
  assert.ok((await keptKeys(page)).includes(`file:${short.id}`), 'the other lines keep theirs');

  assert.deepEqual(overHttp, [], 'everything came over the link');
  assert.deepEqual(errors, []);
});
