// Electron window check of one colour per provider: every plan's usage stands in its provider's colour – the badge in the rail,
// its details card and the bars in Settings › Models show the same one, and several plans of one provider share it; their names
// tell them apart, with a number where a badge would cut two names to the same. With 1, 3 and 6 plans, light and dark, wide and
// phone width. The demo engine has no plan logins, so the
// page's answers for usage.list / accounts.list / detect / running come from a small in-page state (as in
// accounts-view-window.test.mjs); nothing is signed in, read or changed.
// Run: npm run build && node --test test/ui/login-colours-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.
// Owns: that look. Never: which names are numbered (unit/ui/quota-rail.test.ts), distances (unit/styles/login-colours.test.ts).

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
const executablePath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** Page init script: made-up logins; window.__wfLogins(n) shows the first n of them. */
const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const now = Date.now(), H = 3600000, D = 24 * H;
  const all = [
    ['acc-1', 'claude', 'studio', 38, 24], ['acc-2', 'claude', 'atelier', 12, 41], ['acc-3', 'claude', 'werkstatt', 55, 63],
    ['acc-4', 'codex', 'labor', 20, 35], ['acc-5', 'codex', 'archiv', 71, 52], ['acc-6', 'antigravity', 'skizze', 5, 18],
    ['acc-7', 'copilot', 'entwurf', null, 44], ['acc-8', 'kimi-cli', 'leise', null, null],
  ];
  // Copilot counts by the month alone and names no reset; the last one's CLI has said nothing
  const limits = (five, week) => week === null ? undefined : ({ readAt: now, stale: false, windows: five === null ? [{ name: 'monthly', windowMinutes: 43200, usedPercent: week }] : [
    { name: '5h', windowMinutes: 300, usedPercent: five, resetsAt: now + 2 * H }, { name: 'weekly', windowMinutes: 10080, usedPercent: week, resetsAt: now + 3 * D } ] });
  let count = Number(sessionStorage.getItem('logins') ?? 1);
  const account = ([id, provider, label, five, week], at) => ({ id, provider, label, auth: 'cli', state: 'ok', priority: at, enabled: true, detected: false, createdAt: at + 1,
    email: label + '@example.org', limits: limits(five, week) });
  const usage = ([id, provider, label, five, week], at) => ({ accountId: id, provider, label, name: label, active: at === 0, ...(week === null ? {} : { weeklyRemainingPercent: 100 - week }),
    ...(five === null ? {} : { weeklyResetsAt: now + 3 * D }), limits: limits(five, week) });
  // two names that a badge cuts to the same as the third Claude plan's
  const ALIKE = { 'acc-1': 'werkstatt-nord', 'acc-2': 'werkstatt-sued' };
  let alike = false;
  const shown = () => all.slice(0, count).map(([id, provider, label, ...rest]) => [id, provider, (alike && ALIKE[id]) || label, ...rest]);
  let port = null;
  const deliver = (data) => dispatch.call(port, new MessageEvent('message', { data }));
  window.__wfLogins = (n) => { count = n; sessionStorage.setItem('logins', String(n)); deliver({ event: 'usage.updated', data: shown().map(usage) }); };
  window.__wfAlike = (on) => { alike = on; deliver({ event: 'usage.updated', data: shown().map(usage) }); };
  window.__wfAsked = () => port !== null;
  const FAKED = { 'usage.list': () => shown().map(usage), 'accounts.list': () => shown().map(account), 'accounts.running': () => ({}),
    'accounts.detect': () => ({ checkedAt: Date.now(), localServers: [], envKeys: [], found: [], clis: [] }) };
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const answer = frame && typeof frame === 'object' ? FAKED[frame.method] : undefined;
    if (!answer) return post.call(this, frame, ...rest);
    port = this;
    setTimeout(() => deliver({ id: frame.id, result: answer() }), 0);
  };
})();`;

/** The element's colour. A new window size builds the page anew: one taken off it meanwhile has no style at all, so its successor is read. */
const colour = async (locator) => {
  for (let tries = 0; ; tries++) {
    const now = await locator.evaluate((element) => element.isConnected && (getComputedStyle(element).getPropertyValue('--plan').trim() || getComputedStyle(element).color));
    if (now || tries === 50) return now;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
};

test('every provider has one colour, the same for all its plans, in the rail, the card and Settings', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-login-colours-'));
  const shots = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({ executablePath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  t.after(async () => {
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 300); win.setSize(w, h); }, [width, height]);
  const shot = async (name, target = page) => { await page.waitForTimeout(350); await target.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await size(1280, 900);
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await showCompany(page, profile);
  await page.waitForFunction(() => window.__wfAsked(), undefined, { timeout: 60_000 });

  const PROVIDERS = { studio: 'claude', atelier: 'claude', werkstatt: 'claude', labor: 'codex', archiv: 'codex', skizze: 'antigravity', entwurf: 'copilot' };
  /** Plans of one provider share a colour, plans of different providers never do. */
  const oneEach = (colours, note) => {
    const pairs = new Set(Object.entries(colours).map(([name, ink]) => `${PROVIDERS[name]} ${ink}`));
    const providers = new Set(Object.keys(colours).map((name) => PROVIDERS[name]));
    assert.equal(pairs.size, providers.size, `${note}: one colour per provider ${JSON.stringify(colours)}`);
    assert.equal(new Set(Object.values(colours)).size, providers.size, `${note}: no two providers alike ${JSON.stringify(colours)}`);
  };
  /** Name → colour of every badge on the rail now. */
  const badges = async (n) => {
    await page.waitForFunction((want) => [...document.querySelectorAll('.usage-badge')].filter((badge) => badge.offsetParent).length === want, n);
    const list = page.locator('.usage-badge:visible');
    const out = {};
    for (let at = 0; at < n; at++) out[(await list.nth(at).locator('.usage-name').textContent()).trim()] = await colour(list.nth(at));
    return out;
  };
  const seen = {};
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const n of [1, 3, 6]) {
      await page.evaluate((count) => window.__wfLogins(count), n);
      const now = await badges(n);
      oneEach(now, `${scheme}, ${n}`);
      seen[scheme] ??= now;
      assert.equal(now.studio, seen[scheme].studio, 'a plan keeps its colour when others come');
      await shot(`rail-${n}-${scheme}`);
      if (n === 6) seen[scheme] = now;
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('.usage-badge:visible').nth(1).click();
  const card = page.locator('.usage-card').first();
  const named = (await card.locator('h4').textContent()).trim();
  assert.equal(await colour(card), seen.light[named], 'the card has its badge\'s colour');
  await shot('card-light');
  await page.keyboard.press('Escape');

  // names that would read the same in a badge carry a number there and in their card
  await page.evaluate(() => window.__wfAlike(true));
  await page.locator('.usage-name.numbered').first().waitFor();
  const numbered = await badges(6);
  assert.deepEqual(Object.keys(numbered).sort(), ['archiv', 'labor', 'skizze', 'werkstatt-nord1', 'werkstatt-sued2', 'werkstatt3']);
  assert.equal(new Set([numbered['werkstatt-nord1'], numbered['werkstatt-sued2'], numbered.werkstatt3]).size, 1);
  await shot('rail-alike-light');
  await page.locator('.usage-badge:visible').filter({ hasText: 'werkstatt-sued' }).click();
  assert.equal((await card.locator('h4').textContent()).trim(), 'werkstatt-sued 2');
  await shot('card-alike-light');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__wfAlike(false));
  await page.waitForFunction(() => !document.querySelector('.usage-name.numbered'));

  await page.evaluate(() => window.__wfLogins(7));
  await badges(7);
  const monthly = page.locator('.usage-badge:visible').filter({ hasText: 'entwurf' });
  assert.match(await monthly.getAttribute('aria-label'), /entwurf: 56% monthly left/);
  await monthly.click();
  assert.match(await card.textContent(), /Monthly/);
  assert.doesNotMatch(await card.textContent(), /Weekly|5-hour|–/);
  await shot('card-monthly-light');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__wfLogins(6));
  await badges(6);

  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-models');
  await group.locator('.account-row .account-limits').nth(5).waitFor({ timeout: 20_000 });
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await size(1280, 1600);
    const rows = group.locator('.account-row');
    for (let at = 0; at < 6; at++) {
      const login = (await rows.nth(at).locator('.account-login').textContent()).split('@')[0];
      assert.equal(await colour(rows.nth(at).locator('.account-limits')), seen[scheme][login], `${scheme}: ${login} has one colour in both places`);
    }
    await shot(`settings-1280-${scheme}`, group);
    await size(390, 844);
    await shot(`settings-390-${scheme}`, group);
    // the plans themselves: the group is taller than a phone's window
    await rows.first().evaluate((row) => row.scrollIntoView({ block: 'start' }));
    await shot(`settings-390-plans-${scheme}`);
  }
  await page.evaluate(() => window.__wfLogins(8));
  await page.reload();
  const quiet = page.locator('#settings-models .account-row').filter({ hasText: 'leise' });
  await quiet.waitFor({ timeout: 60_000 });
  assert.equal(await quiet.locator('.account-limits').count(), 0, 'no line that waits for a reading its CLI never gives');
  await page.evaluate(() => window.__wfLogins(6));
  // the phone's width: the plans stand in the bubble the icon in the top row widens into (shell/PlanRings.tsx)
  // no desktop window is under 400 px (main/window-state.ts MIN_WIDTH): this width is a phone's
  await page.evaluate(() => { document.documentElement.dataset.platform = 'pwa'; location.hash = '#/'; });
  const rows = page.locator('.plan-list .plan-row');
  /** Name → colour of every row of the list now. */
  const listed = async (n) => {
    await page.waitForFunction((want) => document.querySelectorAll('.plan-list .plan-row').length === want, n);
    const out = {};
    for (let at = 0; at < n; at++) out[(await rows.nth(at).locator('.plan-row-name').textContent()).trim()] = await colour(rows.nth(at));
    return out;
  };
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.getByRole('button', { name: /^Plans:/ }).click();
    assert.deepEqual(await listed(6), seen[scheme], `${scheme}: the same on a phone's width`);
    await shot(`plans-390-${scheme}`);
    if (scheme === 'light') {
      // alike names carry their number in the list too
      await page.evaluate(() => window.__wfAlike(true));
      await rows.filter({ hasText: 'werkstatt-sued 2' }).waitFor();
      await shot('plans-390-alike-light');
      await page.evaluate(() => window.__wfAlike(false));
      await rows.filter({ hasText: 'werkstatt-sued 2' }).waitFor({ state: 'detached' });
    }
    await page.keyboard.press('Escape');
    await rows.first().waitFor({ state: 'detached' });
  }
  assert.deepEqual(errors, []);
  t.diagnostic(`screenshots: ${shots}`);
});
