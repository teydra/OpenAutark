// Settings in the PC's own window and the same Autark open at phone width in a browser (CEO 19.12.2026: no Windows setting is
// offered as the phone's own, and the reverse): the phone lists the PC's rows under "Your PC", its own page holds none of
// them, a row changed there changes the PC's settings.json; the PC's window lists them under "This PC" and no phone page.
// The memory setting is nowhere. Isolated test data, no real phone. SCREENSHOTS=<dir> keeps the screenshots.
// Run: npm run test:ui   (needs a fresh build)
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const PERSON = randomBytes(24).toString('hex'); // a test profile hands main the person's token (main/runtime-link.ts personTokenOf)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
/** The rows of one PC; a phone never shows them as its own. */
const PC_ROWS = /Start (?:with Windows|at login)|Keep (?:this|your) PC awake|Wake (?:this|your) PC|Close programs|While an agent uses|Audio Port|Speech models|bash|Floating bubble/;

test('settings: the PC\'s rows stand under the PC, on a phone too', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-settings-place-'));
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
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900));

  const groups = (target) => target.locator('.settings-nav-group').allInnerTexts();
  const open = async (target, section, label) => {
    await target.evaluate((id) => { location.hash = `#/settings/${id}`; }, section);
    await target.locator('.settings-view .set-row', { hasText: label }).first().waitFor({ timeout: 20_000 });
    await target.waitForTimeout(500);
    return target.locator('.settings-view').innerText();
  };
  const shot = (target, name) => target.screenshot({ path: path.join(shots, `${name}.png`) });
  const fits = (target) => target.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

  // The PC's own window: as before, everything of this PC under "This PC".
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.locator('.settings-nav-item').first().waitFor({ timeout: 20_000 });
  assert.deepEqual(await groups(page), ['This user', 'This company', 'Devices', 'This PC']);
  assert.equal(await page.locator('.settings-nav-item', { hasText: 'PC settings' }).count(), 0);
  const general = await open(page, 'general', 'Keep this PC awake');
  assert.match(general, /Text size/);
  assert.doesNotMatch(general, /Hey Autark|your PC|Memory|\bGB\b(?!.*(?:download|model))/i);
  await shot(page, 'pc-general');
  assert.match(await open(page, 'security', 'Agents may work on this device'), /This PC/);
  await shot(page, 'pc-security');
  await open(page, 'pc', 'Keep this PC awake'); // a link to the phone's page opens General here
  assert.equal((await page.locator('.settings-top h2').innerText()).trim(), 'General');

  // The same UI at phone width, without the desktop bridge.
  await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });
  const executablePath = process.env.AUTARK_TEST_CHROMIUM;
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: process.env.WORKFORCE_PWA_CHANNEL || detectChannel() }), headless: true, args: ['--mute-audio'] });
  const at = async (viewport, phone) => {
    // Chromium's headless shell ends a page whose service worker touches the app badge (no BadgeService there); nothing here needs the worker.
    const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
    const target = await context.newPage();
    target.on('pageerror', (error) => errors.push(error.message));
    await target.goto(`http://localhost:${info.port}/#token=${PERSON}`);
    await target.waitForSelector(phone ? '.mobile-shell' : '.shell', { timeout: 30_000 });
    await target.evaluate(() => { location.hash = '#/settings'; });
    await target.locator('.settings-nav-item').first().waitFor({ timeout: 20_000 });
    return target;
  };
  const phone = await at({ width: 390, height: 844 }, true);
  assert.deepEqual(await groups(phone), ['This user', 'This company', 'Devices', 'This phone', 'Your PC']);
  for (const everywhere of ['Secrets', 'Models']) assert.equal(await phone.locator('.settings-nav-item', { hasText: everywhere }).count(), 1, `${everywhere} counts for the whole account`);
  await shot(phone, 'phone-list');
  const own = await open(phone, 'general', 'Text size');
  assert.doesNotMatch(own, PC_ROWS, 'no row of the PC on the phone\'s own page');
  await shot(phone, 'phone-general');
  const pc = await open(phone, 'pc', 'Keep your PC awake');
  assert.match(pc, /Your PC/);
  assert.doesNotMatch(pc, /this PC|Text size|Memory/i);
  await shot(phone, 'phone-pc');
  const before = (await rpc.call('settings.get')).preferences.keepPcAwake;
  await phone.getByRole('switch', { name: 'Keep your PC awake' }).click();
  for (let tries = 0; tries < 50 && (await rpc.call('settings.get')).preferences.keepPcAwake === before; tries++) await phone.waitForTimeout(100);
  assert.equal((await rpc.call('settings.get')).preferences.keepPcAwake, !before, 'the person chose the PC here: its setting changes');
  assert.doesNotMatch(await open(phone, 'security', 'Mode'), /Agents may work on/, 'the phone has its own switch, under Devices');
  await shot(phone, 'phone-security');
  await phone.evaluate(() => { location.hash = '#/settings/devices'; });
  await phone.locator('#settings-devices').waitFor({ timeout: 20_000 });
  await phone.waitForTimeout(500);
  await shot(phone, 'phone-devices');
  assert.ok(await fits(phone), 'no horizontal scroll at phone width');

  const wide = await at({ width: 1280, height: 900 }, false);
  assert.deepEqual(await groups(wide), ['This user', 'This company', 'Devices', 'This browser', 'Your PC']);
  await open(wide, 'pc', 'Keep your PC awake');
  await shot(wide, 'browser-pc');
  assert.deepEqual(errors, [], 'no page errors');
});
