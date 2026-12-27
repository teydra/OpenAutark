// Real Electron check of a dashboard whose script never ends: the bar and the rest of the window stay usable, and the plugin
// can still be paused. A file of its own, because a window that hangs would hide every later step of plugins-window.test.mjs.
// A temp profile, the demo engine.
// Owns: that one path. Never: what a dashboard shows or may do (plugins-window.test.mjs).

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The kept state is written before the loop, so the test knows from the runtime that the script got there. */
const LOOP = `<title>Busy</title><h1>Busy</h1>
<script>wf.ready.then(async () => { await wf.state.set({ looping: true }); for (;;) {} });</script>`;

test('plugins: a dashboard in an endless loop leaves the window usable', { timeout: 180_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-plugins-loop-'));
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    // a page that hangs may hold the ordinary way out
    await Promise.race([app.close().catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 15_000); })]);
    try { app.process().kill('SIGKILL'); } catch { /* gone already */ }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1280, 800); });
  await page.waitForSelector('.shell');
  const rail = (name) => page.locator('.rail-item').getByRole('button', { name, exact: true });
  const view = page.locator('.plugin-view');

  const busy = path.join((await rpc.call('system.root')).path, 'plugins', 'busy');
  await mkdir(busy, { recursive: true });
  await writeFile(path.join(busy, 'index.html'), LOOP);
  await rail('Busy').click();
  let looping = false;
  for (let tries = 0; tries < 100 && !looping; tries++) {
    looping = (await rpc.call('plugins.state', { id: 'busy' })).state?.looping === true;
    if (!looping) await new Promise((resolve) => { setTimeout(resolve, 150); });
  }
  assert.ok(looping, 'the script got to its loop');
  await new Promise((resolve) => { setTimeout(resolve, 1_000); });

  await rail('Tasks').click({ timeout: 10_000 });
  await view.waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal(await page.evaluate(() => location.hash), '#/tasks');

  // ---- opened again, it is paused from outside: its icon goes, the window goes on
  await rail('Busy').click({ timeout: 10_000 });
  await rpc.call('settings.update', { plugins: { paused: ['busy'] } });
  await view.getByRole('button', { name: /^Show Busy/ }).waitFor({ timeout: 10_000 });
  await rail('Busy').waitFor({ state: 'detached', timeout: 10_000 });
});
