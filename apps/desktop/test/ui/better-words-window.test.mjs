// Electron window check of 2.1.114 (the hearing model's words everywhere a person speaks) in an isolated profile with the demo
// engine, Chromium's fake microphone fed with a hum, and one localhost server that is both the plain speech service (it hears
// "Verona") and a model that hears the recording itself (it hears "Freilassing", with an unsure place):
//   * a chat's text field: Stop shows the plain words at once; the better ones take their place later – what was typed before,
//     behind and meanwhile stays, and so does the cursor;
//   * words the person changed in between are theirs: the late answer does not touch them;
//   * sent together with typed words the message has the better words, the unsure place, and the recording for the agents;
//   * the task line does the same, and the recording goes with the task;
//   * the hearing model gets the sound, how it was recorded and the typed words, never the plain service's guess.
// Owns: these checks. Never: a real model or a claim about how well one hears.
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
import { wav } from './fixtures/b058/audio.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const PLAIN = 'Wir senden es nach Verona.';
const HEARD = 'Wir senden es nach ⟦?Freilassing|80%|Verlassing 20%|am Anfang undeutlich⟧.';
const BETTER = 'Wir senden es nach Freilassing.';

/** 16 kHz mono PCM16: a hum with harmonics that rises and falls four times a second, so a take holds sound. */
function hum(seconds) {
  const data = Buffer.alloc(16_000 * seconds * 2);
  for (let i = 0; i < data.length / 2; i += 1) {
    const at = i / 16_000;
    const tone = [1, 2, 3, 4].reduce((sum, n) => sum + Math.sin(2 * Math.PI * 140 * n * at) / n, 0);
    data.writeInt16LE(Math.round(tone * 5500 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * at))), i * 2);
  }
  return wav(16_000, data);
}

/** The plain speech service answers at once; the hearing model when `open()` lets it. */
async function speechServer() {
  const asked = [];
  let wait = Promise.resolve();
  let release = () => undefined;
  const server = http.createServer((req, res) => {
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/v1/models') return json(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }, { id: 'voxtral-mini', object: 'model' }] });
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (req.url === '/v1/audio/transcriptions') return json(200, { text: PLAIN });
      if (req.url !== '/v1/chat/completions') return json(404, { error: { message: 'not here' } });
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const parts = body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : [{ type: 'text', text: String(message.content) }]));
      const sound = parts.some((part) => part.type === 'input_audio');
      if (sound) asked.push(parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n'));
      void (sound ? wait : Promise.resolve()).then(() => {
        const text = sound ? HEARD : 'ok';
        if (!body.stream) return json(200, { id: 'c1', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
        send({ role: 'assistant', content: text });
        send({}, 'stop');
        res.end('data: [DONE]\n\n');
        return undefined;
      });
      return undefined;
    });
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port, asked,
    hold: () => { wait = new Promise((resolve) => { release = resolve; }); },
    open: () => release(),
    close: () => { release(); server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); },
  };
}

test('better words: they replace the first ones in the chat\'s field and the task line, and leave cursor and typed words alone', { timeout: 240_000 }, async (t) => {
  const speech = await speechServer();
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-better-words-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const voice = path.join(profile, 'hum.wav');
  await writeFile(voice, hum(30));
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voice}`], cwd: root, timeout: 60_000,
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
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1180, 820); });
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local models', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  await rpc.call('settings.update', { routing: { stt: 'vllm:whisper-1' } }); // the first words come from the plain service, as on a ChatGPT plan
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Parcel', agentIds: [manager.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);

  /** One text field with its microphone: a dictation is recorded, its first words stand in it. */
  const fieldOf = (area, input, { placesCaret = false } = {}) => {
    const field = page.locator(`${area} ${input}`);
    const button = (label) => page.locator(`${area} button[aria-label="${label}"]`);
    const holds = async (words) => {
      const until = Date.now() + 30_000;
      for (;;) {
        const now = await field.inputValue();
        if (now.includes(words)) return now;
        assert.ok(Date.now() < until, `the field holds "${words}": ${JSON.stringify(now)}`);
        await page.waitForTimeout(80);
      }
    };
    return {
      field, holds, button,
      caret: () => field.evaluate((node) => [node.selectionStart, node.selectionEnd]),
      setCaret: (at) => field.evaluate((node, place) => { node.focus(); node.setSelectionRange(place, place); }, at),
      /** `ms` differs from take to take: the fake microphone plays one file, and two takes of the same bytes are one recording, heard once. */
      speak: async (ms) => {
        await button('Dictate').click();
        await button('Stop dictation').waitFor({ timeout: 15_000 });
        await page.waitForTimeout(ms);
        // The chat's field puts the cursor behind the spoken words a moment after they stand there; what is typed or selected
        // before that would be torn apart, so the test goes on once the app has done it.
        if (placesCaret) {
          await field.evaluate((node) => {
            window.caretPlaced = false;
            node.setSelectionRange = function placed(...at) {
              delete this.setSelectionRange;
              this.setSelectionRange(...at);
              window.caretPlaced = true;
            };
          });
        }
        await button('Stop dictation').click();
        const now = await holds(PLAIN);
        if (placesCaret) assert.ok(await field.evaluate((node) => document.activeElement === node), 'the field keeps the cursor while it is spoken into');
        if (placesCaret) await page.waitForFunction(() => window.caretPlaced, undefined, { timeout: 15_000 });
        return now;
      },
    };
  };

  // 1. The chat's field: typed, spoken, typed on; the cursor stands inside the first typed words when the better ones come
  const composer = fieldOf('.composer', 'textarea.composer-input', { placesCaret: true });
  await composer.button('Dictate').waitFor({ timeout: 15_000 });
  await composer.field.fill('Das Paket: ');
  speech.hold();
  assert.equal(await composer.speak(2_000), `Das Paket: ${PLAIN}`, 'the plain words at once');
  await composer.field.press('End');
  await page.keyboard.type(' Danke!');
  await composer.setCaret(4);
  await shot('1-first-words');
  speech.open();
  assert.equal(await composer.holds('Freilassing'), `Das Paket: ${BETTER} Danke!`, 'only the spoken words changed');
  assert.deepEqual(await composer.caret(), [4, 4], 'the cursor stays where it was');
  await page.keyboard.type('große ');
  assert.equal(await composer.field.inputValue(), `Das große Paket: ${BETTER} Danke!`, 'typing goes on right there');
  await shot('2-better-words');
  assert.equal(speech.asked.length, 1, 'heard once');
  assert.match(speech.asked[0], /Recorded in Autark[^\n]*dictated into the text field of a message/, 'told how it was recorded');
  assert.match(speech.asked[0], /Das Paket:/, 'and what was typed around it');
  assert.doesNotMatch(speech.asked[0], /Verona/, 'the plain words are no hint');

  // 2. Sent: the better words, the unsure place and the recording for the agents – and no second hearing
  await page.locator('.composer .send-button').click();
  const until = Date.now() + 30_000;
  let sent;
  while (!sent && Date.now() < until) {
    sent = (await rpc.call('messages.list', { conversationId: chat.id })).find((message) => message.authorKind === 'human');
    await page.waitForTimeout(150);
  }
  assert.equal(sent?.body, `Das große Paket: ${BETTER} Danke!`);
  const [unsure] = sent.meta.marks.uncertain;
  assert.equal(sent.body.slice(unsure.start, unsure.end), 'Freilassing');
  assert.equal(unsure.pct, 80);
  assert.equal(sent.meta.marks.dictated?.length, 1, 'the spoken part has its recording');
  assert.equal(speech.asked.length, 1, 'not heard again when sent');

  // 3. Words changed meanwhile are the person's
  speech.hold();
  await composer.speak(3_000);
  await composer.field.fill('Wir senden es nach Wien.');
  speech.open();
  await page.waitForTimeout(2_500);
  assert.equal(speech.asked.length, 2);
  assert.equal(await composer.field.inputValue(), 'Wir senden es nach Wien.', 'the late answer touches nothing');
  await composer.field.fill('');

  // 4. The task line: the same, and the recording goes with the task
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const line = fieldOf('form.task-input', 'textarea.task-input-field');
  await line.button('Dictate').waitFor({ timeout: 15_000 });
  await line.field.fill('Paket:');
  speech.hold();
  const first = await line.speak(4_000);
  assert.ok(first.startsWith('Paket:') && first.includes('Verona'), first);
  await line.field.press('End');
  await page.keyboard.type(' bitte');
  await line.setCaret(3);
  speech.open();
  const better = await line.holds('Freilassing');
  assert.equal(better, first.replace(PLAIN, BETTER).concat(' bitte'));
  assert.deepEqual(await line.caret(), [3, 3], 'the cursor stays where it was');
  await shot('3-task-line');
  assert.match(speech.asked[2], /dictated into the text field of a task/);
  await line.button('Give').click();
  let files = [];
  for (const end = Date.now() + 40_000; !files.length && Date.now() < end;) {
    for (const one of await rpc.call('chats.list')) {
      const lines = await rpc.call('messages.list', { conversationId: one.id }).catch(() => []);
      files.push(...lines.filter((message) => message.id !== sent.id).flatMap((message) => (message.attachments ?? []).filter((file) => /^audio\//.test(file.mime))));
    }
    if (!files.length) await page.waitForTimeout(400);
  }
  if (!files.length) files = (await rpc.call('tasks.list', {})).flatMap((task) => task.attachments ?? task.files ?? []).filter((file) => /^audio\//.test(file.mime));
  assert.ok(files.length > 0, 'the recording is with the task');
  assert.equal(await line.field.inputValue(), '');
  await shot('4-given');
  assert.deepEqual(errors, []);
});
