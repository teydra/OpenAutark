// Electron window check of the voice settings on Settings › Models (B-078 D17: the Voice page is a group of Models) with the
// demo engine in an isolated test profile:
//   * a reading voice picked in the window is kept on this device over a reload (no shared setting holds it);
//   * #/settings/models: one group per area; Hearing holds "Learned words", Speaking "Reading voice"; with no speech model on
//     this PC there is no speech models group;
//   * a line said live is a line of this device's call: the chat shows the call as one bubble ("Call · <time> · running",
//     open while it runs) holding the line and the answer, and with a duration once it ended;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const PERSON_TOKEN = randomBytes(24).toString('hex'); // FX1: a test profile hands main the person token (main/runtime-link.ts personTokenOf)

test('Settings › Models: the Voice group; a live line is a call in the chat', { timeout: 240_000 }, async (t) => {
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
  const until = async (check, what) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await page.waitForTimeout(150)) if (await check()) return;
    assert.fail(`timed out: ${what}`);
  };

  // One system voice with a known name, in every load of the page (a test PC may have none).
  await page.addInitScript(() => { speechSynthesis.getVoices = () => [{ name: 'Test voice', lang: 'en-US', voiceURI: 'test', default: false, localService: true }]; });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-speaking');
  await group.waitFor({ timeout: 15_000 });
  // C17 (19.12.2026): what the AI can do, one group per area, each row in exactly one of them.
  const areas = () => page.locator('.set-group[id^="settings-"]').evaluateAll((groups) => groups.map((item) => [
    item.querySelector('h3')?.textContent.trim(), [...item.querySelectorAll('.set-row-label')].map((label) => label.textContent.trim().replace(/ \(\d+\)$/, '')),
  ]));
  await until(async () => (await page.locator('#settings-using .ability-row').count()) === 2 && (await page.locator('#settings-sounds .use-row').count()) === 2, 'the rows of every area');
  assert.deepEqual((await areas()).filter(([title]) => !['Providers', 'Calling'].includes(title)), [
    ['Spending', ['Spent by agents', 'Limit per task']],
    ['Moonwalk', ['Time limit per job', 'Slow enough to follow']],
    ['Hearing', ['Speech to text', 'Learned words', 'Hear sounds']],
    ['Speaking', ['Text to speech', 'Voiceovers', 'Reading voice']],
    ['Images', ['Images', 'See images']],
    ['Video', ['Video', 'See video']],
    ['Music and sounds', ['Music', 'Sound effects']],
    ['Websites and this PC', ['Use websites', 'Use this PC']],
  ]);

  // The reading voice is this device's own (08.12.2026, the only one since the local voice went 17.12.2026): a system voice
  // picked here is kept on this device, over a reload.
  const readingVoice = group.getByRole('combobox', { name: 'Reading voice' });
  await until(async () => /Default/.test(await readingVoice.textContent()), 'nothing picked on this device: Default');
  await readingVoice.click();
  await page.getByRole('option', { name: 'Test voice', exact: true }).click();
  await until(async () => /Test voice/.test(await readingVoice.textContent()), 'the voice is picked');
  await page.reload();
  await group.waitFor({ timeout: 60_000 });
  await until(async () => /Test voice/.test(await readingVoice.textContent()), 'the pick is still there after a reload');
  assert.equal(await page.evaluate(() => localStorage.getItem('autark.readingVoice')), 'Test voice', 'kept on this device');
  assert.equal(await page.locator('#settings-speech-models').count(), 0, 'no speech model on this PC: no group');
  await shot('voice-settings-01-light');
  const areaShots = async (kind) => {
    for (const id of ['settings-hearing', 'settings-video']) {
      await page.evaluate((target) => document.getElementById(target)?.scrollIntoView({ block: 'start' }), id);
      await shot(`voice-settings-02-${id.slice(9)}-${kind}`);
    }
  };
  await areaShots('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await areaShots('dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // A line said live in a chat with one agent, in the real composition: a call line the agent itself answers (the free talker
  // voice is gone, 8b5e9ae64, so nothing holds the line back quiet), with a line the device reads.
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const call = await rpc.call('chats.create', { title: 'Call', agentIds: [manager.id] });
  person = await connect(info.port, PERSON_TOKEN, 'cli'); // calls v3: a call line is the person's own; runtime.json's launch token is no person
  const line = await person.call('messages.send', { conversationId: call.id, body: 'Hello in the call', speech: { source: 'endpoint', live: true } });
  assert.ok(!line.silent, 'a live line reaches the agent as it is');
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
    await page.evaluate(() => document.getElementById('settings-hearing')?.scrollIntoView({ block: 'start' }));
    await shot(name);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll at ${width}×${height} (${overflow}px)`);
  }

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
