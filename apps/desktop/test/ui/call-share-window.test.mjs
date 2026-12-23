// Electron window check of showing the screen in a call and an agent looking at it (calls v3 point 4), in an isolated test
// profile with the demo engine, Chromium's fake microphone (silence) and a localhost fake speech-to-text server:
//   * Audio menu → "Show my screen": the red strip with Stop and the live preview in the call panel, the red dot on the pill;
//   * the agent in the call runs call.look (the demo engine's [[tool:…]]): this window grabs the real screen picture, the
//     agent gets it and the strip says who looked;
//   * Stop ends it: no strip, and the next look says nobody shares; hang-up while sharing ends the share too.
// The screen captured is the display the window runs on: run it on a virtual one (xvfb-run -a), never on a person's.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** 16 kHz mono 16-bit PCM silence. */
function silence(seconds) {
  const data = Buffer.alloc(32_000 * seconds);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24); header.writeUInt32LE(32_000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A speech-to-text model on localhost: its model list, and no words for any take. */
async function fakeSpeechServer() {
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/v1/models') return reply(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') { req.resume(); req.on('end', () => reply(200, { text: '' })); return undefined; }
    return reply(404, { error: { message: 'not here' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('call: the screen is shown from the call, an agent looks, Stop and hang-up end it', { timeout: 240_000 }, async (t) => {
  const speech = await fakeSpeechServer();
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-share-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const quiet = path.join(profile, 'silence.wav');
  await writeFile(quiet, silence(30));
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${quiet}`], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 820);
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Launch plan', agentIds: [manager.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.composer').waitFor({ timeout: 15_000 });

  const cell = page.locator('.chat-header [data-cell="call"]');
  const panel = page.locator('.global-call-bar .in-call.panel');
  const strip = panel.locator('.call-share-strip');
  const startCall = async () => {
    await cell.locator('button[aria-label="Call"]').click();
    await page.locator('.call-sheet .call-main').click({ timeout: 10_000 });
    await panel.waitFor({ timeout: 20_000 });
  };
  const showScreen = async () => {
    await panel.locator('button[aria-label="Audio devices"]').click();
    await page.getByRole('menuitem', { name: 'Show my screen' }).or(page.locator('.menu-item', { hasText: 'Show my screen' })).first().click({ timeout: 10_000 });
    await strip.waitFor({ timeout: 20_000 });
  };
  /** The manager's answers in the chat that came after `since` and hold what call.look said. */
  const lookSaid = async (since, pattern) => {
    for (const end = Date.now() + 40_000; Date.now() < end; await page.waitForTimeout(300)) {
      const found = (await rpc.call('messages.list', { conversationId: chat.id })).filter((message) => message.createdAt >= since && /call\.look →/.test(message.body ?? ''));
      if (found.some((message) => pattern.test(message.body))) return found.at(-1).body;
    }
    assert.fail(`no answer matching ${pattern}: ${JSON.stringify((await rpc.call('messages.list', { conversationId: chat.id })).slice(-4).map((message) => message.body))}`);
  };
  const look = async (pattern, args = {}) => {
    const since = Date.now() - 50;
    await rpc.call('messages.send', { conversationId: chat.id, body: `[[tool:call.look ${JSON.stringify(args)}]]` });
    return lookSaid(since, pattern);
  };

  await startCall();
  await shot('share-00-call');
  await showScreen();
  assert.match(await strip.textContent(), /Sharing your screen/);
  const video = panel.locator('.call-share video');
  await page.waitForFunction(() => (document.querySelector('.in-call .call-share video')?.videoWidth ?? 0) > 0, null, { timeout: 15_000 });
  assert.ok(await video.isVisible(), 'the live preview');
  await shot('share-01-sharing');

  const said = await look(/Screen of /);
  assert.match(said, /Screen of .+ · .+, \d+×\d+, \d\d:\d\d:\d\d/);
  await strip.getByText(/ sees your screen$/).waitFor({ timeout: 10_000 });
  await shot('share-02-seen');

  await panel.locator('button[aria-label="Shrink the call"]').click();
  await page.locator('.global-call-bar .call-pill .call-pill-share').waitFor({ timeout: 5_000 });
  await shot('share-03-pill');
  await page.locator('.global-call-bar .call-pill').click();
  await size(420, 860);
  await page.waitForTimeout(800);
  await page.locator('.in-call .call-share-strip').getByText(/ sees your screen$/).waitFor({ timeout: 5_000 }); // the layout switched
  await shot('share-04-phone-width');
  await size(1280, 820);
  await page.waitForTimeout(800);
  if (!(await panel.count())) await page.locator('.global-call-bar .call-pill').click();

  await look(/see nobody's video/, { who: [] }); // an empty choice ends it: the strip names the last look again
  await strip.getByText(/looked · /).waitFor({ timeout: 10_000 });
  await shot('share-05-looked');

  await strip.getByRole('button', { name: 'Stop', exact: true }).click();
  await strip.waitFor({ state: 'detached', timeout: 5_000 });
  await look(/Nobody shares a screen or camera/);

  await showScreen();
  await panel.getByRole('button', { name: 'Hang up', exact: true }).click();
  await page.locator('.global-call-bar').waitFor({ state: 'detached', timeout: 10_000 });
  await startCall();
  assert.equal(await strip.count(), 0, 'hang-up ended the share: a new call starts without it');
  await panel.getByRole('button', { name: 'Hang up', exact: true }).click();

  assert.deepEqual(errors, [], 'no renderer errors');
});
