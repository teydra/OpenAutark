// Electron window check of the voice settings on Settings › Models (B-078 D17: the Voice page is a group of Models) with the
// demo engine in an isolated test profile:
//   * a reading voice picked in the window is kept on this device over a reload; the shared voice.ttsVoice takes only a
//     speaker number and stays as it was;
//   * #/settings/models: the Voice group (#settings-voice) holds "Reading voice" and "Learned words"; the call voice is the
//     "Voice conversation" use row in #settings-uses (provider: the keys that talk, or This PC);
//   * while paid use is off (routing.allowPaidFallback) the OpenAI key billed per use is in the provider list, disabled, with
//     "paid use is off" and where to turn it on (settings.json: routing.allowPaidFallback); a click on it saves nothing;
//   * Voice conversation starts on This PC (voice.realtime 'off'); with an OpenAI key (a local OpenAI-shaped model list stands
//     in for OpenAI) the key is offered and picking it saves routing.voice "<key id>:<VOICE_DEFAULTS.openai>" and voice.realtime 'auto';
//     back to This PC saves 'off'; the row never moves;
//   * a Google key without a listed Live model: picking it saves Gemini Live's default (VOICE_DEFAULTS), and the row names that key, not the first one;
//   * the speech models group names this PC's models with their actions (nothing is downloaded here);
//   * a line said live is a line of this device's call: the chat shows the call as one bubble ("Call · <time> · running",
//     open while it runs) holding the line and the answer, and with a duration once it ended;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { expectStable, measureBoxes } from './lib/stable.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { VOICE_DEFAULTS } from '../../src/shared/model/models-uses.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const PERSON_TOKEN = randomBytes(24).toString('hex'); // FX1: a test profile hands main the person token (main/runtime-link.ts personTokenOf)

/** An OpenAI-shaped model list on localhost: the key's connection check passes without the internet. */
async function fakeOpenAi() {
  const server = createServer((req, res) => {
    const ok = req.method === 'GET' && req.url === '/v1/models';
    res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? { object: 'list', data: [{ id: VOICE_DEFAULTS.openai, object: 'model' }] } : { error: { message: 'not here' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('Settings › Models: the Voice group, the voice conversation use saved, the key named, nothing moves', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-voice-settings-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  let person;
  t.after(async () => {
    rpc?.close?.();
    person?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 820);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const current = async () => rpc.call('settings.get');
  const voice = async () => (await current()).voice;
  const until = async (check, what) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await page.waitForTimeout(150)) if (await check()) return;
    assert.fail(`timed out: ${what}`);
  };

  // One system voice with a known name, in every load of the page (a test PC may have none).
  await page.addInitScript(() => { speechSynthesis.getVoices = () => [{ name: 'Test voice', lang: 'en-US', voiceURI: 'test', default: false, localService: true }]; });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-voice');
  await group.waitFor({ timeout: 15_000 });
  const labels = (await group.locator('.set-row-label').allTextContents()).map((text) => text.trim());
  assert.deepEqual(labels.map((label) => label.replace(/ \(\d+\)$/, '')), ['Reading voice', 'Learned words'], 'the Voice group keeps only these two');

  // The reading voice is this device's own (08.12.2026): the shared setting takes only the speaker number of the PC's voice;
  // a system voice picked here is kept on this device, over a reload.
  await assert.rejects(rpc.call('settings.update', { voice: { ttsVoice: 'Test voice' } }), /Choose a system voice in Settings › Models on that device/);
  await rpc.call('settings.update', { voice: { ttsVoice: '3' } });
  const readingVoice = group.getByRole('combobox', { name: 'Reading voice' });
  await until(async () => /Default/.test(await readingVoice.textContent()), 'nothing picked on this device: Default');
  await readingVoice.click();
  await page.getByRole('option', { name: 'Test voice', exact: true }).click();
  await until(async () => /Test voice/.test(await readingVoice.textContent()), 'the voice is picked');
  await page.reload();
  await group.waitFor({ timeout: 60_000 });
  await until(async () => /Test voice/.test(await readingVoice.textContent()), 'the pick is still there after a reload');
  assert.equal(await page.evaluate(() => localStorage.getItem('autark.readingVoice')), 'Test voice', 'kept on this device');
  assert.equal((await voice()).ttsVoice, '3', 'a pick on this device never writes the shared settings');
  // The call voice: the uses' Voice conversation row, behind "Advanced" (0.3.21, d1e229d8: the uses are chosen automatically).
  const advanced = page.locator('#settings-uses button', { hasText: 'Advanced' });
  await advanced.waitFor({ timeout: 15_000 });
  await advanced.click();
  assert.equal(await advanced.getAttribute('aria-expanded'), 'true');
  const PROVIDER = '[role="combobox"][aria-label="Voice conversation: provider"]';
  const ROW = `#settings-uses .use-row:has(${PROVIDER})`;
  const provider = page.locator(`#settings-uses ${PROVIDER}`);
  const conversation = page.locator(ROW);
  const accountRow = (label) => page.locator('#settings-models .account-row', { hasText: label });
  async function waitForVoiceRow(label) {
    // the key's row comes in above and pushes the use row down: measure once it is in and the row is in view (else the click's
    // own scroll-into-view reads as a move)
    await accountRow(label).waitFor({ timeout: 15_000 });
    await conversation.scrollIntoViewIfNeeded();
    // The connection check can add a hint later. A page scroll closes the open select.
    let [previous] = await measureBoxes(page, [ROW]);
    let steady = 0;
    for (const end = Date.now() + 15_000; Date.now() < end;) {
      await page.waitForTimeout(100);
      const [box] = await measureBoxes(page, [ROW]);
      const unchanged = box && box.width && box.height && previous && ['x', 'y', 'width', 'height'].every((key) => box[key] === previous[key]);
      steady = unchanged ? steady + 1 : 0;
      if (steady === 5) return;
      previous = box;
    }
    assert.fail(`Voice conversation row did not settle for 500 ms after adding "${label}" (last box: ${JSON.stringify(previous)})`);
  }
  await provider.waitFor({ timeout: 15_000 });
  await provider.scrollIntoViewIfNeeded();
  assert.equal((await voice()).realtime, 'off', 'calls use this PC by default');
  assert.match(await provider.textContent(), /This PC/);
  assert.match(await conversation.locator('.set-row-hint').textContent(), /^Live spoken calls: a real-time model, or this PC/);
  // 3.1.234 (Sara): no use's description ends in '…' – the hint wraps whole, nothing clamped or cut
  const clipped = await page.locator('#settings-uses .use-row .set-row-hint').evaluateAll((hints) => hints.filter((hint) => hint.scrollHeight > hint.clientHeight + 1 || hint.scrollWidth > hint.clientWidth + 1).map((hint) => hint.textContent));
  assert.deepEqual(clipped, [], 'every use row shows its whole description');
  // Nothing on this PC yet: the group says where they come from; nothing is downloaded from that group.
  await page.locator('#settings-speech-models .set-row-label', { hasText: 'None yet' }).waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('#settings-speech-models').getByRole('button', { name: 'Download', exact: true }).count(), 0, 'no download in the speech models group');
  await shot('voice-settings-01-light');

  // An OpenAI key: offered for the call voice; picking it saves its realtime model; nothing moves.
  const openai = await fakeOpenAi();
  t.after(() => openai.close());
  // a key billed per use serves calls only while paid use is allowed (30.11.2026, accounts/paid-lock.ts). With paid use off
  // (07.12.2026) the row shows the key, disabled, with why and where paid use is turned on – a pick there saves nothing.
  assert.notEqual((await current()).routing.allowPaidFallback, true, 'paid use starts off');
  const key = await rpc.call('accounts.add', { provider: 'openai', label: 'Voice key', apiKey: 'sk-test-voice-0000000000', baseUrl: openai.url });
  const rows = [ROW, `${ROW} .set-row-hint`, '#settings-voice'];
  await waitForVoiceRow('Voice key');
  await provider.click();
  const locked = page.getByRole('option', { name: /Voice key/ });
  await locked.waitFor({ timeout: 15_000 });
  assert.equal(await locked.getAttribute('aria-disabled'), 'true', 'the key is shown, disabled');
  const why = (await locked.locator('small').textContent()).trim();
  assert.match(why, /paid use is off/, 'with the reason');
  assert.match(why, /settings\.json: routing\.allowPaidFallback/, 'and where paid use is turned on');
  await shot('voice-settings-02-paid-off');
  await locked.click({ force: true }); // a person can still press it: the press must save nothing
  await page.waitForTimeout(400);
  assert.equal((await voice()).realtime, 'off', 'a disabled key is no pick: nothing saved');
  assert.match(await provider.textContent(), /This PC/);
  if (await page.locator('.select-list').count()) await page.keyboard.press('Escape');
  // this person allows paid use: the key becomes an ordinary choice
  await rpc.call('settings.update', { routing: { allowPaidFallback: true } });
  await page.waitForTimeout(300);
  await conversation.scrollIntoViewIfNeeded();
  await expectStable(page, rows, async () => {
    await provider.click();
    await page.getByRole('option', { name: 'Voice key' }).click();
    await until(async () => (await voice()).realtime === 'auto', 'voice.realtime auto');
    await page.waitForTimeout(200);
  });
  assert.equal((await current()).routing.voice, `${key.id}:${VOICE_DEFAULTS.openai}`, 'routing.voice names the key and its realtime model (VOICE_DEFAULTS)');
  await until(async () => /Voice key/.test(await provider.textContent()), `the row names the key (shows "${await provider.textContent()}")`);
  assert.ok((await conversation.textContent()).includes(VOICE_DEFAULTS.openai), 'the row names the realtime model');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('voice-settings-03-realtime-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Back to this PC's speech.
  await expectStable(page, rows, async () => {
    await provider.click();
    await page.getByRole('option', { name: 'This PC', exact: true }).click();
    await until(async () => (await voice()).realtime === 'off', 'voice.realtime off');
    await page.waitForTimeout(200);
  });

  // A Google key beside that one: offered for Voice with Gemini Live's default. Only Google's own address makes a connection a
  // Google one, so this made-up key may meet Google's model list once – refused there, the account turns 'error' and the
  // runtime rightly serves calls with the working key and says the pick is not available (calls/realtime/setup.ts usable);
  // so here only what the pick writes is checked, and "the row names the chosen key" below with a second key that works.
  const gemini = await rpc.call('accounts.add', { provider: 'google', label: 'Gemini key', apiKey: 'g-test-voice-0000000000' });
  await waitForVoiceRow('Gemini key');
  await provider.click();
  await page.getByRole('option', { name: 'Gemini key' }).click();
  await until(async () => { const voiceRoute = (await current()).routing.voice ?? ''; return voiceRoute === VOICE_DEFAULTS.google || voiceRoute.endsWith(`:${VOICE_DEFAULTS.google}`); }, 'routing.voice names Gemini Live (VOICE_DEFAULTS)');
  assert.equal(gemini.provider, 'google');
  assert.equal((await voice()).realtime, 'auto', 'picking a model turns Realtime voice on');
  await shot('voice-settings-06-gemini-live');
  await rpc.call('accounts.remove', { id: gemini.id });
  await accountRow('Gemini key').waitFor({ state: 'detached', timeout: 15_000 });

  // A second OpenAI key, as good as the first: picking it, the row names that key, not the first one of its provider.
  const second = await rpc.call('accounts.add', { provider: 'openai', label: 'Second voice key', apiKey: 'sk-test-voice-1111111111', baseUrl: openai.url });
  await waitForVoiceRow('Second voice key');
  await provider.click();
  await page.getByRole('option', { name: 'Second voice key' }).click();
  await until(async () => (await current()).routing.voice === `${second.id}:${VOICE_DEFAULTS.openai}`, 'routing.voice names the second key');
  await until(async () => /Second voice key/.test(await provider.textContent()), `the row names the chosen key, not the first one (shows "${await provider.textContent()}")`);
  await provider.click();
  await page.getByRole('option', { name: 'This PC', exact: true }).click();
  await until(async () => (await voice()).realtime === 'off', 'voice.realtime off again');
  await rpc.call('accounts.remove', { id: second.id });
  await rpc.call('accounts.remove', { id: key.id });

  // A line said live in a chat with one agent, in the real composition: stored quiet as a call line; the fake model's answer to
  // the talker is no {say, relay}, so the agent itself answers, with a line the device reads (the talker's own line: talker.test.ts).
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const call = await rpc.call('chats.create', { title: 'Call', agentIds: [manager.id] });
  person = await connect(info.port, PERSON_TOKEN, 'cli'); // calls v3: a call line is the person's own; runtime.json's launch token is no person
  const line = await person.call('messages.send', { conversationId: call.id, body: 'Hello in the call', speech: { source: 'endpoint', live: true } });
  assert.equal(line.silent, true, 'a live line is stored quiet');
  assert.ok(line.meta.call, 'as a call line');
  await until(async () => (await rpc.call('messages.list', { conversationId: call.id })).some((message) => message.authorId === manager.id && message.state === 'final' && !message.silent && message.meta.call), 'the agent answers the live line');
  // 3.1.91 / 1.4.7679: the talk is ONE call item in the chat; its lines are no rows and no transcript opens in the chat –
  // the item's sheet holds them, the line and the answer each as its message.
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, call.id);
  const bubble = page.locator('.call-transcript .call-item');
  await bubble.waitFor({ timeout: 15_000 });
  assert.equal(await bubble.count(), 1, 'one item for the call');
  assert.match((await bubble.getAttribute('aria-label') ?? '').trim(), /^Call · .+ · running$/, 'the item is named by the call title (B-085)');
  assert.equal((await bubble.locator('.call-item-state').textContent()).trim(), 'On call');
  assert.equal(await page.locator('.message-scroller .message', { hasText: 'Hello in the call' }).count(), 0, 'the line is no row of the chat');
  await shot('voice-settings-07-talk-in-chat');
  await person.call('calls.end', { callId: line.meta.call.id });
  await until(async () => /^Call · .+ · \d+:\d{2}$/.test((await bubble.getAttribute('aria-label') ?? '').trim()), 'the ended call shows how long it ran');
  assert.equal((await bubble.locator('.call-item-state').textContent()).trim(), 'Call ended');
  await bubble.click();
  const sheet = page.locator('.call-transcript-sheet');
  await sheet.locator('.message.human', { hasText: 'Hello in the call' }).waitFor({ timeout: 15_000 }); // the row itself, in full
  assert.ok(await sheet.locator('.message.agent').count() > 0, 'the answer is a line of the call, in its sheet');
  assert.match((await sheet.textContent()) ?? '', /Call with .+ · Today \d{1,2}:\d{2}/, 'the sheet\'s title: "Call with … · Today 20:55 · 48s"');
  await shot('voice-settings-08-call-sheet');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  await group.waitFor({ timeout: 15_000 });

  for (const [width, height, name] of [[640, 480, 'voice-settings-04-640x480'], [420, 860, 'voice-settings-05-phone']]) {
    await size(width, height);
    await page.waitForTimeout(600);
    await page.evaluate(() => document.getElementById('settings-voice')?.scrollIntoView({ block: 'start' }));
    await shot(name);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll at ${width}×${height} (${overflow}px)`);
  }

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
