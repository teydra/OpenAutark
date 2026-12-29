// Electron window check of the terms (owner 19.12.2026, #115) and of the Full Autark row (#114), demo engine, isolated profile:
//   * a new profile shows the setup's choice first (whoever joins their own company may have accepted elsewhere) and the
//     terms on every other way in: once the choice is made, before the next card, without the sidebar, at every width; no
//     route leads past them; a session that is not the person cannot accept them; after Accept the setup goes on, also
//     after a reload;
//   * Settings › Security in Trust AI mode: Full Autark opens the words and the field, signs only with a real drawing,
//     shows the signature while on (also after a reload) and switches off again without one;
//   * screenshots light and dark, PC, small and phone width; no horizontal scroll; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { OFFLINE_MY_ID } from './lib/company-window.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('the terms come first and once; Full Autark is signed and switched off in Settings › Security', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-terms-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_TERMS: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.addInitScript(OFFLINE_MY_ID);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });

  const WIDTHS = [[1280, 820, 'pc'], [640, 480, 'small'], [420, 860, 'phone']];
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows()[0].setSize(w, h); }, [width, height]);
  /** The same view at every width, light and dark; `seen` must stay visible. */
  const shoot = async (name, seen, widths = WIDTHS) => {
    for (const [width, height, label] of widths) {
      await size(width, height);
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.waitForTimeout(400);
        await seen.scrollIntoViewIfNeeded();
        assert.ok(await seen.isVisible(), `${name} ${label}`);
        await page.screenshot({ path: path.join(shots, `${name}-${label}-${colorScheme}.png`) });
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `no horizontal scroll: ${name} ${label} (${overflow}px)`);
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };

  const card = page.locator('.first-run-card[data-card="terms"]');
  const accept = card.getByRole('button', { name: 'Accept and continue' });
  const choice = page.locator('.first-run-card[data-card="first-run-choice"]');
  const go = (to) => page.evaluate((hash) => { location.hash = hash; }, to);
  await choice.waitFor({ timeout: 20_000 });
  assert.equal(await card.count(), 0, 'whose company this will be is not known yet');
  await go('#/settings/security');
  await card.waitFor({ timeout: 5_000 }); // only the choice itself comes before the terms
  await go('#/tasks');
  await choice.waitFor({ timeout: 5_000 });
  await choice.getByRole('button', { name: 'Set up my team' }).click();
  await card.waitFor({ timeout: 10_000 });
  assert.equal(await page.locator('.sidebar').count(), 0, 'no sidebar beside the terms');
  assert.equal(await card.getByRole('link').count(), 2, 'the full terms and the privacy page');
  await shoot('terms', accept);
  await size(1280, 820);
  for (const hash of ['#/settings/security', '#/tasks']) {
    await go(hash);
    await page.waitForTimeout(300);
    assert.ok(await card.isVisible(), `${hash} does not lead past the terms`);
  }

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await assert.rejects(rpc.call('terms.accept', { version: 1 }), undefined, 'a session that is not the person');
  assert.deepEqual(await rpc.call('terms.state'), { accepted: false });

  const next = page.locator('.first-run-card[data-card="first-run-ai"]');
  await accept.click();
  await next.waitFor({ timeout: 10_000 });
  assert.equal((await rpc.call('terms.state')).accepted, true);
  await page.reload();
  await next.waitFor({ timeout: 20_000 });
  assert.equal(await card.count(), 0, 'asked once');

  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await page.evaluate(() => { location.hash = '#/settings/security'; });
  const row = page.locator('.sec-full');
  await row.waitFor({ timeout: 15_000 });
  const open = row.getByRole('button', { name: 'Sign to switch on' });
  await shoot('full-off', open);
  // The phone layout is another mount, so each layout signs for itself: first at phone width (cancelled), then on the PC.
  await open.click();
  const field = row.locator('.sec-sign-field');
  const sign = row.getByRole('button', { name: 'Sign and switch on' });
  const draw = async (points) => {
    await field.scrollIntoViewIfNeeded();
    const box = await field.boundingBox();
    const at = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
    await page.mouse.move(...at(points[0]));
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 4 });
    await page.mouse.up();
  };
  await draw([[0.5, 0.5], [0.505, 0.5]]);
  assert.equal(await sign.isDisabled(), true, 'a dot is no signature');
  await row.getByRole('button', { name: 'Clear' }).click();
  const signature = async () => {
    await draw([[0.1, 0.7], [0.2, 0.2], [0.3, 0.8], [0.4, 0.3], [0.5, 0.7]]);
    await draw([[0.55, 0.5], [0.65, 0.3], [0.75, 0.7], [0.9, 0.4]]);
    assert.equal(await sign.isEnabled(), true, 'a drawing can be signed with');
  };
  await signature();
  await shoot('full-signing', sign, [WIDTHS[2]]);
  await row.getByRole('button', { name: 'Cancel' }).click();
  await size(1280, 820);
  await page.waitForTimeout(500);
  await open.click();
  assert.equal(await sign.isDisabled(), true, 'a cancelled drawing is gone');
  await signature();
  await shoot('full-signing', sign, [WIDTHS[0]]);
  await sign.click();
  await row.locator('.sec-signed').waitFor({ timeout: 10_000 });
  assert.equal((await rpc.call('security.fullAutark')).on, true);
  await page.reload();
  const off = row.getByRole('button', { name: 'Switch off' });
  await off.waitFor({ timeout: 20_000 });
  await shoot('full-on', off);
  await off.click();
  await open.waitFor({ timeout: 10_000 });
  assert.equal((await rpc.call('security.fullAutark')).on, false);
  assert.deepEqual(errors, [], 'no renderer errors');
});
