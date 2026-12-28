// The status lines on the Tasks page (12.1.2, 23.12.2026: "Sound on … Join" lay over To-dos/Calendar for a whole call): they stand
// at the page's foot, over none of its buttons and not over its input – in two columns, in one, and in one with the
// calendar shown –, the room at the end of the list and of the hours holds two of them, and the call's bar keeps its own place. A line as wide as its room stands for the longest text.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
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

test('A status line covers no button of the Tasks page', { timeout: 180_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-tasks-line-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
    await page.waitForTimeout(600);
  };
  await size(1280, 820);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await page.locator('.main-slot > .tasks-page').waitFor({ timeout: 15_000 });
  await rpc.call('work.stop');
  const note = page.locator('.main-slot > .status-host .status-note[data-notice="work-stop"]');
  await note.waitFor({ timeout: 10_000 });

  /** The shown controls at the page's top that something else lies over, and how many were looked at. */
  const look = () => page.evaluate(() => {
    const line = document.querySelector('.main-slot > .status-host .status-note');
    line.style.width = '100%';
    const box = line.getBoundingClientRect(), zone = document.querySelector('.main-slot').getBoundingClientRect();
    const controls = [...document.querySelectorAll('.main-slot :is(.tasks-switch, .cal-bar, .cal-chips) button, .main-slot .task-input-field')].filter((one) => one.getClientRects().length);
    const covered = controls.filter((one) => {
      const at = one.getBoundingClientRect();
      return at.right > box.left && at.left < box.right && at.bottom > box.top && at.top < box.bottom;
    }).map((one) => one.textContent.trim() || one.getAttribute('aria-label') || one.className);
    return { covered, looked: controls.length, inside: box.top >= zone.top && box.bottom <= zone.bottom && box.left >= zone.left && box.right <= zone.right };
  });
  const clear = async (what) => {
    const seen = await look();
    await page.screenshot({ path: path.join(shots, `tasks-line-${what.replaceAll(' ', '-')}.png`) });
    assert.ok(seen.looked >= 2, `${what}: its controls are there (${seen.looked})`);
    assert.deepEqual(seen.covered, [], `${what}: the line covers none of them`);
    assert.ok(seen.inside, `${what}: the line lies inside the page`);
  };
  /** What two lines at once take at the foot, and the room each shown column keeps at its end. */
  const foot = async (what) => {
    const seen = await page.evaluate(() => {
      const host = document.querySelector('.main-slot > .status-host');
      const second = host.appendChild(host.querySelector('.status-note').cloneNode(true));
      const needs = document.querySelector('.main-slot').getBoundingClientRect().bottom - host.getBoundingClientRect().top;
      second.remove();
      return { needs, kept: [...document.querySelectorAll('.main-slot > .tasks-page :is(.tasks-list, .cal-grid)')].filter((one) => one.getClientRects().length).map((one) => parseFloat(getComputedStyle(one).paddingBottom)) };
    });
    assert.ok(seen.kept.length && seen.kept.every((kept) => kept >= seen.needs), `${what}: ${JSON.stringify(seen)}`);
  };
  const choice = page.locator('.main-slot .tasks-switch');

  assert.equal(await choice.isVisible(), false, 'two columns at 1280 px');
  await clear('two columns');
  await foot('two columns');
  const barTop = await page.evaluate(() => {
    const bar = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'global-call-bar' }));
    const top = getComputedStyle(bar).top;
    bar.remove();
    return top;
  });
  assert.equal(barTop, '100px', "the call's bar does not follow the lines to the foot");

  await size(960, 720);
  assert.equal(await choice.isVisible(), true, 'one column at 960 px');
  await clear('one column');
  await choice.getByRole('button', { name: 'Calendar' }).click();
  await clear('one column calendar');
  await foot('one column calendar');

  await note.getByRole('button', { name: 'Resume' }).click();
  await note.waitFor({ state: 'detached', timeout: 10_000 });
  t.diagnostic(`screenshots: ${shots}`);
});
