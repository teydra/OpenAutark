// Electron window check of the model select on an agent's page (wish 2, 19.12.2026): the same model over several plans and keys
// stands there once, the newest version of each family first; the older ones wait behind "Older versions", which unfolds in place
// by a click and by the keyboard, and an older one can be chosen. The demo engine has one model, so models.list is answered from
// a fixed list in the page (as ollama-not-running-window.test.mjs does) and models.setPolicy is only recorded.
// Run: npm run build && node --test test/ui/model-select-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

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
  const entry = (id, name) => ({ id, name, provider: id.slice(0, id.indexOf(':')), model: id.slice(id.indexOf(':') + 1), engine: 'compatible', efforts: ['none'], caps: { tools: true }, tier: 'frontier', strengths: {}, available: true, accounts: ['acc-demo'] });
  const list = [
    entry('claude:claude-opus-5-5', 'Claude Opus 5.5'), entry('anthropic:claude-opus-5-5', 'Claude Opus 5.5'), entry('openrouter:anthropic/claude-opus-5.5', 'Claude Opus 5.5'),
    entry('codex:gpt-6.1-sol', 'GPT-6.1 Sol'), entry('openai:gpt-6.1-sol', 'GPT-6.1 Sol'), entry('claude:claude-haiku-5-5', 'Claude Haiku 5.5'),
    entry('claude:claude-opus-4-6', 'Claude Opus 4.6'), entry('openrouter:anthropic/claude-opus-4.6', 'Claude Opus 4.6'), entry('codex:gpt-5.4-sol', 'GPT-5.4 Sol'),
  ];
  window.__wfPolicies = [];
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (method !== 'models.list' && method !== 'models.setPolicy') return post.call(this, frame, ...rest);
    if (method === 'models.setPolicy') window.__wfPolicies.push(frame.params);
    setTimeout(() => dispatch.call(this, new MessageEvent('message', { data: { id: frame.id, result: method === 'models.list' ? list : { ok: true } } })), 0);
  };
})();`;

test('the agent page offers each model once; older versions unfold by click and keyboard', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-model-select-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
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
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 860); });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, manager.id);

  const select = page.locator('.agent-view .profile').getByRole('combobox', { name: 'Model', exact: true });
  const rows = page.getByRole('listbox', { name: 'Model' }).locator('.select-option-label');
  const picked = () => page.evaluate(() => window.__wfPolicies.map((params) => params.policy.pin));
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const current = ['Claude Opus 5.5', 'GPT-6.1 Sol', 'Claude Haiku 5.5', 'Older versions'];
  const older = ['Claude Opus 4.6', 'GPT-5.4 Sol'];
  await select.waitFor({ timeout: 15_000 });

  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await select.click();
    await rows.filter({ hasText: 'Older versions' }).waitFor({ timeout: 15_000 });
    assert.deepEqual((await rows.allTextContents()).slice(1), current, 'each model once, after the automatic choice');
    await shot(`model-select-${scheme}`);
    await rows.filter({ hasText: 'Older versions' }).click();
    assert.deepEqual((await rows.allTextContents()).slice(1), [...current, ...older], 'unfolded in place, the list still open');
    await shot(`model-select-older-${scheme}`);
    await page.keyboard.press('Escape');
    await rows.first().waitFor({ state: 'detached' });
  }
  assert.deepEqual(await picked(), [], 'looking chooses nothing');

  await select.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  assert.deepEqual((await rows.allTextContents()).slice(1), [...current, ...older], 'the keyboard unfolds it too');
  await page.keyboard.press('Enter');
  await rows.first().waitFor({ state: 'detached' });
  assert.deepEqual(await picked(), ['claude:claude-opus-4-6'], 'the first older version, by its own id');

  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
