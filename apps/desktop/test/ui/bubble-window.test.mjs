// Electron window check of the floating to-do button – the bubble (float-bar.ts, CEO 15.12.2026): the app opens it as its
// own always-on-top window on wf-file://float, the dot shows the Autark mark with its × , a tap opens the panel with the
// head (details, To:, Call, Close) and one text field, Close goes back to the dot. Screenshots of dot and panel.
// Run: ELECTRON_BIN=… xvfb-run node --test --import ./test/ui/lib/env.mjs test/ui/bubble-window.test.mjs (needs a fresh build)
// SCREENSHOTS=<dir> keeps them. Owns: that the bubble is really there and answers a click; never checks what a task does.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('the bubble: dot with the mark, a tap opens the panel, Close goes back', { timeout: 240_000 }, async (t) => {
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

  // A tap opens the panel: head and one text field (no grip, no fold block – a4e14b4f3).
  await dot.click({ position: { x: 24, y: 28 } });
  const panel = bubble.locator('#panel');
  await panel.waitFor({ state: 'visible', timeout: 20_000 });
  await bubble.locator('#text').waitFor({ state: 'visible', timeout: 10_000 });
  for (const id of ['#details', '#call', '#close', '#shot', '#mic', '#send']) {
    assert.equal(await panel.locator(id).count(), 1, `the panel has ${id}`);
  }
  await bubble.waitForTimeout(400);
  await bubble.screenshot({ path: path.join(shots, 'bubble-02-panel.png') });

  await bubble.locator('#close').click();
  await dot.waitFor({ state: 'visible', timeout: 20_000 });
  assert.equal(await panel.isVisible(), false, 'Close goes back to the dot');
});
