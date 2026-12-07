// Electron window check of the one switch "Live voice with my ChatGPT plan" (Account.planVoice, calls rebuilt P4b; 07.12.2026
// Stanislaus: switchable at setup, and again when a plan is added later). Three places, one switch and one value:
//   * the first run's AI card: a Codex plan row shows it – visible, not hidden like the card's other switches –, off by
//     default, with its one line (voice limit, unofficial); a Claude plan row has none; a tap asks
//     accounts.update {planVoice: true} and the row shows it on;
//   * a Codex plan added later (its account event, as after "Add another account" or the Codex plan button): its row
//     comes with the switch, off;
//   * Settings › Models: the same rows show the same values (the first plan on, the new one off); a tap turns it off again.
// The demo engine has no plan accounts, so accounts.list / detect / running / update are answered from a small in-page
// state (as accounts-view-window.test.mjs does); nothing reaches a provider. Screenshots: PC and phone width, light and dark.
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

const LABEL = 'Live voice with my ChatGPT plan';
const HINT = /^Calls use your ChatGPT plan's voice limit\. Unofficial – OpenAI does not offer this; it may stop working any day\.$/;

/** Page init script: one Codex plan and one Claude plan (made-up e-mails); window.__wfVoice.calls records the updates, add() brings a new plan. */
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
  const add = () => {
    const next = plan('acc-codex-2', 'codex', 'Codex 2', 1, { email: 'cleo@example.org', limits: read(['5h', 5, 4 * H], ['weekly', 10, 6 * D]) });
    state.accounts.push(next);
    deliver({ event: 'account.upserted', data: next });
  };
  Object.defineProperty(window, '__wfVoice', { value: { calls, state, add } });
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

test('"Live voice with my ChatGPT plan": at setup, on a plan added later, and in Settings › Models – one switch, off by default', { timeout: 300_000 }, async (t) => {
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
  const shot = async (target, name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(350);
      await target.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  const switchOf = (scope, label) => scope.getByRole('switch', { name: `${LABEL}: ${label}`, exact: true });
  const waitChecked = (label, value) => page.waitForFunction(([name, on]) => [...document.querySelectorAll('[role="switch"]')]
    .some((node) => node.getAttribute('aria-label') === name && node.getAttribute('aria-checked') === on), [`${LABEL}: ${label}`, String(value)], { timeout: 10_000 });
  const calls = () => page.evaluate(() => window.__wfVoice.calls);

  // 1. The first run's AI card (a fresh profile starts on the choice card; "Set up my team" plays the video – Esc closes it).
  await page.locator('.first-run-card[data-card="first-run-choice"]').waitFor({ timeout: 20_000 });
  await page.locator('button.first-run-choice', { hasText: 'Set up my team' }).click();
  await page.locator('dialog.tour-dialog[open]').waitFor({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  const ai = page.locator('.first-run-card[data-card="first-run-ai"]');
  await ai.waitFor({ timeout: 15_000 });
  const setupCodex = ai.locator('.account-row.provider-codex').first();
  await setupCodex.waitFor({ timeout: 15_000 });
  const setupVoice = setupCodex.locator('.account-voice');
  assert.ok(await setupVoice.isVisible(), 'the switch shows at setup');
  assert.equal(await setupCodex.locator('.account-share').isVisible(), false, 'the "all PCs" switch stays out of the first run');
  assert.equal((await setupVoice.locator('.account-share-switch > span').textContent())?.trim(), LABEL);
  assert.match((await setupVoice.locator('.account-share-hint').textContent())?.trim() ?? '', HINT);
  assert.equal(await switchOf(ai, 'Codex').getAttribute('aria-checked'), 'false', 'off until the person turns it on');
  assert.equal(await ai.locator('.account-row.provider-claude .account-voice').count(), 0, 'only a Codex plan can speak in calls');
  await shot(ai, 'setup-pc-voice-off');
  await switchOf(ai, 'Codex').click();
  await waitChecked('Codex', true);
  assert.deepEqual(await calls(), [{ method: 'accounts.update', params: { id: 'acc-codex', planVoice: true } }]);
  await shot(ai, 'setup-pc-voice-on');
  await size(420, 860);
  await setupCodex.scrollIntoViewIfNeeded();
  await shot(setupCodex, 'setup-phone-voice-on');
  await size(1280, 900);

  // 2. A Codex plan added later: its row comes with the switch, off.
  await page.evaluate(() => window.__wfVoice.add());
  await switchOf(ai, 'Codex 2').waitFor({ timeout: 10_000 });
  assert.equal(await switchOf(ai, 'Codex 2').getAttribute('aria-checked'), 'false', 'a new plan starts off');
  assert.equal(await switchOf(ai, 'Codex').getAttribute('aria-checked'), 'true', 'the first keeps its choice');
  await shot(ai.locator('.account-row.provider-codex').nth(1), 'added-pc-voice-off');

  // 3. Settings › Models: the same rows, the same values; a tap turns it off again.
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-models');
  const codex = group.locator('.account-row.provider-codex').first();
  await codex.waitFor({ timeout: 15_000 });
  const toggle = switchOf(group, 'Codex');
  if (!(await toggle.isVisible().catch(() => false))) await codex.locator('.set-row-label').first().click(); // the row's details open
  await toggle.waitFor({ timeout: 10_000 });
  assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'Settings shows what setup chose');
  assert.equal(await switchOf(group, 'Codex 2').getAttribute('aria-checked'), 'false');
  assert.equal(await group.locator('.account-row.provider-claude .account-voice').count(), 0);
  await shot(codex, 'settings-pc-voice-on');
  await toggle.click();
  await waitChecked('Codex', false);
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.update', params: { id: 'acc-codex', planVoice: false } });
  await size(420, 860);
  await codex.scrollIntoViewIfNeeded();
  await shot(codex, 'settings-phone-voice-off');
  t.diagnostic(`screenshots: ${shots}`);
  assert.deepEqual(errors, [], 'no renderer errors');
});
