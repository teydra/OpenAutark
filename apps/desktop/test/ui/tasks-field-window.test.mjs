// The Tasks page's field shows one text (2.1.263, 25.12.2026: "two texts on top of each other"): the field's own letters, and
// behind them the mirror that only tints the times. Past 160 px the field scrolls; its scroll bar once made it wrap narrower than
// the mirror, and the words a person saw lay up to 233 px beside those the caret was in. Both must wrap and scroll alike at every length.
// A second test gives tasks on a phone-width page, whose socket can be cut (the app window has a MessagePort): the field is free at
// once, an unsent line is there after a reload, and a task given without a connection waits as one plain row, also over a reload,
// and goes by itself, once (3.1.84, 31.12.2026).
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { channel } from '../e2e/lib/guest-rig.mjs';
import { connect, ownPageUrl, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const WORDS = 'Rake the leaves behind the shed and carry the old flower pots into the cellar before the first snow comes. ';

/** The app on its Tasks page, on a throwaway profile. */
async function tasksPage(t) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-tasks-field-'));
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
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 720));
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const field = page.locator('.main-slot .task-input-field');
  await field.waitFor({ timeout: 15_000 });
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  t.diagnostic(`screenshots: ${shots}`);
  return { page, field, shot };
}

/** The Tasks page on a phone's width. `away()` cuts its connection, `back()` lets it in again. */
async function phoneTasksPage(t) {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const executablePath = process.env.AUTARK_TEST_CHROMIUM;
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : channel ? { channel } : {}), headless: true, args: ['--disable-gpu', '--mute-audio'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  let cut = false;
  const sockets = new Set();
  await context.routeWebSocket(/\/ws$/, (ws) => {
    if (cut) { ws.close(); return; }
    ws.connectToServer();
    sockets.add(ws);
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(ownPageUrl(runtime));
  await page.locator('.mobile-shell').waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')), null, { timeout: 30_000 });
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const field = page.locator('.task-input-field');
  await field.waitFor({ timeout: 15_000 });
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
  const shot = async (name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  return {
    page, field, shot, errors, rpc: runtime.client,
    away: async () => { cut = true; for (const ws of sockets) await ws.close().catch(() => undefined); sockets.clear(); },
    back: () => { cut = false; },
  };
}

test('The task field and its tint wrap and scroll alike, also when the text is long', { timeout: 180_000 }, async (t) => {
  const { page, field, shot } = await tasksPage(t);

  /** Both layers once the page has drawn: their room for words, the height of all lines, how far they are scrolled, who shows letters. */
  const layers = () => page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const of = (name) => {
      const el = document.querySelector(`.main-slot .${name}`), style = getComputedStyle(el);
      return { width: el.clientWidth, lines: el.scrollHeight, top: el.scrollTop, height: el.clientHeight, letters: style.color !== 'rgba(0, 0, 0, 0)' };
    };
    return { field: of('task-input-field'), mirror: of('task-input-mirror') };
  });
  const alike = async (what) => {
    const { field: shown, mirror } = await layers();
    const seen = `${what}: ${JSON.stringify({ shown, mirror })}`;
    assert.deepEqual([shown.letters, mirror.letters], [true, false], `one text is seen – ${seen}`);
    assert.equal(mirror.width, shown.width, `the same room for words – ${seen}`);
    assert.ok(Math.abs(mirror.lines - shown.lines) < 10, `the same number of lines – ${seen}`);
    assert.ok(Math.abs(mirror.top - shown.top) <= 1, `scrolled alike – ${seen}`);
    return shown;
  };

  for (const times of [1, 3, 8, 20]) {
    await field.fill(`${WORDS.repeat(times)}Call Ben tomorrow at 9:00`);
    await alike(`${times} sentences`);
  }
  await field.press('End');
  await field.pressSequentially(' and Ada');
  const long = await alike('typed at the end');
  assert.ok(long.lines > long.height + 40, `the text is long enough to scroll (${long.lines} in ${long.height})`);
  assert.ok(long.top > 0, 'the field follows the caret');
  await shot('tasks-field-long');
  await field.evaluate((el) => { el.scrollTop = 45; });
  assert.equal((await alike('scrolled back')).top, 45);
  await field.fill('Call Ben');
  assert.equal((await alike('short again')).top, 0);
});

test('A task given on the phone: the field is free at once, nothing typed is lost, and without a connection it waits and goes by itself once', { timeout: 180_000 }, async (t) => {
  const { page, rpc, field, shot, errors, away, back } = await phoneTasksPage(t);
  const given = async (words) => (await rpc.call('tasks.list', {})).filter((task) => task.title.includes(words)).length;
  const until = async (words) => {
    for (let tries = 0; tries < 120 && !(await given(words)); tries += 1) await page.waitForTimeout(250);
    await page.waitForTimeout(1500); // a second one would come right behind
    assert.equal(await given(words), 1, `“${words}” is there once`);
  };
  const go = page.getByRole('button', { name: 'Give', exact: true });
  const waiting = page.locator('.todo-row.waiting');
  const waits = async (name) => {
    await waiting.waitFor({ timeout: 15_000 });
    assert.equal(await waiting.count(), 1);
    assert.match(await waiting.innerText(), /Water the plants\s+not sent yet/);
    assert.equal(await waiting.getByRole('button').count(), 0, 'nothing to press');
    assert.equal(await field.inputValue(), '', 'it stands once');
    await shot(name);
  };

  await field.fill('Rake the leaves');
  await go.tap();
  assert.equal(await field.inputValue(), '', 'free at once');
  await until('Rake the leaves');
  assert.equal(await waiting.count(), 0);
  await shot('tasks-field-given');

  await field.fill('Water the plants');
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.task-input-field')?.value === 'Water the plants', null, { timeout: 60_000 });

  await away();
  await page.locator('.status-note[data-notice="connection"]').waitFor({ timeout: 15_000 });
  await go.tap();
  assert.equal(await field.inputValue(), '', 'free at once without a connection too');
  await waits('tasks-field-not-sent-yet');
  await page.reload();
  await waits('tasks-field-not-sent-yet-reloaded');
  assert.equal(await given('Water the plants'), 0);

  back();
  await until('Water the plants');
  await waiting.waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(await field.inputValue(), '');
  assert.deepEqual(errors, []);
});
