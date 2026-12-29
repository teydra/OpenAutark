// Electron window check of the floating to-do button – the bubble (float-bar.ts, CEO 15.12.2026): the app opens it as its
// own always-on-top window on wf-file://float, the dot shows the Autark mark with its × , a tap opens the panel with the
// head (details, To:, Call, Close) and one text field, Close puts the bubble away (CEO 17.12.2026). Screenshots of both.
// Run: ELECTRON_BIN=… xvfb-run node --test --import ./test/ui/lib/env.mjs test/ui/bubble-window.test.mjs (needs a fresh build)
// SCREENSHOTS=<dir> keeps them. Owns: that the bubble is really there and answers a click; never checks what a task does.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('the bubble: dot with the mark, a tap opens the panel, Close puts it away', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-bubble-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    // A test profile keeps the bubble closed (its global shortcut, one window per person); this test asks for it (desktop.ts).
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_BUBBLE: '1' }),
  });
  t.after(async () => {
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const main = await app.firstWindow();
  await main.waitForSelector('.shell', { timeout: 60_000 });

  // The bubble is a window of its own, on its private wf-file://float origin.
  const end = Date.now() + 60_000;
  let bubble;
  for (;;) {
    bubble = app.windows().find((window) => window.url().startsWith('wf-file://float'));
    if (bubble || Date.now() > end) break;
    await main.waitForTimeout(250);
  }
  assert.ok(bubble, 'the app opens the bubble window');

  const dot = bubble.locator('#dot');
  await dot.waitFor({ state: 'visible', timeout: 20_000 });
  assert.equal(await bubble.locator('#dot #hide').count(), 1, 'the dot carries its × to put it away');
  await bubble.waitForTimeout(400);
  await bubble.screenshot({ path: path.join(shots, 'bubble-01-dot.png') });

  // A tap opens the panel: head (with Moonwalk's moon beside Call) and one text field (no grip, no fold block – a4e14b4f3).
  await dot.click({ position: { x: 24, y: 28 } });
  const panel = bubble.locator('#panel');
  await panel.waitFor({ state: 'visible', timeout: 20_000 });
  await bubble.locator('#text').waitFor({ state: 'visible', timeout: 10_000 });
  for (const id of ['#details', '#call', '#moon', '#close', '#shot', '#mic', '#send']) {
    assert.equal(await panel.locator(id).count(), 1, `the panel has ${id}`);
  }
  await bubble.waitForTimeout(400);
  await bubble.screenshot({ path: path.join(shots, 'bubble-02-panel.png') });

  // The panel's × closes only the panel; the dot stays and its own × puts the bubble away. The window is then hidden, not
  // closed: the tray, the app icon and the shortcut bring the same one back.
  const win = await app.browserWindow(bubble);
  assert.equal(await win.evaluate((w) => w.isVisible()), true, 'the panel shows before Close');
  await bubble.locator('#close').click();
  await dot.waitFor({ state: 'visible', timeout: 20_000 });
  assert.equal(await win.evaluate((w) => w.isVisible()), true, "the panel's × leaves the dot");
  await dot.hover();
  await bubble.locator('#hide').click();
  const gone = Date.now() + 20_000;
  while (await win.evaluate((w) => w.isVisible()) && Date.now() < gone) await main.waitForTimeout(100);
  assert.equal(await win.evaluate((w) => w.isVisible()), false, "the dot's × puts the bubble away");
  assert.equal(await win.evaluate((w) => w.isDestroyed()), false, 'its window stays for the next time');

  // Even hidden: Settings finds the page by name, and its button opens the same panel as the shortcut.
  await (await app.browserWindow(main)).evaluate(w => w.setContentSize(1280, 860));
  // A fresh profile is still in setup, which hides the sidebar (and its Settings search).
  const info = await runtimeInfo(profile);
  const rpc = await connect(info.port, info.token, 'cli');
  try { await rpc.call('settings.update', { onboarding: { step: 'done' } }); }
  finally { rpc.close(); }
  await main.locator('.rail').waitFor();
  await main.evaluate(() => { location.hash = '#/settings'; });
  await main.getByRole('button', { name: 'Search settings', exact: true }).click();
  const search = main.locator('.frame-header-search');
  await search.fill('Moonwalk');
  await main.locator('.settings-nav-item').filter({ hasText: 'Moonwalk' }).click();
  await main.locator('#settings-moonwalk').waitFor();
  await search.fill('');
  await search.press('Escape');
  await main.getByText('On this computer', { exact: true }).waitFor();
  for (const theme of ['light', 'dark']) {
    await main.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await main.waitForTimeout(300);
    await main.screenshot({ path: path.join(process.env.MOON_PICTURES || shots, 'settings-1280-' + theme + '.png') });
  }
  await main.getByRole('button', { name: 'Open Moonwalk' }).click();
  const by = Date.now() + 20_000;
  let quick;
  while (!quick && Date.now() < by) {
    quick = app.windows().find(w => w.url().startsWith('wf-file://moon'));
    if (!quick) await main.waitForTimeout(100);
  }
  assert.ok(quick, 'the panel opens even with the dot hidden');
  const field = quick.getByRole('textbox', { name: 'Job for Moonwalk' });
  await field.fill('Read the page');
  await field.press('Enter');
  // No model in this test: either way, the request and its answer travel over the real private protocol.
  await quick.locator('#error:not([hidden]), #stop:not([hidden]), #order:not(:empty)').first().waitFor();
  assert.doesNotMatch(await quick.locator('#error').textContent(), /failed to fetch/i);
  assert.equal(await win.evaluate(w => w.isVisible()), false, 'the bubble stays hidden');
});
