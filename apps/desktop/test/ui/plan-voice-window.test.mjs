// Calls rebuilt P4b (07.12.2026): Electron window check of the switch "Use this ChatGPT plan for calls" in Settings ›
// Models – a Codex plan row shows it, off by default, with the plain hint that it is unofficial; a Claude plan row has no
// such switch; a tap asks accounts.update {planVoice: true} and the row shows it on. The demo engine has no plan accounts,
// so accounts.list / detect / running / update are answered from a small in-page state (as accounts-view-window.test.mjs
// does); nothing reaches a provider. Screenshots: PC and phone width, light and dark, the switch off and on.
// Run: npm run build && node --test test/ui/plan-voice-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** Page init script: one Codex plan and one Claude plan (made-up e-mails); window.__wfVoice.calls records the updates. */
const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const now = Date.now(), H = 3600000, D = 24 * H;
  const calls = [];
  const read = (...windows) => ({ readAt: now, windows: windows.map(([name, usedPercent, inMs]) => ({ name, windowMinutes: name === '5h' ? 300 : 10080, usedPercent, resetsAt: now + inMs })) });
  const plan = (id, provider, label, priority, extra) => ({ id, provider, label, auth: 'cli', state: 'ok', plan: provider === 'claude' ? 'max' : 'pro', priority, enabled: true, detected: false, createdAt: priority + 1, ...extra });
  const state = { accounts: [
    plan('acc-codex', 'codex', 'Codex', 0, { email: 'ava@example.org', limits: read(['5h', 20, 2 * H], ['weekly', 35, 5 * D]) }),
    plan('acc-claude', 'claude', 'Claude Code', 0, { email: 'ben@example.org', limits: read(['5h', 10, 3 * H], ['weekly', 40, 4 * D]) }),
  ] };
  let port = null;
  const deliver = (data) => dispatch.call(port, new MessageEvent('message', { data }));
  Object.defineProperty(window, '__wfVoice', { value: { calls, state } });
  const FAKED = new Set(['accounts.list', 'accounts.detect', 'accounts.running', 'accounts.update']);
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!FAKED.has(method)) return post.call(this, frame, ...rest);
    port = this;
    const answer = (result) => setTimeout(() => deliver({ id: frame.id, result }), 0);
    if (method === 'accounts.list') return answer(state.accounts);
    if (method === 'accounts.running') return answer({});
    if (method === 'accounts.detect') return answer({ checkedAt: Date.now(), localServers: [], envKeys: [], found: [], clis: [] });
    calls.push({ method, params: frame.params });
    const index = state.accounts.findIndex((entry) => entry.id === frame.params?.id);
    const next = { ...state.accounts[index] };
    if (frame.params?.planVoice === true) next.planVoice = true; else if (frame.params?.planVoice === false) delete next.planVoice;
    state.accounts[index] = next;
    answer(next);
    setTimeout(() => deliver({ event: 'account.upserted', data: next }), 0); // the runtime's event, as after a real update
    return undefined;
  };
})();`;

test('Settings › Models: a Codex plan offers "Use this ChatGPT plan for calls", off by default; a tap turns it on', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-plan-voice-'));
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
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
    await page.waitForTimeout(500);
  };
  await size(1280, 900);
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-models');
  const codex = group.locator('.account-row.provider-codex').first();
  await codex.waitFor({ timeout: 15_000 });
  const toggle = page.getByRole('switch', { name: 'Use Codex for calls' });
  if (!(await toggle.isVisible().catch(() => false))) await codex.locator('.set-row-label').first().click(); // the row's details open
  await toggle.waitFor({ timeout: 10_000 });
  const shot = async (name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(350);
      await codex.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };

  assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'off until the person turns it on');
  const voice = codex.locator('.account-voice');
  assert.equal((await voice.locator('.account-share-switch > span').textContent())?.trim(), 'Use this ChatGPT plan for calls');
  assert.match((await voice.locator('.account-share-hint').textContent()) ?? '', /Unofficial – OpenAI does not offer this; it may stop working any day\./);
  const claude = group.locator('.account-row.provider-claude').first();
  assert.equal(await claude.locator('.account-voice').count(), 0, 'only a Codex plan can speak in calls');
  await shot('pc-plan-voice-off');
  await size(420, 860);
  await codex.scrollIntoViewIfNeeded();
  await shot('phone-plan-voice-off');

  await toggle.click();
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Use Codex for calls"]')?.getAttribute('aria-checked') === 'true', null, { timeout: 10_000 });
  assert.deepEqual(await page.evaluate(() => window.__wfVoice.calls), [{ method: 'accounts.update', params: { id: 'acc-codex', planVoice: true } }]);
  await shot('phone-plan-voice-on');
  await size(1280, 900);
  await codex.scrollIntoViewIfNeeded();
  await shot('pc-plan-voice-on');
  assert.deepEqual(errors, [], 'no renderer errors');
});
