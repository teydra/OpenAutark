// An agent opens and changes Settings as the person would (CEO 19.12.2026: "die KI wirklich alle Einstellungen"): with
// settings.open it reads the page General of the open window, with settings.change it sets the window's own text size, a
// setting of the account and one of the PC in one call; the window shows all three at once, and null takes them back.
// Isolated test data, the demo engine. SCREENSHOTS=<dir> keeps the screenshots. Run: npm run test:ui   (needs a fresh build)
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const PERSON = randomBytes(24).toString('hex'); // a test profile hands main the person's token (main/runtime-link.ts personTokenOf)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('an agent reads and changes the settings of the open window, the account and the PC', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-settings-ai-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 120_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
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
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900));

  const manager = (await rpc.call('agents.list')).find((agent) => agent.status !== 'archived');
  const agent = await rpc.call('agents.create', { name: 'Lena', role: 'Assistant', managerId: manager.id });
  const chat = await rpc.call('chats.create', { title: 'Settings by Lena', agentIds: [agent.id] });
  const does = async (tool, args) => {
    const sent = await rpc.call('messages.send', { conversationId: chat.id, body: `@Lena [[tool:${tool} ${JSON.stringify(args)}]]`, mentions: [agent.id] });
    for (let tries = 0; tries < 300; tries++) {
      const messages = await rpc.call('messages.list', { conversationId: chat.id, limit: 30 });
      const answer = messages.find((message) => message.authorId === agent.id && message.seq > sent.seq && message.body && message.state === 'final')?.body;
      if (answer) return answer;
      await page.waitForTimeout(200);
    }
    throw new Error(`no answer to ${tool}`);
  };
  const textSize = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--text-size').trim());
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  await page.evaluate(() => { location.hash = '#/settings/general'; });
  const field = page.getByRole('spinbutton', { name: 'Text size' }).or(page.getByRole('textbox', { name: 'Text size' })).first();
  await field.waitFor({ timeout: 20_000 });
  const awake = page.getByRole('switch', { name: 'Keep this PC awake' });
  const before = { size: await textSize(), field: await field.inputValue(), awake: await awake.getAttribute('aria-checked') };
  assert.equal(before.field, '14');
  await shot('1-before');

  const opened = await does('settings.open', { page: 'general' });
  assert.match(opened, /screen\.textPx = 14/, 'the value the open window has');
  assert.match(await does('settings.open', { page: 'pc' }), /preferences\.keepPcAwake = true/);

  const changed = await does('settings.change', { set: { 'screen.textPx': 20, 'preferences.theme': 'dark', 'preferences.keepPcAwake': false } });
  assert.match(changed, /screen\.textPx = 20/);
  assert.match(changed, /preferences\.theme = "?dark/);
  assert.match(changed, /preferences\.keepPcAwake = false/);
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, { timeout: 10_000 });
  assert.equal(await field.inputValue(), '20');
  assert.notEqual(await textSize(), before.size, 'the window shows the new size at once');
  assert.equal(await awake.getAttribute('aria-checked'), 'false');
  assert.equal((await rpc.call('settings.get')).preferences.keepPcAwake, false, 'kept in the settings file too');
  await shot('2-changed');

  const refused = await does('settings.change', { set: { 'screen.textPx': 400 } });
  assert.match(refused, /10|24/, 'says what it takes');
  assert.equal(await field.inputValue(), '20', 'a wrong value changes nothing');
  assert.match(await does('settings.change', { set: { 'security.mode': 'secure' } }), /person|Security/i);
  assert.equal((await rpc.call('settings.get')).security.mode, 'trust', 'the security section stays the person\'s');

  await does('settings.change', { set: { 'screen.textPx': null, 'preferences.theme': null, 'preferences.keepPcAwake': null } });
  for (let tries = 0; tries < 50 && (await field.inputValue()) !== '14'; tries++) await page.waitForTimeout(100);
  assert.deepEqual({ size: await textSize(), field: await field.inputValue(), awake: await awake.getAttribute('aria-checked') }, before, 'null is the default again');
  await shot('3-back');
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await shot('4-chat');
  assert.deepEqual(errors, [], 'no page errors');
});
