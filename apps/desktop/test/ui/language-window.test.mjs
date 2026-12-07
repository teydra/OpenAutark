// Real renderer in an isolated demo profile. No sign-in, model use, or existing data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');

test('Setup previews German; General saves language and the renderer updates in place', { timeout: 120_000 }, async (ctx) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-language-'));
  const shots = process.env.SCREENSHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  ctx.after(async () => {
    rpc?.close();
    await app.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Browser locale input without changing the environment or the saved settings.
  await page.addInitScript(() => Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'de-AT' }));
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  const get = () => rpc.call('settings.get');
  const update = (patch) => rpc.call('settings.update', patch);
  const winSize = (w, h) => app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height), [w, h]);
  const screenshot = (name) => shots ? page.screenshot({ path: path.join(shots, name + '.png') }) : undefined;
  const go = (hash) => page.evaluate((target) => { location.hash = target; }, hash);
  const contrast = async (selector) => {
    const ratio = await page.locator(selector).first().evaluate((element) => {
      const rgb = (colour) => colour.match(/[0-9.]+/g).map(Number);
      const luminance = (colour) => rgb(colour).slice(0, 3).map((value) => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
      let surface = element;
      while (surface && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
      const bg = luminance(surface ? getComputedStyle(surface).backgroundColor : 'rgb(255, 255, 255)');
      const fg = luminance(getComputedStyle(element).color);
      return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
    });
    assert.ok(ratio >= 4.5, `${selector}: ${ratio.toFixed(2)}:1`);
  };
  await winSize(1200, 1000);
  await page.emulateMedia({ colorScheme: 'light' });

  assert.equal((await get()).profile.language, 'en', 'the saved default is still English');
  await update({ onboarding: { step: 'about' } });
  await page.reload(); // the test runtime link is ready; wait for its profile before testing the first-run card
  const picker = page.locator('[data-card="first-run-about"] select');
  await picker.waitFor({ timeout: 30_000 });
  await contrast('.first-run-title');
  await page.locator('.first-run-mode .first-run-access-row').last().hover();
  await contrast('.first-run-mode .first-run-access-row:last-child .first-run-access-text');
  await page.mouse.move(1, 1);
  await screenshot('onboarding');
  await page.evaluate(() => document.documentElement.style.setProperty('--ui-text', '1.4'));
  await page.getByRole('button', { name: 'Starten', exact: true }).scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'onboarding does not scroll horizontally');
  await screenshot('onboarding-140');
  await page.evaluate(() => document.documentElement.style.removeProperty('--ui-text'));
  assert.equal(await picker.inputValue(), 'de', 'only the unsaved chooser is preselected');
  await page.getByRole('heading', { name: 'Über Sie' }).waitFor();
  assert.equal((await get()).profile.language, 'en', 'preview does not save');
  await picker.selectOption('en');
  await page.getByRole('heading', { name: 'About you' }).waitFor();
  await picker.selectOption('de');
  await page.getByRole('textbox', { name: 'Organisation', exact: true }).fill('Studio Nord');
  await page.getByRole('button', { name: 'Starten', exact: true }).click();
  await page.locator('.composer-input').waitFor();
  assert.equal((await get()).profile.language, 'de');
  const skip = page.getByRole('button', { name: 'Skip', exact: true });
  if (await skip.isVisible()) await skip.click();
  await page.locator('.composer-input').waitFor({ timeout: 30_000 });
  assert.match(await page.locator('.composer-input').getAttribute('placeholder'), /^Nachricht an /);
  await contrast('.unread-divider');
  await screenshot('chat');
  await page.evaluate(() => document.documentElement.style.setProperty('--ui-text', '1.4'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'chat does not scroll horizontally');
  await screenshot('chat-140');
  await page.evaluate(() => document.documentElement.style.removeProperty('--ui-text'));
  await go('#/settings/general');
  await page.locator('[data-section="general"]').waitFor();
  await contrast('.set-row-label');
  await contrast('.set-row-hint');
  await screenshot('settings');

  const combobox = page.getByRole('combobox', { name: 'Sprache', exact: true });
  await combobox.selectOption('en');
  await page.getByRole('combobox', { name: 'Language', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('de');
  await combobox.waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'de');
  await page.getByRole('button', { name: 'Einstellungen suchen', exact: true }).click();
  await page.getByPlaceholder('Suchen').fill('Sprache');
  assert.equal(await page.locator('.settings-nav-item').count(), 1);
  await page.locator('.settings-nav-item').getByText('Allgemein').waitFor();
  assert.equal((await get()).profile.language, 'de');
  await page.getByPlaceholder('Suchen').fill('');

  await page.evaluate(() => document.documentElement.style.setProperty('--ui-text', '1.4'));
  for (const [view, hash, selector] of [
    ['settings', '#/settings/general', '[data-section="general"]'],
    ['calls', '#/calls', '.calls-page'],
    ['tasks', '#/tasks', '.tasks-page'],
  ]) {
    await go(hash);
    await page.locator(selector).first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, view + ' does not scroll horizontally');
    await screenshot(view + '-140');
  }
  assert.deepEqual(errors, []);
});
