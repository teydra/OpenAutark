// Owns: the real-window check of a long text file in the Media tab (the owner, 25.12.2026: no more "too large to show
// here"): a log of 8 MB shows its first lines, scrolls line by line under the wheel without a jump or a gap, goes to its
// end and back with the buttons and the keys, keeps its place when the pane gets narrower, and only a few blocks stand on
// the page. A file that only calls itself text says so.
// Shots: 1-start, 2-scrolled, 3-end, 4-narrow, 5-dark, 6-no-text.
// Never: touches the person's profile or the network (isolated demo profile, the demo engine).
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

const LINES = 130_000;
/** About 65 bytes a line, with letters of two and three bytes, so that pieces of 1 MiB end inside some of them. */
const log = Array.from({ length: LINES }, (_, nr) => `${String(nr).padStart(7, '0')} Grüße aus Wien – 5 € für jede gefundene Lücke, ok\n`).join('');

/** What the page shows, in its own words: the number of the line at the view's top and bottom, and whether the drawn lines follow on each other. */
function look() {
  const scroller = document.querySelector('.long-text-scroll');
  const box = scroller.getBoundingClientRect();
  const lineAt = (y) => {
    const range = document.caretRangeFromPoint(box.left + 24, y);
    if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return null;
    const text = range.startContainer.data;
    return Number(text.slice(range.startOffset ? text.lastIndexOf('\n', range.startOffset - 1) + 1 : 0).slice(0, 7));
  };
  const blocks = [...document.querySelectorAll('.long-text-block')];
  const numbers = blocks.flatMap((block) => block.textContent.split('\n').filter(Boolean).map((line) => Number(line.slice(0, 7))));
  return {
    top: lineAt(box.top + 20), bottom: lineAt(box.bottom - 20), blocks: blocks.length, drawn: numbers.length,
    gap: numbers.findIndex((nr, index) => index > 0 && nr !== numbers[index - 1] + 1), first: numbers[0], last: numbers.at(-1),
    broken: blocks.some((block) => block.textContent.includes('\uFFFD')), foot: document.querySelector('.long-text .pane-foot-text').textContent,
    scrollTop: scroller.scrollTop, line: parseFloat(getComputedStyle(scroller.querySelector('.pane-media-text')).lineHeight),
  };
}

test('a text file of 8 MB opens in the Media tab and reads from its first to its last line', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'wf-long-text-window-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  let app;
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app?.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  }, { timeout: 30_000 });
  app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 320); win.setContentSize(w, h); }, [width, height]);
    await page.waitForFunction(([w]) => Math.abs(innerWidth - w) <= 40, [width, height], { timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(400);
  };
  await size(1280, 800);
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  /** Looks again until `right` holds: a wheel turn runs on for a moment, and a far place is read first. */
  const until = async (right, what) => {
    let seen;
    for (let i = 0; i < 100; i++) { seen = await page.evaluate(look); if (right(seen)) return seen; await page.waitForTimeout(100); }
    throw new assert.AssertionError({ message: `${what}: ${JSON.stringify(seen)}` });
  };

  await rpc.call('files.upload', { name: 'server.log', mime: 'text/plain', dataBase64: Buffer.from(log).toString('base64') });
  await rpc.call('files.upload', { name: 'not-really.txt', mime: 'text/plain', dataBase64: Buffer.alloc(3 * 1024 * 1024, 1).toString('base64') });

  const strip = page.locator('.browser-strip');
  const cell = page.locator('.frame-workspace-cell button');
  if ((await cell.getAttribute('aria-expanded')) !== 'true') await cell.click();
  await strip.waitFor();
  const open = async (name) => {
    await strip.getByRole('button', { name: 'New tab', exact: true }).click();
    await page.locator('.new-tab .new-tab-row', { has: page.locator('.new-tab-label', { hasText: /^Media$/ }) }).click();
    await page.locator('.media-list .new-tab-row', { hasText: name }).click();
  };

  // ---- its first lines, and where in the file that is
  await open('server.log');
  await page.locator('.long-text-block').first().waitFor();
  const start = await until((seen) => seen.top === 0 && seen.bottom > 5, 'the first line stands at the top');
  assert.match(start.foot, /^[\d.]+ (KB|MB) of [\d.]+ MB$/);
  await shot('1-start');

  // ---- the wheel: as many lines further as it turned, none missing, none twice
  await page.locator('.long-text-scroll').hover();
  let at = start;
  for (let turn = 1; turn <= 60; turn++) {
    await page.mouse.wheel(0, 600);
    const goal = Math.round((turn * 600) / start.line);
    at = await until((seen) => seen.top !== null && seen.bottom !== null && Math.abs(seen.top - goal) <= 2, `turn ${turn} stands at line ${goal}`);
    assert.equal(at.gap, -1, `turn ${turn}: the lines follow on each other`);
    assert.equal(at.broken, false, `turn ${turn}: no letter is cut`);
    assert.ok(at.blocks <= 24, `turn ${turn}: ${at.blocks} blocks on the page`);
  }
  await shot('2-scrolled');

  // ---- its end and its start, by button and by key
  const foot = page.locator('.long-text .pane-foot');
  const wholeOf = (text) => text.split(' of ')[1];
  await foot.getByRole('button', { name: 'End', exact: true }).click();
  const end = await until((seen) => seen.bottom === LINES - 1 || seen.bottom === LINES - 2, 'the last line stands at the bottom');
  assert.equal(end.last, LINES - 1);
  assert.equal(end.foot, `${wholeOf(end.foot)} of ${wholeOf(end.foot)}`, 'all of it');
  await shot('3-end');
  await page.locator('.long-text-scroll').hover();
  await page.mouse.wheel(0, -3000);
  const up = await until((seen) => seen.bottom !== null && Math.abs(LINES - seen.bottom - 3000 / start.line) <= 3, 'up from the end');
  assert.equal(up.gap, -1);
  await foot.getByRole('button', { name: 'Start', exact: true }).click();
  await until((seen) => seen.top === 0 && seen.scrollTop === 0, 'Start');
  await page.locator('.long-text-scroll').focus();
  await page.keyboard.press('End');
  await until((seen) => seen.last === LINES - 1 && seen.bottom >= LINES - 2, 'the key End');
  await page.keyboard.press('Home');
  await until((seen) => seen.top === 0 && seen.scrollTop === 0, 'the key Home');

  // ---- the scroll bar pulled to the middle: that part of the file
  await page.evaluate(() => { const scroller = document.querySelector('.long-text-scroll'); scroller.scrollTop = scroller.scrollHeight / 2; });
  const middle = await until((seen) => seen.top !== null && Math.abs(seen.top / LINES - 0.5) < 0.05, 'the middle');
  assert.equal(middle.gap, -1);

  // ---- a narrower window: other line breaks, the same place
  await size(760, 800);
  const narrow = await until((seen) => seen.top !== null && Math.abs(seen.top - middle.top) <= 3, `narrow, still at line ${middle.top}`);
  assert.equal(narrow.gap, -1);
  const wide = await page.evaluate(() => { const scroller = document.querySelector('.long-text-scroll'); return scroller.scrollWidth - scroller.clientWidth; });
  assert.ok(wide <= 0, `no line runs out of the pane (${wide} px)`);
  await shot('4-narrow');
  await size(1280, 800);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('5-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- a file that only calls itself text
  await open('not-really.txt');
  await page.locator('.pane-note', { hasText: 'This file is not text.' }).waitFor();
  await shot('6-no-text');
  assert.deepEqual(errors, []);
});
