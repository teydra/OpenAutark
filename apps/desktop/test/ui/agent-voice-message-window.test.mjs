// Electron window check of an agent's voice message (2.1.122) in an isolated profile with the demo engine and a localhost
// speech model that says every text as eight seconds of humming. The agent runs media.speak with a chat in `to`:
//   * the line stands there once, by the agent, in the player people's own voice messages have, its words folded below;
//   * the player knows its length and plays;
//   * at phone width (light, and dark with the words open) and on the PC, no renderer errors.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const WORDS = 'The printer has answered. Your offer is right, only the second page still shows the old address. I have corrected it and it goes out at noon, so you can simply drive on.';
const SECONDS = 8;

/** 16 kHz mono 16-bit WAV: a hum that rises and falls like speech. */
function hum(seconds) {
  const data = Buffer.alloc(32_000 * seconds);
  for (let i = 0; i < data.length / 2; i += 1) data.writeInt16LE(Math.round(9000 * Math.sin(i / 18) * (0.5 + 0.45 * Math.sin(i / 1300) * Math.sin(i / 9000))), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8, 'ascii');
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii'); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

async function speechServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: 'tts-1', object: 'model' }] })); }
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(hum(SECONDS)); });
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

test('an agent\'s voice message: the voice player with its words folded below, on PC and at phone width', { timeout: 240_000 }, async (t) => {
  const speech = await speechServer();
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-agent-voice-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--mute-audio'], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const until = async (what, check) => {
    for (const end = Date.now() + 60_000; ;) {
      const found = await check();
      if (found) return found;
      assert.ok(Date.now() < end, what);
      await page.waitForTimeout(200);
    }
  };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local speech', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const work = await rpc.call('chats.create', { title: 'Work', agentIds: [manager.id] });
  const drive = await rpc.call('chats.create', { title: 'On the road', agentIds: [manager.id] });

  await rpc.call('messages.send', { conversationId: work.id, body: `[[tool:media.speak ${JSON.stringify({ text: WORDS, to: drive.id })}]]` });
  const voiced = await until('the voice message arrives', async () => (await rpc.call('messages.list', { conversationId: drive.id })).find((message) => message.meta?.dictation));
  assert.deepEqual([voiced.authorId, voiced.body, voiced.meta.dictation.fileId], [manager.id, WORDS, voiced.attachments[0].fileId]);

  await size(420, 820);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, drive.id);
  await page.locator('.mobile-shell .composer').waitFor({ timeout: 15_000 });
  const row = page.locator('.message-scroller .message', { has: page.locator('.spoken-words') });
  await row.locator('.voice-player-bars rect').first().waitFor({ timeout: 15_000 });
  await until('the player knows its length', async () => Math.round(Number(await row.locator('.voice-player-bars[role="slider"]').getAttribute('aria-valuemax'))) === SECONDS);
  assert.equal(await page.locator('.message-scroller .voice-player').count(), 1, 'it stands there once');
  const fold = row.locator('.spoken-words-fold');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'its words are folded below');
  assert.equal((await fold.innerText()).trim(), WORDS);
  await shot('1-phone-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await fold.click();
  await row.locator('.spoken-words .md').waitFor();
  await shot('2-phone-open-dark');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no horizontal page scroll');

  await size(1180, 820);
  await page.locator('.mobile-shell').waitFor({ state: 'detached', timeout: 15_000 });
  await page.emulateMedia({ colorScheme: 'light' });
  await row.locator('.voice-player button').first().click();
  await page.waitForFunction(() => document.querySelector('.message-scroller .voice-player audio')?.currentTime > 1, undefined, { timeout: 15_000 });
  await shot('3-pc-playing-light');
  assert.deepEqual(errors, []);
});
