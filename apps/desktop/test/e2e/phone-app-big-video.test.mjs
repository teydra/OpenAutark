// A video too big for the page to load by itself, inside the phone app: the built interface with the Android app's user
// agent, a stand-in for the app's port that carries the link's frames to a headless runtime (demo engine, temp profile),
// and a real browser at phone size. The chat's video tab offers to load it and plays it; "Save to phone" hands the app
// every byte of the original. Regression: the tab showed a file icon and nothing else.
// Uses an installed Chrome or Edge through playwright-core and skips when neither exists.
// Owns: this flow. Never: a real phone or app, real data, a printed token.
// Run: npm run build && node --test test/e2e/phone-app-big-video.test.mjs
// (SCREENSHOTS=<dir> keeps pictures; VIDEO=<file.mp4|webm> plays a real recording instead of the padded fixture;
// SIZE=412x915 sets the phone's screen)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { startRuntime } from './lib/runtime-client.mjs';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.SCREENSHOTS;
const [width, height] = (process.env.SIZE ?? '360x780').split('x').map(Number);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The app's side of the port, in the page: link frames to the runtime's socket, the download chunks kept. */
function standInApp(token) {
  window.addEventListener('load', () => {
    const { port1, port2 } = new MessageChannel();
    const say = (msg) => port1.postMessage(JSON.stringify(msg));
    const socket = new WebSocket(`ws://${location.host}/ws`);
    window.downloads = [];
    socket.onopen = () => {
      socket.send(JSON.stringify({ protocol: 1, token, client: 'pwa' }));
      say({ t: 'link.state', up: true });
    };
    // Wait for the runtime before navigating: this stand-in does not sync the chats.
    socket.onmessage = ({ data }) => { window.pcAnswered = true; say({ t: 'link', f: JSON.parse(data) }); };
    port1.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.t === 'link') socket.send(JSON.stringify(msg.f));
      if (msg.t === 'download') window.downloads.push(msg);
    };
    window.postMessage('autark-port', location.origin, [port2]);
    say({ t: 'status', connected: true, saveMax: 100 * 1024 * 1024 });
  });
}

test('phone app: a big video in a chat loads, plays and saves to the phone', {
  timeout: 240_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-'));
  const home = path.join(dataDir, 'home');
  const workspace = path.join(dataDir, 'workspace');
  await mkdir(workspace, { recursive: true });
  const source = process.env.VIDEO;
  const name = `export${source ? path.extname(source) : '.webm'}`;
  const video = path.join(workspace, name);
  if (source) await copyFile(source, video);
  // the small fixture clip with zeros behind it: still plays, and is over the 8 MiB a page loads by itself
  else await writeFile(video, Buffer.concat([await readFile(path.join(import.meta.dirname, '../ui/fixtures/clip.webm')), Buffer.alloc(12 * 1024 * 1024)]));
  const runtime = await startRuntime({ dataDir, env: { HOME: home, USERPROFILE: home } });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => undefined);
    await runtime.stop();
  });

  const owner = runtime.client;
  const chat = await owner.call('chats.create', { title: 'Video export', agentIds: [] });
  const file = await owner.call('files.uploadPath', { path: video });
  await owner.call('messages.send', { conversationId: chat.id, body: 'The export', attachments: [{ fileId: file.id, name: file.name, mime: file.mime, size: file.size }] });

  browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 AutarkAndroid/0.3.39',
  });
  await context.addInitScript(standInApp, runtime.token);
  const page = await context.newPage();
  const shot = async (label) => { if (shots) await page.screenshot({ path: path.join(shots, `${label}.png`) }); };
  await page.goto(`http://localhost:${runtime.port}/`);
  // a phone's chat list comes from the device sync, which this stand-in does not run: the chat opens by its address
  await page.locator('.tab-bar').waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => window.pcAnswered);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.file-chip-open').first().waitFor({ timeout: 30_000 });
  await shot('0-chat');
  await page.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) }).first().tap({ timeout: 30_000 });
  const pane = page.locator('.pane-video');
  const load = pane.getByRole('button', { name: /^Load video · / });
  await load.waitFor({ timeout: 30_000 });
  await shot('1-video-tab');
  await load.tap();
  const player = pane.locator('video.b-media-video');
  await player.waitFor({ timeout: 90_000 });
  await page.waitForFunction(() => (document.querySelector('.pane-video video')?.readyState ?? 0) >= 2, undefined, { timeout: 60_000 });
  assert.match(await player.getAttribute('src') ?? '', /^blob:/);
  await player.evaluate((el) => { el.muted = true; return el.play(); });
  await page.waitForFunction(() => document.querySelector('.pane-video video').currentTime > 0, undefined, { timeout: 20_000 });
  await player.evaluate((el) => el.pause());
  await shot('2-playing');

  await pane.getByRole('button', { name: 'Save to phone' }).tap();
  await page.waitForFunction(() => window.downloads.some((chunk) => chunk.last), undefined, { timeout: 90_000 });
  const saved = await page.evaluate(() => window.downloads.map((chunk) => chunk.data));
  const bytes = Buffer.concat(saved.map((data) => Buffer.from(data, 'base64')));
  assert.equal(bytes.length, file.size);
  assert.equal(sha(bytes), sha(await readFile(video)), 'the original, byte for byte');
  await pane.getByRole('button', { name: 'Save to phone' }).waitFor({ timeout: 10_000 });
  await shot('3-saved');
});

test('phone app: a broken video and one over the old app\'s save limit', {
  timeout: 240_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-'));
  const home = path.join(dataDir, 'home');
  const workspace = path.join(dataDir, 'workspace');
  await mkdir(workspace, { recursive: true });
  // a "video" no player can read, and one over this old app’s 100 MB save limit
  await writeFile(path.join(workspace, 'broken.mp4'), Buffer.from('this is not a video'.repeat(100)));
  await writeFile(path.join(workspace, 'huge.mp4'), Buffer.alloc(101 * 1024 * 1024));
  const runtime = await startRuntime({ dataDir, env: { HOME: home, USERPROFILE: home } });
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => undefined);
    await runtime.stop();
  });
  const owner = runtime.client;
  const chats = {};
  for (const name of ['broken.mp4', 'huge.mp4']) {
    chats[name] = await owner.call('chats.create', { title: `Odd file: ${name.split('.')[0]}`, agentIds: [] });
    const file = await owner.call('files.uploadPath', { path: path.join(workspace, name) });
    await owner.call('messages.send', { conversationId: chats[name].id, body: name, attachments: [{ fileId: file.id, name: file.name, mime: file.mime, size: file.size }] });
  }
  browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 AutarkAndroid/0.3.39',
  });
  await context.addInitScript(standInApp, runtime.token);
  const page = await context.newPage();
  const shot = async (label) => { if (shots) await page.screenshot({ path: path.join(shots, `${label}.png`) }); };
  await page.goto(`http://localhost:${runtime.port}/`);
  await page.locator('.tab-bar').waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => window.pcAnswered);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chats['broken.mp4'].id);
  await page.getByRole('button', { name: /^broken\.mp4/ }).first().tap({ timeout: 30_000 });
  const note = page.locator('.b-media-note');
  await note.filter({ hasText: /can't be played here/ }).waitFor({ timeout: 60_000 }); // first it says "Loading video…"
  assert.match(await note.innerText(), /can't be played here.*Save it to your phone/s);
  await page.getByRole('button', { name: 'Save to phone' }).waitFor({ timeout: 5_000 });
  await shot('4-cant-play');

  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chats['huge.mp4'].id);
  await page.getByRole('button', { name: /^huge\.mp4/ }).first().tap({ timeout: 30_000 });
  const load = page.getByRole('button', { name: 'Load video · 101.0 MB', exact: true });
  await load.waitFor({ timeout: 60_000 });
  const save = page.getByRole('button', { name: 'Save to phone' });
  assert.equal(await save.count(), 0, 'this app cannot save the original');
  await shot('5-too-large-to-save');
  await load.tap();
  await note.filter({ hasText: /can't be played here/ }).waitFor({ timeout: 120_000 });
  await shot('6-cant-play-large');
  assert.equal(await save.count(), 0, 'a playback error cannot lift the app’s save limit');
});
