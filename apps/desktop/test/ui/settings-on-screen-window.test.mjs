// Settings at phone size in the real app (28.12.2026): what was only in files has its place. Models shows what agents bought, with
// the task and a sum, and the limit per task; Preferences has what notifies and quiet hours; About keeps agents' steps for as
// long as chosen and asks before a shorter time deletes any. Each change is read back from the engine. The search finds the rows.
// Isolated test data, made-up purchases, no real phone. SCREENSHOTS=<dir> keeps the pictures.
// Run: npm run test:ui   (needs a fresh build)
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const PERSON = randomBytes(24).toString('hex'); // a test profile hands main the person's token (main/runtime-link.ts personTokenOf)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('settings on a phone: purchases and the limit per task, quiet hours, how long agents\' steps are kept', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-settings-screen-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 120_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc, browser;
  t.after(async () => {
    await browser?.close().catch(() => undefined);
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const desktop = await app.firstWindow();
  await desktop.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });

  // Two made-up purchases, as spend.note books them; one belongs to a to-do.
  const task = await rpc.call('tasks.create', { title: 'Put the shop website online' });
  const [agent] = await rpc.call('agents.list');
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5_000 });
  const book = db.prepare('INSERT INTO spend (id, agent_id, amount, currency, kind, ref, created_at, task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  book.run('spd_test_1', agent.id, 12.5, 'EUR', 'subscription', 'Domain for a year · receipt: INV-0001 · renews: 2027-12-28', Date.now() - 86_400_000, task.id);
  book.run('spd_test_2', agent.id, 29, 'EUR', 'purchase', 'Font licence', Date.now(), null);
  db.close();

  const executablePath = process.env.AUTARK_TEST_CHROMIUM;
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: process.env.WORKFORCE_PWA_CHANNEL || detectChannel() }), headless: true, args: ['--mute-audio'] });
  const errors = [];
  for (const width of [360, 412]) {
    // Chromium's headless shell ends a page whose service worker touches the app badge; nothing here needs the worker.
    const context = await browser.newContext({ viewport: { width, height: width === 360 ? 760 : 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://localhost:${info.port}/#token=${PERSON}`);
    await page.waitForSelector('.mobile-shell', { timeout: 30_000 });
    const view = page.locator('.settings-view');
    const open = async (section, label) => {
      await page.evaluate((id) => { location.hash = `#/settings/${id}`; }, section);
      await view.locator('.set-row', { hasText: label }).first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(400);
    };
    /** The page with `target` in the middle, in light and in dark. */
    const shoot = async (name, target) => {
      await target.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(shots, `${name}-${width}-${theme}.png`) });
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} at ${width} px is wider than the screen`);
    };
    const choose = async (label, option) => {
      await page.getByRole('combobox', { name: label, exact: true }).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    const stored = () => rpc.call('settings.get');

    await open('models', 'Spent by agents');
    const spent = view.locator('.set-row', { hasText: 'Spent by agents' });
    assert.match(await spent.innerText(), /41\.50/);
    await shoot('money-closed', spent);
    await spent.click();
    await view.getByText('Domain for a year').waitFor();
    assert.match(await view.innerText(), /renews (Dec 28|28 Dec)(,? 2027)?/);
    assert.match(await view.innerText(), /Put the shop website online/);
    await shoot('money-open', view.getByText('Domain for a year'));
    await choose('Limit per task', width === 360 ? '$5' : '$10');
    await page.waitForTimeout(500);
    assert.equal((await stored()).ai?.taskSpendUsd, width === 360 ? 5 : 10);

    await open('preferences', 'Quiet hours');
    const quiet = view.getByRole('switch', { name: 'Quiet hours', exact: true });
    await shoot('quiet-off', quiet);
    await quiet.click();
    await view.getByLabel('Quiet from').waitFor();
    await choose('Notify me about', width === 360 ? 'Also replies' : 'Replies and finished work');
    await page.waitForTimeout(500);
    assert.deepEqual((await stored()).notifications.quietHours, { from: '22:00', to: '07:00' });
    assert.ok((await stored()).notifications.pushFor.includes('reply'));
    await shoot('quiet-on', view.getByLabel('Quiet to'));
    await quiet.click(); // off again: the next width starts from the same state
    await page.waitForTimeout(500);
    assert.equal((await stored()).notifications.quietHours ?? null, null);

    await open('about', 'Agents\' steps');
    const history = view.locator('.set-row', { hasText: 'Agents\' steps' });
    await shoot('history', history);
    if (width === 360) {
      const before = (await stored()).lifecycle?.retention?.traceDays;
      await choose('Keep agents\' steps', '7 days');
      const yes = view.getByRole('button', { name: 'Delete them' });
      await yes.waitFor();
      assert.equal((await stored()).lifecycle?.retention?.traceDays, before, 'nothing changes before the yes');
      await shoot('history-asks', yes);
      await yes.click();
      await page.waitForTimeout(500);
      assert.equal((await stored()).lifecycle.retention.traceDays, 7);
    }

    // The search in Settings leads to the rows.
    await page.evaluate(() => { location.hash = '#/settings'; });
    await page.getByRole('button', { name: 'Search settings', exact: true }).click();
    for (const word of ['quiet hours', 'spending limit', 'steps']) {
      await page.keyboard.press('Control+A');
      await page.keyboard.type(word);
      await page.waitForTimeout(400);
      assert.ok(await page.locator('.settings-nav-item').count() > 0, `the search finds nothing for ${word}`);
      await page.screenshot({ path: path.join(shots, `search-${word.replace(/ /g, '-')}-${width}.png`) });
    }
    await context.close();
  }

  // The PC's own window: the same places, the note beside two equal times, and the question before steps go.
  await rpc.call('settings.update', { notifications: { quietHours: { from: '22:00', to: '22:00' } }, lifecycle: { retention: { traceDays: 0 } } });
  const view = desktop.locator('.settings-view');
  const row = (label) => view.locator('.set-row', { hasText: label }).first();
  const onDesktop = async (name, section, label, act) => {
    await desktop.evaluate((id) => { location.hash = `#/settings/${id}`; }, section);
    await row(label).waitFor({ timeout: 20_000 });
    await act?.();
    await desktop.waitForTimeout(500);
    await row(label).evaluate((element) => element.scrollIntoView({ block: 'center' }));
    for (const theme of ['light', 'dark']) {
      await desktop.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await desktop.waitForTimeout(150);
      await desktop.screenshot({ path: path.join(shots, `pc-${name}-${theme}.png`) });
    }
  };
  await onDesktop('money', 'models', 'Spent by agents', () => row('Spent by agents').click());
  await onDesktop('quiet', 'preferences', 'Quiet hours');
  assert.match(await row('From – to').innerText(), /no quiet time/);
  await onDesktop('history-asks', 'about', 'Agents\' steps', async () => {
    await desktop.getByRole('combobox', { name: 'Keep agents\' steps', exact: true }).click();
    await desktop.getByRole('option', { name: '30 days', exact: true }).click();
    await view.getByRole('button', { name: 'Delete them' }).waitFor();
  });

  // On an employee's PC (its devices list says so) the company's money, the limit and the history choice are not there.
  const member = await browser.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await member.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  let marked = 0;
  await page.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (typeof message !== 'string' || !message.includes('"self":true')) { socket.send(message); return; }
      marked++;
      socket.send(message.replaceAll('"self":true', '"self":true,"member":true'));
    });
  });
  await page.goto(`http://localhost:${info.port}/#token=${PERSON}`);
  await page.waitForSelector('.mobile-shell', { timeout: 30_000 });
  for (const [name, section, label] of [['member-models', 'models', 'Limit per task'], ['member-about', 'about', 'Agents\' steps']]) {
    await page.evaluate((id) => { location.hash = `#/settings/${id}`; }, section);
    await page.locator('.settings-view .set-row').first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1_500);
    assert.ok(marked > 0, 'the devices list was not marked as an employee\'s PC');
    assert.equal(await page.locator('.settings-view .set-row', { hasText: label }).count(), 0, `${label} shows on an employee's PC`);
    await page.screenshot({ path: path.join(shots, `${name}-360-light.png`), fullPage: true });
  }
  assert.deepEqual(errors, []);
});
