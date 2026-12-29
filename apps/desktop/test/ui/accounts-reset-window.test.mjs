// Electron window check of the limit resets in Settings › Models and on the usage card (lib/limits.ts planReset): every plan
// shows its banked reset button, a link to where its provider offers a reset, or "No reset available"; an API key shows
// nothing. The demo engine has no plan accounts, so the page's answers for accounts.* and usage.list come from a small
// in-page state of made-up accounts (as accounts-view-window.test.mjs does); no reset is used and nothing is signed in.
// Screenshots first (so the same file shows the old state on an older build), then the assertions.
// Run: npm run build && node --test test/ui/accounts-reset-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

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

/** Page init script: one plan of every provider with made-up readings, and one API key. */
const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const now = Date.now(), H = 3600000, D = 24 * H;
  const calls = [];
  const read = (resets) => ({ readAt: now, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 64, resetsAt: now + 2 * H }, { name: 'weekly', windowMinutes: 10080, usedPercent: 85, resetsAt: now + 3 * D }], ...(resets ? { resets } : {}) });
  const plan = (id, provider, label, extra) => ({ id, provider, label, auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1, limits: read(), ...extra });
  const accounts = [
    plan('acc-claude', 'claude', 'Claude plan', { plan: 'max' }),
    plan('acc-codex', 'codex', 'Codex', { plan: 'plus', limits: read({ available: 2, credits: [{ id: 'made-up', expiresAt: now + 9 * D }] }) }),
    plan('acc-codex2', 'codex', 'Codex 2', { plan: 'plus', priority: 1, limits: read({ available: 0 }) }),
    plan('acc-codex3', 'codex', 'Codex 3', { plan: 'plus', priority: 2, enabled: false, state: 'disabled', limits: read({ available: 1 }) }),
    plan('acc-anti', 'antigravity', 'Antigravity'),
    plan('acc-grok', 'grok-cli', 'Grok'),
    plan('acc-kimi', 'kimi-cli', 'Kimi'),
    plan('acc-copilot', 'copilot', 'Copilot'),
    plan('acc-gemini', 'gemini-cli', 'Gemini', { limits: undefined }),
    { id: 'acc-key', provider: 'openai', label: 'OpenAI key', auth: 'api_key', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 2 },
  ];
  const usage = accounts.filter((a) => ['acc-claude', 'acc-codex', 'acc-anti'].includes(a.id))
    .map((a) => ({ accountId: a.id, provider: a.provider, label: a.label, name: a.label, active: false, weeklyRemainingPercent: 15, weeklyResetsAt: now + 3 * D, limits: a.limits }));
  let port = null;
  const deliver = (data) => dispatch.call(port, new MessageEvent('message', { data }));
  Object.defineProperty(window, '__wfReset', { value: { calls } });
  const FAKED = new Set(['accounts.list', 'accounts.detect', 'accounts.running', 'accounts.update', 'accounts.useReset', 'usage.list']);
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!FAKED.has(method)) return post.call(this, frame, ...rest);
    port = this;
    const answer = (result) => setTimeout(() => deliver({ id: frame.id, result }), 0);
    if (method === 'accounts.list') return answer(accounts);
    if (method === 'usage.list') return answer(usage);
    if (method === 'accounts.running') return answer({});
    if (method === 'accounts.detect') return answer({ checkedAt: now, localServers: [], envKeys: [], found: [], clis: [] });
    calls.push({ method, params: frame.params }); // recorded, never applied
    return answer(accounts.find((entry) => entry.id === frame.params?.id));
  };
})();`;

const CLAUDE_LINE = 'Reset on claude.ai · If Claude gave your plan a reset, use it there.';
/** label -> [the reset line, the button in the action slot] */
const EXPECTED = {
  'Claude plan': [CLAUDE_LINE, null],
  Codex: [null, 'Use reset (2)'],
  'Codex 2': ['No reset available', null],
  'Codex 3': [null, 'Use reset (1)'],
  Antigravity: ['No reset available', null],
  Grok: ['No reset available', null],
  Kimi: ['No reset available', null],
  Copilot: ['No reset available', null],
  Gemini: ['No reset available', null],
};

test('Settings › Models and the usage card: a reset button, a link or "No reset available" for every plan', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-accounts-reset-'));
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
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 1000);
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await showCompany(page, profile);
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-models');
  await group.locator('.account-row.provider-gemini-cli').waitFor({ timeout: 15_000 });
  const shot = async (name) => { await page.waitForTimeout(400); await group.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await size(1280, 4000);
  await shot('reset-settings-pc');
  await size(390, 4000);
  await shot('reset-settings-phone');
  await size(1280, 1000);
  const card = page.locator('.usage-card');
  const cards = {};
  for (const name of ['Claude plan', 'Codex', 'Antigravity']) {
    await page.locator(`.usage-badge[aria-label^="${name}:"]`).click();
    await card.waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await card.screenshot({ path: path.join(shots, `reset-card-${name.split(' ')[0].toLowerCase()}.png`) });
    cards[name] = (await card.textContent()) ?? '';
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached', timeout: 10_000 });
  }

  for (const [label, [line, button]] of Object.entries(EXPECTED)) {
    const row = group.locator('.account-row').filter({ has: page.locator('.set-row-label span', { hasText: new RegExp(`^${label}$`) }) });
    assert.equal(await row.count(), 1, `one row "${label}"`);
    assert.deepEqual((await row.locator('.account-reset-line').allTextContents()).map((text) => text.trim()), line ? [line] : [], label);
    assert.deepEqual((await row.locator('.account-slot button').allTextContents()).map((text) => text.trim()), button ? [button] : [], label);
  }
  const link = group.locator('.account-reset-line a');
  assert.deepEqual([await link.count(), await link.getAttribute('href'), await link.getAttribute('target')], [1, 'https://claude.ai/settings/usage', '_blank']);
  const button = (label) => group.getByRole('button', { name: label });
  assert.equal(await button('Use reset (2)').isEnabled(), true);
  assert.equal(await button('Use reset (1)').isEnabled(), false, 'a switched-off plan keeps its reset in sight, not usable');
  assert.equal(await group.locator('.account-row.provider-openai .account-reset-line').count(), 0, 'a key is no plan');
  assert.match(cards['Claude plan'], /Reset on claude\.ai · If Claude gave your plan a reset/);
  assert.match(cards.Codex, /2 resets available/);
  assert.match(cards.Antigravity, /No reset available/);
  assert.deepEqual(await page.evaluate(() => window.__wfReset.calls), [], 'no reset used');
  assert.deepEqual(errors, [], 'no renderer errors');
});
