// Electron window check of Settings › Models with Ollama stopped (Sara's 0.3.42 finding, task 21.4.33): the row said
// "Paused briefly" and still listed a model. Now an Ollama that does not answer (Account.state 'unreachable') says "Not running"
// with one line of what to do, the row turns "Connected" again by itself (the runtime's monitor asks), and no model of it is
// listed. The demo engine has no Ollama, so accounts.list and models.list are answered from a small in-page state (as
// accounts-view-window.test.mjs does); nothing is switched on, signed in or changed. The page flips the state to 'ok' on demand
// (window.__wfDown.up()) to show the row coming back.
// Run: npm run build && node --test test/ui/ollama-not-running-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { showCompany } from './lib/company-window.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const account = { id: 'acc-ollama', provider: 'ollama', label: 'Ollama', auth: 'local', baseUrl: 'http://127.0.0.1:11434', state: 'unreachable', priority: 0, enabled: true, detected: true, createdAt: 1 };
  const model = { id: 'ollama:llama3.2:3b', provider: 'ollama', model: 'llama3.2:3b', name: 'llama3.2:3b', engine: 'compatible', efforts: ['none'], caps: {}, tier: 'local', strengths: {}, available: false, accounts: ['acc-ollama'] };
  const state = { accounts: [account] };
  let port = null;
  const deliver = (data) => dispatch.call(port, new MessageEvent('message', { data }));
  Object.defineProperty(window, '__wfDown', { value: { up: () => { state.accounts = [{ ...account, state: 'ok' }]; model.available = true; } } });
  const FAKED = new Set(['accounts.list', 'accounts.detect', 'accounts.running', 'models.list']);
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!FAKED.has(method)) return post.call(this, frame, ...rest);
    port = this;
    const answer = (result) => setTimeout(() => deliver({ id: frame.id, result }), 0);
    if (method === 'accounts.list') return answer(state.accounts);
    if (method === 'accounts.running') return answer({});
    if (method === 'models.list') return answer([model]);
    return answer({ checkedAt: Date.now(), localServers: [], envKeys: [], found: [], clis: [] });
  };
})();`;

test('Settings › Models: a stopped Ollama says "Not running" with one way out, lists no model, never "Paused briefly"', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-ollama-down-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  t.after(async () => {
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 1000);
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await showCompany(page, profile);
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const row = page.locator('#settings-models .account-row.provider-ollama');
  await row.waitFor({ timeout: 15_000 });
  await row.locator('.account-failing').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(400);
  await row.screenshot({ path: path.join(shots, 'ollama-not-running.png') });

  assert.equal((await row.locator('.state-chip').textContent())?.trim(), 'Not running');
  assert.equal((await row.locator('.account-failing').textContent())?.trim(), 'Ollama is not running on this PC. Start Ollama, then this row turns Connected by itself.');
  const text = (await row.textContent()) ?? '';
  assert.doesNotMatch(text, /Paused briefly|Available again/, 'not a pause');
  assert.doesNotMatch(text, /\d+ models?/, 'no model counted while the server is down');
  assert.equal(errors.length, 0, errors.join('\n'));
});
