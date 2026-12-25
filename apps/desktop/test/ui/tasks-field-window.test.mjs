// The Tasks page's field shows one text (2.1.263, 25.12.2026: "two texts on top of each other"): the field's own letters, and
// behind them the mirror that only tints the times. Past 160 px the field scrolls; its scroll bar once made it wrap narrower than
// the mirror, and the words a person saw lay up to 233 px beside those the caret was in. Both must wrap and scroll alike at every length.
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
const WORDS = 'Rake the leaves behind the shed and carry the old flower pots into the cellar before the first snow comes. ';

test('The task field and its tint wrap and scroll alike, also when the text is long', { timeout: 180_000 }, async (t) => {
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
  await page.screenshot({ path: path.join(shots, 'tasks-field-long.png') });
  await field.evaluate((el) => { el.scrollTop = 45; });
  assert.equal((await alike('scrolled back')).top, 45);
  await field.fill('Call Ben');
  assert.equal((await alike('short again')).top, 0);
  t.diagnostic(`screenshots: ${shots}`);
});
