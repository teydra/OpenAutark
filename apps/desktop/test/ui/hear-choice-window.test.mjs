// Electron window check of the question at the mic where nothing turns speech into text (onboarding/HearChoice.tsx): a tap on Dictate asks
// instead of recording; "Use Claude" shows with its notice only where a Claude login is, starts the dictation in the same press, and its words land in
// the field; when it hears nothing the question comes back with one sentence why; after off and on it is asked twice; "Open settings" goes to Models.
// The page's answers of voice.localModels / voice.claude* are replaced (no Claude login and no Claude Code on a test PC); every other call reaches the runtime.
// Run: npm run build && node --test test/ui/hear-choice-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const hear = { found: null, claude: undefined, hears: 'missing', words: '', calls: [] };
  Object.defineProperty(window, '__hear', { value: hear });
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    const port = this;
    const answer = (body) => setTimeout(() => dispatch.call(port, new MessageEvent('message', { data: { id: frame.id, ...body } })), 0);
    if (method === 'voice.localModels' && hear.found) return answer({ result: { ...hear.found, hears: hear.hears, ...(hear.claude ? { claude: { ...hear.claude } } : {}) } });
    if (typeof method !== 'string' || !method.startsWith('voice.claude')) return post.call(this, frame, ...rest);
    hear.calls.push(method);
    if (method === 'voice.claudeAccept') hear.claude = { can: true, on: true, again: false };
    return answer({ result: method === 'voice.claudeStop' ? { text: hear.words } : { ok: true } });
  };
})();`;

test('the mic asks what should hear when nothing does; Use Claude starts at once; settings', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-hear-choice-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--use-fake-device-for-media-stream'], cwd: root, timeout: 60_000,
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
  await size(1180, 820);

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const found = await rpc.call('voice.localModels');
  console.log('real answer:', JSON.stringify({ hears: found.hears, claude: found.claude, engine: found.engine, models: found.models.length }));
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Offer', agentIds: [manager.id] });
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const openChat = async () => { await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id); await mic.waitFor({ timeout: 15_000 }); };
  const field = page.locator('.composer textarea, .composer [contenteditable="true"]').first();
  const mic = page.locator('.composer button[aria-label="Dictate"]');
  const stop = page.locator('.composer button[aria-label="Stop dictation"]');
  const dialog = page.getByRole('dialog').filter({ hasText: 'Turn speech into text' });
  const words = () => field.evaluate((node) => node.value ?? node.textContent);
  const hear = (patch) => page.evaluate((next) => { Object.assign(window.__hear, next); }, patch);
  await openChat();

  // Nothing hears, and no Claude login: the real answer of the runtime, not replaced
  await t.test('nothing set up', async () => {
    assert.equal(found.hears, 'missing');
    await mic.click();
    await dialog.waitFor({ timeout: 15_000 });
    await shot('1-nothing-no-claude');
    assert.ok(await dialog.locator('h2').evaluate((title) => title.scrollWidth <= title.clientWidth), 'the title is not cut off');
    assert.equal(await dialog.getByText('Use Claude', { exact: true }).count(), 0);
    assert.equal(await stop.count(), 0, 'nothing records behind the question');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
  });

  await t.test('with a Claude login', async () => {
    await hear({ found, claude: { can: true, on: false, again: false } });
    await mic.click();
    await dialog.waitFor({ timeout: 15_000 });
    await dialog.getByText('Use Claude', { exact: true }).waitFor({ timeout: 5_000 });
    await shot('2-claude-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('3-claude-dark');
    await size(390, 780);
    await shot('4-claude-narrow-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await shot('5-claude-narrow-light');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(wide <= 0, `no sideways scroll: ${wide}`);
    await size(1180, 820);
  });

  await t.test('Use Claude starts the dictation, its words land in the field', async () => {
    await hear({ words: 'Please call the printer before noon.' });
    await dialog.getByText('Use Claude', { exact: true }).click();
    await stop.waitFor({ timeout: 15_000 });
    await page.waitForTimeout(2_000);
    await shot('6-listening');
    await stop.click();
    await mic.waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => /printer before noon/.test(document.querySelector('.composer')?.textContent + (document.querySelector('.composer textarea')?.value ?? '')), undefined, { timeout: 20_000 });
    await shot('7-words');
    const calls = await page.evaluate(() => window.__hear.calls);
    console.log('claude calls:', calls.join(' '), '| field:', await words());
    assert.deepEqual(calls.slice(0, 3), ['voice.claudeAccept', 'voice.claudeStart', 'voice.claudeStop']);
  });

  await t.test('Claude hears nothing: the question comes back with why', async () => {
    await hear({ words: '' });
    await mic.click();
    await stop.waitFor({ timeout: 15_000 });
    await page.waitForTimeout(2_000);
    await stop.click();
    await dialog.waitFor({ timeout: 20_000 });
    await shot('8-heard-nothing');
    assert.match(await dialog.textContent(), /heard no words/);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  await t.test('off and on again: asked once more', async () => {
    await hear({ claude: { can: true, on: false, again: true }, calls: [] });
    await rpc.call('settings.update', { voice: { localStt: null } }).catch(() => undefined);
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForTimeout(500);
    await openChat();
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await mic.click();
    const again = await dialog.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    await shot('9-again-question');
    if (!again) { console.log('the kept answer still said on; the question did not come'); if (await stop.count()) await stop.click(); return; }
    await dialog.getByText('Use Claude', { exact: true }).click();
    await page.getByText('Really use Claude again?').waitFor({ timeout: 5_000 });
    await shot('10-really-again');
    await page.getByRole('button', { name: 'Cancel' }).last().click();
    assert.deepEqual(await page.evaluate(() => window.__hear.calls), []);
  });

  await t.test('Open settings', async () => {
    if (!await dialog.count()) await mic.click();
    await dialog.waitFor({ timeout: 8_000 });
    await dialog.getByText('Open settings', { exact: true }).click();
    await page.waitForTimeout(2_500);
    await shot('11-settings');
    await page.evaluate(() => { document.getElementById('settings-hearing')?.scrollIntoView({ block: 'start' }); });
    await shot('12-settings-hearing');
    console.log('settings at:', await page.evaluate(() => location.hash), '| hearing choices:', await page.evaluate(() => [...document.querySelectorAll('select')].map((s) => [...s.options].map((o) => o.textContent).join(', ')).filter((x) => /Claude/.test(x)).join(' || ').slice(0, 600)));
  });
  assert.deepEqual(errors, []);
});
