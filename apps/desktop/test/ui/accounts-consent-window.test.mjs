// Electron window check of the account rows in Settings › Models (settings/ModelSetup.tsx, AccountRow.tsx, extra-usage.ts):
// (1) a plan login this PC found – or another company on it made – is a compact row with provider, account, source,
// Use / Not here, no account until Use; Use is one click; (2) every account row carries its On/Off switch and a visible "…"
// button whose menu holds Sign in / Sign out and Remove (one confirm); (3) a plan login has the switch for the provider's
// paid extra usage – off by default, its cost line shows once on; (4) with other people in the company it says who
// uses it (Only me = all of the person's own devices, or Everyone), and Use asks the same; (5) a login on another PC of the person
// is offered with that PC's name, without Use while it is off, and no PC is asked about (2.1.164, CEO 23.12.2026).
// The demo engine never scans this PC and has no plan accounts, so the page's answers are replaced (as accounts-detect-window.test.mjs
// and away-sign-in-window.test.mjs do): an init script answers accounts.list / detect / update / useFound / declineFound / planPc / remove
// from a small in-page state and pushes the runtime events (account.upserted / account.removed / person.upserted); every other
// call reaches the runtime. The runtime rules themselves are unit-tested (test/unit/accounts/consent.test.ts). Nothing is
// signed in or removed.
// Screenshots at 1280 and 390 px (light, dark); no horizontal scroll; every control inside the window; no renderer errors.
// Run: npm run build && node --test test/ui/accounts-consent-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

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

/** Page init script: the fake accounts, offers and people, answered and changed in the page; window.__wfConsent.calls records every faked write. */
const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const now = Date.now();
  const calls = [];
  const state = {
    accounts: [
      { id: 'acc-claude', provider: 'claude', label: 'Claude Code', auth: 'cli', state: 'ok', plan: 'max', priority: 0, enabled: true, detected: false, createdAt: 1,
        limits: { readAt: now, windows: [
          { name: '5h', windowMinutes: 300, usedPercent: 100, resetsAt: now + 2 * 3600000 },
          { name: 'weekly', windowMinutes: 10080, usedPercent: 62, resetsAt: now + 3 * 86400000 } ] } },
      { id: 'acc-gemini', provider: 'gemini-cli', label: 'Gemini CLI', auth: 'cli', state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 2 },
    ],
    found: [
      { key: 'codex:default', provider: 'codex', where: 'this-pc' },
      { key: 'claude:acc_lena', provider: 'claude', where: 'other-company', company: 'Studio', email: 'lena@example.com' },
    ],
    notMine: undefined,
  };
  let port = null;
  const deliver = (data) => dispatch.call(port, new MessageEvent('message', { data }));
  const upsert = (account) => {
    const at = state.accounts.findIndex((entry) => entry.id === account.id);
    if (at >= 0) state.accounts[at] = account; else state.accounts.push(account);
    deliver({ event: 'account.upserted', data: account });
  };
  const addColleague = () => deliver({ event: 'person.upserted', data: { id: 'per_lena', name: 'Lena', role: 'member', status: 'active', createdAt: 1 } });
  /** The person's other PCs come up: one login on a PC that is on, one on a PC that is off, and a PC they once refused. */
  const addPcs = () => {
    state.found = [
      { key: 'device:laptop:claude:acc_studio', provider: 'claude', where: 'other-device', device: 'Laptop', company: 'Studio', email: 'studio@example.com' },
      { key: 'device:desk:codex:default', provider: 'codex', where: 'other-device', device: 'Desk', cli: true, email: 'desk@example.com', off: true },
    ];
    state.notMine = [{ device: 'mini', name: 'Mini' }];
    upsert({ id: 'acc-key', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 9, enabled: true, detected: false, createdAt: now });
  };
  Object.defineProperty(window, '__wfConsent', { value: { calls, state, upsert, addColleague, addPcs } });
  const FAKED = new Set(['accounts.list', 'accounts.detect', 'accounts.update', 'accounts.useFound', 'accounts.declineFound', 'accounts.planPc', 'accounts.remove']);
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!FAKED.has(method)) return post.call(this, frame, ...rest);
    port = this;
    const params = frame.params ?? {};
    const answer = (result) => setTimeout(() => deliver({ id: frame.id, result }), 0);
    if (method !== 'accounts.list' && method !== 'accounts.detect') calls.push({ method, params });
    if (method === 'accounts.list') return answer(state.accounts);
    if (method === 'accounts.detect') {
      return answer({ checkedAt: Date.now(), localServers: [], envKeys: [], found: state.found, ...(state.notMine ? { notMine: state.notMine } : {}),
        clis: [{ provider: 'codex', path: 'codex.cmd', loggedIn: true, method: 'ChatGPT' }, { provider: 'claude', path: 'claude.exe', loggedIn: true, method: 'claude.ai' }, { provider: 'gemini-cli', path: 'gemini.cmd' }] });
    }
    if (method === 'accounts.update') {
      const account = { ...state.accounts.find((entry) => entry.id === params.id) };
      const { id, ...patch } = params;
      Object.assign(account, patch);
      if (patch.extraUsage === false) delete account.extraUsage;
      if (patch.thisPcOnly === false) delete account.thisPcOnly;
      if (patch.enabled !== undefined) account.state = patch.enabled ? 'ok' : 'disabled';
      upsert(account);
      return answer(account);
    }
    if (method === 'accounts.useFound') {
      const offer = state.found.find((entry) => entry.key === params.key);
      state.found = state.found.filter((entry) => entry !== offer);
      const account = { id: 'acc-new-' + offer.provider, provider: offer.provider, label: offer.provider === 'codex' ? 'Codex' : 'Claude Code 2', auth: 'cli', state: 'ok', plan: offer.provider === 'codex' ? 'pro' : 'max',
        priority: 5, enabled: true, ...(params.everyone ? {} : { thisPcOnly: true }), detected: offer.where === 'this-pc', createdAt: Date.now(), ...(offer.email ? { email: offer.email } : {}) };
      upsert(account);
      return answer(account);
    }
    if (method === 'accounts.declineFound') {
      state.found = state.found.map((entry) => entry.key !== params.key ? entry : { ...entry, declined: true });
      return answer({ ok: true });
    }
    if (method === 'accounts.planPc') {
      state.notMine = params.mine ? undefined : [{ device: params.device, name: 'Mini' }];
      return answer({ ok: true });
    }
    state.accounts = state.accounts.filter((entry) => entry.id !== params.id); // accounts.remove
    deliver({ event: 'account.removed', data: { id: params.id } });
    return answer({ ok: true });
  };
})();`;

/** Playwright's own scroll waits for the row to stand still and fails when the list draws it anew meanwhile. */
const intoView = (row) => row.scrollIntoView({ block: 'nearest' });

test('Settings › Models: a found plan login is offered (Use / Not here); On/Off and the "…" menu are in the row; the extra-usage and share switches', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-consent-'));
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
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const calls = () => page.evaluate(() => window.__wfConsent.calls);
  /** The controls of the models page lie inside the window and the page does not scroll sideways. */
  const probe = () => {
    const outside = [...document.querySelectorAll('#settings-models .found-row .button, #settings-models .account-power, #settings-models .account-more, #settings-models .account-switch')]
      .filter((el) => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.left < -1 || box.right > window.innerWidth + 1); })
      .map((el) => el.className);
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, outside };
  };
  const fits = async (label) => {
    // A window resize lands over a few frames (the OS size, then the shell's own narrow layout); measure once it has settled,
    // not mid-resize – a real overflow still fails below.
    for (const end = Date.now() + 5_000; Date.now() < end; await page.waitForTimeout(100)) { const now = await page.evaluate(probe); if (now.page <= 1 && !now.outside.length) break; } // no string predicate: the CSP forbids eval
    const fit = await page.evaluate(probe);
    assert.ok(fit.page <= 1, `no horizontal page scroll at ${label}: ${JSON.stringify(fit)}`);
    assert.deepEqual(fit.outside, [], `every control lies inside the window at ${label}`);
  };
  await size(1280, 820);

  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await showCompany(page, profile);
  await page.evaluate(() => { location.hash = '#/settings/models'; });
  const group = page.locator('#settings-models');
  await group.waitFor({ timeout: 15_000 });
  const found = group.locator('.found-row');
  await found.first().waitFor({ timeout: 15_000 });

  // ---- (1) the offers: no account behind them
  assert.equal(await found.count(), 2);
  const codexOffer = found.filter({ hasText: 'Codex' });
  // #232 (07.12.2026): a plan login's address shows whole – with two plans of a provider a mask did not say which login it is
  const lenaOffer = found.filter({ hasText: 'lena@example.com' });
  assert.equal((await codexOffer.locator('.set-row-label').textContent())?.trim(), 'Codex · ChatGPT');
  assert.equal((await lenaOffer.locator('.set-row-label').textContent())?.trim(), 'Claude Code · lena@example.com');
  assert.deepEqual(await codexOffer.locator('.button').allTextContents(), ['Use', 'Not here']);
  assert.deepEqual(await found.locator('.set-row-hint').allTextContents(), ['CLI on this PC', 'Studio']);
  assert.equal(await found.locator('.found-mark').count(), 2);
  assert.ok(await lenaOffer.evaluate((row) => row.getBoundingClientRect().height <= 58), 'one compact line on desktop');
  assert.equal(await group.locator('.account-row.provider-codex').count(), 0, 'no Codex account: it is only offered');
  assert.deepEqual(await calls(), [], 'nothing was used, declined or changed by looking');
  await fits('1280');
  await shot('01-found-1280-light');
  await size(390, 844);
  await fits('390');
  await shot('02-found-390-light');
  await size(1280, 820);

  // ---- (2) On/Off in the row; Sign out and Remove in the "…" menu
  // the rows stand in the router's order, so each is found by its name, not its place
  const claude = group.locator('.account-row.provider-claude').filter({ hasNotText: 'Claude Code 2' });
  const gemini = group.locator('.account-row.provider-gemini-cli');
  const power = (row) => row.locator('.account-power [role="switch"]');
  for (const row of [claude, gemini]) {
    assert.equal(await power(row).getAttribute('aria-checked'), 'true');
    assert.ok(await row.locator('.account-more').isVisible(), 'visible without a right-click');
  }
  await power(claude).click();
  await page.waitForFunction(() => document.querySelector('#settings-models .account-row.provider-claude .account-power [role="switch"]')?.getAttribute('aria-checked') === 'false');
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.update', params: { id: 'acc-claude', enabled: false } });
  await power(claude).click();
  await page.waitForFunction(() => document.querySelector('#settings-models .account-row.provider-claude .account-power [role="switch"]')?.getAttribute('aria-checked') === 'true');
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.update', params: { id: 'acc-claude', enabled: true } });
  const menu = page.locator('.menu[aria-label="Context menu"]');
  const items = async (row) => {
    await row.locator('.account-more').click();
    await menu.waitFor({ timeout: 5_000 });
    const labels = (await menu.getByRole('menuitem').allTextContents()).map((text) => text.trim());
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached', timeout: 5_000 });
    return labels;
  };
  const claudeItems = await items(claude);
  assert.ok(claudeItems.includes('Sign out') && claudeItems.includes('Remove'), claudeItems.join(' | '));
  assert.ok(!(await items(gemini)).includes('Sign out'), 'no Sign out where Autark cannot sign the login out');

  // ---- (3) the extra-usage switch: off without a line; its cost once on; none where the provider has none
  // (15.12.2026: it sits in the row's closed Details)
  await claude.locator('.account-details > summary').click();
  const extra = claude.locator('.account-extra');
  assert.equal((await extra.locator('.account-switch').textContent())?.trim(), 'When the plan runs out: continue with paid extra usage');
  assert.equal(await extra.locator('[role="switch"]').getAttribute('aria-checked'), 'false', 'off by default');
  assert.equal(await extra.locator('.account-extra-hint').count(), 0);
  assert.equal(await gemini.locator('.account-extra').count(), 0, 'where the provider has none there is no switch');
  await shot('03-rows-1280-light');
  await extra.locator('[role="switch"]').click();
  await page.waitForFunction(() => document.querySelector('#settings-models .account-row.provider-claude .account-extra [role="switch"]')?.getAttribute('aria-checked') === 'true');
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.update', params: { id: 'acc-claude', extraUsage: true } });
  assert.match((await extra.locator('.account-extra-hint').textContent()) ?? '', /^On: costs money once the plan is used up, billed by Claude at API rates/);

  // ---- (4) who uses it: everyone, for an account that exists; only me and back again without a question
  await page.evaluate(() => window.__wfConsent.addColleague());
  const users = claude.getByRole('radiogroup', { name: 'Who uses Claude Code', exact: true });
  const user = (name) => users.getByRole('radio', { name, exact: true });
  assert.equal(await user('Everyone').getAttribute('aria-checked'), 'true');
  await user('Only me').click();
  await page.waitForFunction(() => document.querySelector('#settings-models .account-row.provider-claude .account-share [role="radio"]')?.getAttribute('aria-checked') === 'true');
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.update', params: { id: 'acc-claude', thisPcOnly: true } });
  // A private sign-in row is not permission to share whichever login the browser eventually returns.
  const before = await calls();
  const original = await page.evaluate(() => window.__wfConsent.state.accounts.find((a) => a.id === 'acc-claude'));
  for (const state of ['needs_login', 'disabled', 'unknown']) {
    await page.evaluate(({ original, state }) => window.__wfConsent.upsert({ ...original, state, enabled: state !== 'disabled', plan: undefined, limits: undefined }), { original, state });
    await claude.locator('.state-chip.' + state).waitFor();
    assert.ok(await user('Everyone').isDisabled(), state);
  }
  await page.evaluate((account) => window.__wfConsent.upsert(account), original);
  await claude.locator('.state-chip.ok, .state-chip.cooling').waitFor();
  assert.equal(await user('Only me').getAttribute('aria-checked'), 'true');
  assert.deepEqual(await calls(), before, 'sign-in alone never widens access');
  await user('Everyone').click();
  await page.waitForFunction(() => document.querySelector('#settings-models .account-row.provider-claude .account-share [role="radio"]')?.getAttribute('aria-checked') === 'false');
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.update', params: { id: 'acc-claude', thisPcOnly: false } });
  await size(390, 844);
  await fits('390 rows');
  await shot('04-rows-390-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('05-rows-390-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 820);

  // ---- Not here: another company's login stays on offer as declined (only Use); Use: one click, the account row appears
  await lenaOffer.getByRole('button', { name: 'Not here' }).click();
  const declined = group.locator('.model-setup-plans .found-row.declined:last-child');
  await declined.waitFor({ timeout: 10_000 });
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.declineFound', params: { key: 'claude:acc_lena' } });
  assert.equal(await declined.locator('.set-row-hint').textContent(), 'Studio · Not used here');
  assert.equal((await declined.locator('.set-row-label').textContent())?.trim(), 'Claude Code · lena@example.com');
  assert.deepEqual(await declined.locator('.button').allTextContents(), ['Use for me', 'Use for everyone'], 'with other people here Use says for whom');
  await declined.getByRole('button', { name: 'Use for me' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#settings-models .account-row.provider-claude').length === 2);
  assert.equal(await page.locator('.panel-view').count(), 0, 'no question');
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.useFound', params: { key: 'claude:acc_lena' } });
  const second = group.locator('.account-row.provider-claude').filter({ hasText: 'Claude Code 2' });
  assert.equal((await second.locator('.account-login').textContent())?.trim(), 'lena@example.com', 'the row says which login it is');
  assert.equal(await second.getByRole('radio', { name: 'Only me', exact: true }).getAttribute('aria-checked'), 'true');

  await codexOffer.getByRole('button', { name: 'Use for everyone' }).click();
  const codex = group.locator('.account-row.provider-codex');
  await codex.waitFor({ timeout: 10_000 });
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.useFound', params: { key: 'codex:default', everyone: true } });
  assert.equal(await codex.getByRole('radio', { name: 'Everyone', exact: true }).getAttribute('aria-checked'), 'true');
  // the offer leaves with the page's next look at the PC (it rescans when an account comes), which may follow the row
  await codexOffer.waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal(await codex.getByRole('switch', { name: /Live voice/ }).count(), 0, 'the voice switch lives in Settings › Calls');
  assert.equal((await codex.locator('.account-extra .account-switch').textContent())?.trim(), 'When the plan runs out: continue with ChatGPT credits');
  assert.equal(await codex.locator('.account-limit').count(), 0, 'no bars before a first reading – an empty bar would read as used up');
  assert.equal((await codex.locator('.account-limit-pending').textContent())?.trim(), 'Limits show once they have been read.');
  assert.equal(await claude.locator('.account-limit').count(), 2, 'a plan with a reading keeps both bars');
  assert.match((await claude.locator('.account-tier').textContent())?.trim() ?? '', /^Max plan/, 'the plan tier as the person knows it');
  await shot('06-used-1280-light');

  // ---- Remove: from the menu, one confirm that says it goes from all their companies and PCs, and what stays
  await gemini.locator('.account-more').click();
  await menu.getByRole('menuitem', { name: 'Remove' }).click();
  const dialog = page.locator('.panel-view'); // the question shows in the window's one fixed area
  await dialog.waitFor({ timeout: 5_000 });
  assert.match((await dialog.textContent()) ?? '', /This removes the plan from all your companies, here and on your other PCs\. The sign-in Gemini CLI itself has on this PC stays\./, 'the CLI\'s own sign-in on the PC is never ended (#232)');
  assert.match((await dialog.textContent()) ?? '', /To stop using it in this company only, turn it off instead\./);
  await shot('06b-remove-1280-light');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#settings-models .account-row.provider-gemini-cli'));
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.remove', params: { id: 'acc-gemini', everywhere: true } });

  // ---- (5) the person's other PCs: whose login, on which PC; no Use while that PC is off; no question whose PC it is
  await page.evaluate(() => window.__wfConsent.addPcs());
  const laptop = found.filter({ hasText: 'studio@example.com' });
  await laptop.waitFor({ timeout: 10_000 });
  const desk = found.filter({ hasText: 'desk@example.com' });
  assert.equal(await laptop.locator('.set-row-hint').textContent(), 'Studio on Laptop');
  assert.ok(await laptop.getByRole('button', { name: 'Use for me' }).isEnabled());
  assert.equal(await desk.locator('.set-row-hint').textContent(), 'CLI on Desk · Off: turn Desk on to use it');
  for (const name of ['Use for me', 'Use for everyone']) assert.ok(await desk.getByRole('button', { name }).isDisabled(), 'the login is on a PC that is off');
  await laptop.evaluate(intoView);
  await fits('1280 other PCs');
  await shot('07-other-pcs-1280-light');
  await size(390, 844);
  await fits('390 other PCs');
  await laptop.evaluate(intoView);
  await shot('08-other-pcs-390-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('09-other-pcs-390-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 820);
  // a PC they refused once stands there until they take it back
  const refused = found.filter({ hasText: 'Mini is not your PC' });
  await refused.getByRole('button', { name: "It's mine" }).click();
  await refused.waitFor({ state: 'detached', timeout: 10_000 });
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.planPc', params: { device: 'mini', mine: true } });
  await laptop.getByRole('button', { name: 'Use for everyone' }).click();
  await laptop.waitFor({ state: 'detached', timeout: 10_000 });
  assert.deepEqual((await calls()).at(-1), { method: 'accounts.useFound', params: { key: 'device:laptop:claude:acc_studio', everyone: true } });
  await size(1280, 820);

  await fits('1280 end');
  // Width alone does not activate coarse-pointer CSS. Verify the touch targets in the emulated mode.
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await size(390, 844);
    await page.waitForFunction(() => matchMedia('(pointer: coarse)').matches);
    const targets = group.locator('.account-power, .account-switch, .account-more');
    assert.ok(await targets.count() > 0);
    const tooSmall = await targets.evaluateAll((nodes) => nodes.filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height < 44;
    }).map((node) => node.className));
    assert.deepEqual(tooSmall, [], 'touch targets are at least 44 px high');
    await fits('390 coarse pointer');
  } finally { await cdp.detach(); }
  assert.deepEqual(errors, [], 'no renderer errors');
});
