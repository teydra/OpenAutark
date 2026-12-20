// Electron window check of the voice message (wish 18.12.2026, like WhatsApp) in an isolated profile with the demo engine,
// Chromium's fake microphone fed with a humming voice and a localhost speech-to-text server that answers with set words:
//   * an empty field shows the mic in Send's place; text slides it aside and Send stands there, emptied it comes back;
//   * a take shows Stop and Send side by side; in a chat with another person Send sends the recording with its words, Stop puts
//     the words into the field;
//   * in a chat with agents only Send sends the voice message too (owner 20.12.2026; it was the words alone, review PR 818);
//   * a voice message shows its player with the words below: short ones whole, longer ones folded to one line that opens;
//   * a take behind typed text stays text and sends no recording;
//   * light, dark and phone width, no horizontal page scroll, no renderer errors.
// Whether real speech is heard well is not claimed here (b058-dictation-window, test/unit/voice/*).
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

const LONG = 'Please look at the offer from the printer before noon. The second page still has the old address, and the total needs the new tax rate. Send it back to me when both are right.';
const SHORT = 'I will be there at ten.';

/** 16 kHz mono 16-bit PCM: a hum with harmonics that rises and falls four times a second, so a take holds sound. */
function hum(seconds) {
  const samples = 16_000 * seconds;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const at = i / 16_000;
    const tone = [1, 2, 3, 4].reduce((sum, n) => sum + Math.sin(2 * Math.PI * 140 * n * at) / n, 0);
    data.writeInt16LE(Math.round(tone * 5500 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * at))), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24); header.writeUInt32LE(32_000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A speech-to-text model on localhost that hears `says.text` in every take. */
async function fakeSpeechServer(says) {
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/v1/models') return reply(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') { req.resume(); req.on('end', () => reply(200, { text: says.text })); return undefined; }
    return reply(404, { error: { message: 'not here' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('voice message: the mic in Send\'s place, stop plus send, the words folded below the recording', { timeout: 240_000 }, async (t) => {
  const says = { text: LONG };
  const speech = await fakeSpeechServer(says);
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-voice-message-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const voice = path.join(profile, 'hum.wav');
  await writeFile(voice, hum(30));
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voice}`], cwd: root, timeout: 60_000,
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
  page.on('console', (message) => { if (message.type() === 'error' && !/Autofill|DevTools|Electron Security Warning/i.test(message.text())) errors.push(`${message.text()}${message.location()?.url ? ` (${message.location().url})` : ''}`); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1180, 820);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const anna = await rpc.call('people.save', { name: 'Anna Berg', title: '', managerId: 'human' });
  const chat = await rpc.call('chats.create', { title: 'Offer', agentIds: [manager.id], people: [anna.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);

  const field = page.locator('.composer textarea, .composer [contenteditable="true"]').first();
  const mic = page.locator('.composer button[aria-label="Dictate"]');
  const stop = page.locator('.composer button[aria-label="Stop dictation"]');
  const send = page.locator('.composer .send-button');
  await mic.waitFor({ timeout: 15_000 });

  /** Where the mic and Send stand, once neither moves any more. */
  const places = async () => {
    const read = () => page.evaluate(() => {
      const box = (selector) => { const found = document.querySelector(selector)?.getBoundingClientRect(); return found ? { left: Math.round(found.left), right: Math.round(found.right), width: Math.round(found.width) } : undefined; };
      const button = document.querySelector('.composer .send-button');
      return { mic: box('.composer button[aria-label="Dictate"], .composer button[aria-label="Stop dictation"]'), send: box('.composer .send-button'), sendShown: getComputedStyle(button).visibility === 'visible' };
    });
    let last = await read();
    for (let i = 0; i < 40; i += 1) {
      await page.waitForTimeout(80);
      const now = await read();
      if (JSON.stringify(now) === JSON.stringify(last)) return now;
      last = now;
    }
    return last;
  };
  const mine = async (id) => (await rpc.call('messages.list', { conversationId: id })).filter((message) => message.authorKind === 'human');
  const waitMine = async (count, id = chat.id) => {
    const until = Date.now() + 30_000;
    for (;;) {
      const found = await mine(id);
      if (found.length >= count || Date.now() > until) { assert.equal(found.length, count); return found; }
      await page.waitForTimeout(150);
    }
  };
  /** Starts a take and lets it hold two seconds of sound. */
  const speak = async () => { await mic.click(); await stop.waitFor({ timeout: 15_000 }); await page.waitForTimeout(2_000); };

  // Empty: the mic alone, at the edge where Send stands otherwise
  const empty = await places();
  assert.equal(empty.sendShown, false, 'an empty field shows no Send');
  await shot('1-empty-light');
  // Typed: Send at that very place, the mic beside it
  await field.fill('Hello');
  const typed = await places();
  assert.equal(typed.sendShown, true);
  assert.ok(Math.abs(typed.send.right - empty.mic.right) <= 1, `Send ends where the mic did (${typed.send.right} / ${empty.mic.right})`);
  assert.ok(typed.mic.right <= typed.send.left + 1, 'the mic slid aside');
  await shot('2-typed-light');
  await field.fill('');
  assert.deepEqual(await places(), empty, 'emptied, the mic is back');

  // A take: Stop and Send side by side; Send sends the recording with its words
  await speak();
  const taking = await places();
  assert.equal(taking.sendShown, true, 'Send is there while recording');
  assert.ok(taking.mic.right <= taking.send.left + 1, 'Stop stands beside Send');
  await shot('3-recording-light');
  await send.click();
  const [first] = await waitMine(1);
  assert.equal(first.body, LONG);
  assert.equal(first.attachments.length, 1, 'the recording goes along');
  assert.match(first.attachments[0].mime, /^audio\//);
  assert.equal(first.meta.dictation?.fileId, first.attachments[0].fileId, 'and is named as the spoken one');

  const row = page.locator('.message-scroller .message', { has: page.locator('.spoken-words') }).first();
  await row.waitFor({ timeout: 15_000 });
  const fold = row.locator('.spoken-words-fold');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  assert.equal((await fold.innerText()).trim(), LONG, 'the fold shows the first words, cut by width alone');
  assert.ok((await fold.boundingBox()).height < 40, 'on one line');
  const look = () => row.evaluate((node) => {
    const box = (selector) => node.querySelector(selector).getBoundingClientRect();
    const bubble = box('.message-content');
    return { below: Math.round(bubble.bottom - box('.spoken-words').bottom), width: Math.round(bubble.width), player: [Math.round(box('.voice-player').left), Math.round(box('.voice-player').width)] };
  });
  // 20.12.2026: the voice message's own player – its bars are a slider that seeks
  const bars = row.locator('.voice-player-bars[role="slider"]');
  await row.locator('.voice-player-bars rect').first().waitFor();
  for (const end = Date.now() + 15_000; !(Number(await bars.getAttribute('aria-valuemax')) > 0);) {
    assert.ok(Date.now() < end, 'the player knows its length');
    await page.waitForTimeout(200);
  }
  const folded = await look();
  assert.ok(folded.below <= 12 && folded.width <= 400, `the bubble closes around the player and the fold: ${JSON.stringify(folded)}`);
  await shot('4-folded-light');
  await fold.click();
  await row.locator('.spoken-words .md').waitFor();
  assert.ok((await row.locator('.spoken-words .md').innerText()).includes('when both are right'), 'opened, the whole transcript');
  const opened = await look();
  assert.ok(opened.below <= 12, `no empty strip below the words: ${JSON.stringify(opened)}`);
  assert.deepEqual(opened.player, folded.player, 'unfolding moves nothing above');
  await shot('5-open-light');

  // Short words stand whole, without a fold
  says.text = SHORT;
  await speak();
  await send.click();
  const second = (await waitMine(2)).at(-1);
  assert.equal(second.body, SHORT);
  assert.equal(second.attachments.length, 1);
  assert.equal(await page.locator('.spoken-words').count(), 1, 'a short voice message has no fold');

  // Stop puts the words into the field; sent from there they are text
  await speak();
  await stop.click();
  await page.waitForFunction((words) => {
    const found = document.querySelector('.composer textarea, .composer [contenteditable="true"]');
    return (found?.value ?? found?.textContent ?? '').includes(words);
  }, SHORT, { timeout: 30_000 });
  await send.click();
  const third = (await waitMine(3)).at(-1);
  assert.equal(third.attachments?.length ?? 0, 0, 'stopped first, only the words go');

  // A take behind typed text stays text as well
  await field.fill('One more thing:');
  await speak();
  await send.click();
  const fourth = (await waitMine(4)).at(-1);
  assert.ok(fourth.body.startsWith('One more thing:'), fourth.body);
  assert.equal(fourth.attachments?.length ?? 0, 0);

  // Owner 20.12.2026: with agents only a take sent at once is a voice message too (an agent hears it or gets it heard again)
  const own = await rpc.call('chats.create', { title: 'Plan', agentIds: [manager.id] });
  const voices = page.locator('.message-scroller .message .voice-player'); // the player shows; its <audio> is hidden
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, own.id);
  await voices.first().waitFor({ state: 'detached', timeout: 15_000 });
  await mic.waitFor();
  await speak();
  await shot('6-agents-only-recording');
  await send.click();
  const [spoken] = await waitMine(1, own.id);
  assert.equal(spoken.body, SHORT);
  assert.equal(spoken.attachments?.length ?? 0, 1, 'agents get the voice message too');
  assert.equal(spoken.meta?.dictation?.fileId, spoken.attachments[0].fileId);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await voices.first().waitFor({ timeout: 15_000 });

  // Dark and phone width
  const ended = page.locator('.message-scroller');
  const toEnd = () => ended.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await toEnd();
  await shot('7-all-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('8-all-dark');
  await speak();
  await shot('9-recording-dark');
  await page.locator('.composer button[aria-label="Cancel dictation"]').click();
  await mic.waitFor();
  await size(420, 820);
  await page.locator('.mobile-shell .composer').waitFor({ timeout: 10_000 });
  const narrow = await places();
  assert.equal(narrow.sendShown, false);
  await toEnd();
  await shot('10-phone-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await field.fill('Hello');
  await places();
  await shot('11-phone-typed-light');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no horizontal page scroll');
  assert.deepEqual(errors, []);
});
