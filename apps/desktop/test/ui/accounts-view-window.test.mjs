// Electron window check of Settings › Models' account order (owner 06.12.2026: "I see one plan on top, then hello –
// that makes no sense. You should see much better who is running now. A plan that expires in 7 hours is at the very bottom."):
// each provider's rows stand in the router's order (shared/model/account-order.ts) – the Claude plan whose week resets in 7 hours
// first although its priority is 4, a used-up one after the usable ones –, the account that carries turns says "Running now ·
// 2 turns" (accounts.running), and a switched-off plan with quota left says "Switched off" with only its Off switch (never a
// quota). A plan with a share kept in reserve says so and when agents may use it again, and its Details hold the field
// (29.12.2026, shared/model/plan-reserve.ts). The demo engine has no plan accounts, so the page's answers for accounts.list / detect / running are replaced from a
// small in-page state (as accounts-consent-window.test.mjs does); nothing is switched on, signed in or changed.
// Screenshots first (so the same file shows the old order on an older build), then the assertions.
// Run: npm run build && node --test test/ui/accounts-view-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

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

/** Page init script: the owner's accounts of 06.12.2026 (labels and limits as he saw them, made-up e-mails); window.__wfView.calls records faked calls. */
const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const now = Date.now(), H = 3600000, D = 24 * H;
  const calls = [];
  const plan = (id, provider, label, priority, extra) => ({ id, provider, label, auth: 'cli', state: 'ok', plan: provider === 'claude' ? 'max' : 'pro', priority, enabled: true, detected: false, createdAt: priority + 1, ...extra });
  const read = (...windows) => ({ readAt: now, windows: windows.map(([name, usedPercent, inMs]) => ({ name, windowMinutes: name === '5h' ? 300 : 10080, usedPercent, resetsAt: now + inMs })) });
  const state = {
    accounts: [
      plan('acc-team', 'claude', 'Team plan', 0, { email: 'team@example.org', limits: read(['5h', 12, 3 * H], ['weekly', 40, 4 * D]) }),
      plan('acc-hello', 'claude', 'hello', 1, { email: 'hello@example.org', limits: read(['5h', 0, 5 * H], ['weekly', 55, 3 * D]) }),
      plan('acc-cc2', 'claude', 'Claude Code 2', 2, { email: 'two@example.org', limits: read(['5h', 30, 2 * H], ['weekly', 100, 21 * H]) }),
      plan('acc-cc5', 'claude', 'Claude Code 5', 4, { email: 'five@example.org', limits: read(['5h', 8, 4 * H], ['weekly', 81, 7 * H]) }),
      plan('acc-codex', 'codex', 'Codex', 0, { reservePercent: 31, limits: read(['5h', 20, 2 * H], ['weekly', 62, 5 * D]) }),
      plan('acc-codex2', 'codex', 'Codex 2', 1, { enabled: false, state: 'disabled', limits: read(['5h', 0, 5 * H], ['weekly', 10, 6 * D]) }),
    ],
    running: { 'acc-cc5': 2 },
  };
  let port = null;
  const deliver = (data) => dispatch.call(port, new MessageEvent('message', { data }));
  Object.defineProperty(window, '__wfView', { value: { calls, state } });
  const FAKED = new Set(['accounts.list', 'accounts.detect', 'accounts.running', 'accounts.update']);
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!FAKED.has(method)) return post.call(this, frame, ...rest);
    port = this;
    const answer = (result) => setTimeout(() => deliver({ id: frame.id, result }), 0);
    if (method === 'accounts.list') return answer(state.accounts);
    if (method === 'accounts.running') return answer(state.running);
    if (method === 'accounts.detect') {
      return answer({ checkedAt: Date.now(), localServers: [], envKeys: [], found: [],
        clis: [{ provider: 'codex', path: 'codex.cmd', loggedIn: true, method: 'ChatGPT' }, { provider: 'claude', path: 'claude.exe', loggedIn: true, method: 'claude.ai' }] });
    }
    calls.push({ method, params: frame.params }); // accounts.update: recorded, never applied
    return answer(state.accounts.find((entry) => entry.id === frame.params?.id));
  };
})();`;

test('Settings › Models: rows in the router\'s order, "Running now · 2 turns" on the busy plan, a switched-off plan says so', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-accounts-view-'));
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
  const group = page.locator('#settings-models');
  await group.locator('.account-row.provider-claude').nth(3).waitFor({ timeout: 15_000 });
  const chip = group.locator('.account-row.provider-claude').first().locator('.state-chip.running');
  await chip.waitFor({ timeout: 15_000 }); // accounts.running answers after the rows
  // the whole group in one picture: a window as tall as the screen allows (the group scrolls inside the page)
  const shot = async (name) => { await page.waitForTimeout(400); await group.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await size(1280, 4000);
  const kept = group.locator('.account-row.provider-codex').first();
  await kept.locator('.account-details summary').click();
  await shot('accounts-1280-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('accounts-1280-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(390, 4000);
  if (!(await kept.locator('.account-reserve').isVisible())) await kept.locator('.account-details summary').click(); // the resize may remount the view
  await shot('accounts-390-light');
  await size(1280, 1000);
  // a resize remounts the view: the marker must stay (the last answer), not fall back to the state chip until a fresh one
  assert.equal(await chip.count(), 1, 'the marker survives a remount');

  const labels = async (provider) => (await group.locator(`.account-row.provider-${provider} .set-row-label > :is(.engine-logo, .icon) + span`).allTextContents()).map((text) => text.trim());
  assert.deepEqual(await labels('claude'), ['Claude Code 5', 'hello', 'Team plan', 'Claude Code 2'], 'the week that resets first on top, the used-up plan after the usable ones');
  assert.deepEqual(await labels('codex'), ['Codex', 'Codex 2'], 'the switched-off plan last');
  const busy = group.locator('.account-row.provider-claude').first();
  assert.equal((await busy.locator('.state-chip').textContent())?.trim(), 'Running now · 2 turns');
  assert.match((await busy.locator('.account-limit[data-window="weekly"]').textContent()) ?? '', /19% left/);
  assert.equal(await group.locator('.state-chip.running').count(), 1, 'only the account that carries turns says so');
  const off = group.locator('.account-row.provider-codex').nth(1);
  assert.equal((await off.locator('.state-chip').textContent())?.trim(), 'Switched off');
  // 3.1.234 (Sara): one control per thing – the On/Off switch brings it back, no "Switch on" button beside it
  assert.equal(await off.locator('.account-slot button').count(), 0, 'no second control in the action slot');
  assert.equal(await off.locator('.account-power [role="switch"]').getAttribute('aria-checked'), 'false', 'the one switch');
  assert.match((await group.locator('.account-row.provider-claude').nth(3).locator('.state-chip').textContent()) ?? '', /^Used up until /);
  assert.deepEqual(await page.evaluate(() => window.__wfView.calls), [], 'looking changes nothing');
  // the reserve: 38% left is under the 41% where agents stop, over the 31% where calls do
  assert.match((await kept.locator('.state-chip').textContent()) ?? '', /^At its reserve until /);
  assert.equal((await kept.locator('.account-paid').textContent())?.trim(), '31% kept in reserve');
  if (!(await kept.locator('.account-reserve').isVisible())) await kept.locator('.account-details summary').click();
  const field = kept.locator('.account-reserve');
  assert.equal(await field.locator('input').inputValue(), '31');
  assert.equal((await field.locator('.account-reserve-hint').textContent())?.trim(), 'Agents stop at 41% of the week left, calls at 31%. Dictation goes on.');
  await field.locator('input').fill('33');
  await field.locator('input').press('Enter');
  await page.waitForFunction(() => window.__wfView.calls.length > 0, undefined, { timeout: 10_000 });
  assert.deepEqual(await page.evaluate(() => window.__wfView.calls), [{ method: 'accounts.update', params: { id: 'acc-codex', reservePercent: 33 } }], 'a typed number is saved');
  assert.deepEqual(errors, [], 'no renderer errors');
});
