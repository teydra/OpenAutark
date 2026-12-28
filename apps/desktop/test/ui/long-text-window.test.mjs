// Owns: the real-window check of a long text file in the Media tab (the owner, 25.12.2026: no more "too large to show
// here"): a log of 8 MB shows its first lines, scrolls line by line under the wheel without a jump or a gap, goes to its
// end and back with the buttons and the keys, lands where a quickly pulled scroll bar was let go, keeps its place when the
// pane gets narrower or its lines get lower near the end, and only a few blocks stand on the page. A file that only calls
// itself text says so; a text whose name and type say nothing, and one inside a zip, open the same way. A web page of 10 MB
// stands as its page with every picture; of a table with half a million cells the start stands, with how much that is. At a
// phone's width a finger's swing runs through the text without a gap or a step back, and the page fits.
// Shots: 1-start, 2-scrolled, 3-end, 4-narrow, 5-dark, 6-no-text, 7-unnamed, 8-in-a-zip, 9-phone, 10-page, 11-page-dark, 12-table, 12b-table-text, 13-phone-page, 14-phone-table.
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
import { zip } from '../unit/files/office-fixture.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const LINES = 130_000;
/** About 65 bytes a line, with letters of two and three bytes, so that pieces of 1 MiB end inside some of them. */
const log = Array.from({ length: LINES }, (_, nr) => `${String(nr).padStart(7, '0')} Grüße aus Wien – 5 € für jede gefundene Lücke, ok\n`).join('');

/** A picture of 320 × 240 inside the page's code, uncompressed: about 300 KB of it. */
function picture(nr) {
  const bytes = Buffer.alloc(54 + 320 * 240 * 3, 200).fill(0, 0, 54);
  bytes.write('BM');
  for (const [at, value] of [[2, bytes.length], [10, 54], [14, 40], [18, 320], [22, 240], [26, 1 + (24 << 16)]]) bytes.writeUInt32LE(value, at);
  for (let at = 54; at < bytes.length; at += 3) bytes[at] = (at * (nr + 1)) >> 8;
  return `data:image/bmp;base64,${bytes.toString('base64')}`;
}
const PICTURES = 35;
const REPORT = `<!doctype html><html><head><meta charset="utf-8"><title>Report</title><style>body{font:16px sans-serif;margin:32px}img{display:block}</style></head><body><h1>Grüße aus Wien</h1>`
  + `${Array.from({ length: PICTURES }, (_, nr) => `<p>Picture ${nr + 1}</p><img alt="${nr + 1}" src="${picture(nr)}">`).join('')}<p id="end">The last words.</p><script>document.body.textContent = 'SCRIPT RAN'</script></body></html>`;
const ROWS = 90_000;
const TABLE = `<!doctype html><title>Table</title><style>td{padding:2px 12px}</style><table>${Array.from({ length: ROWS }, (_, nr) => `<tr id="r${nr}"><td>${nr}</td><td>Grüße</td><td>5 €</td><td>ok</td><td>${nr * 7}</td></tr>`).join('\n')}</table>`;

/** What the page shows, in its own words: the number of the line at the view's top and bottom, and whether the drawn lines follow on each other. */
function look() {
  const scroller = document.querySelector('.long-text-scroll');
  const box = scroller.getBoundingClientRect();
  const lineAt = (y) => {
    const range = document.caretRangeFromPoint(box.left + 24, y);
    if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return null;
    const text = range.startContainer.data;
    const spot = Math.min(range.startOffset, text.length - 1); // below the last line the caret stands behind its line break
    return Number(text.slice(spot > 0 ? text.lastIndexOf('\n', spot - 1) + 1 : 0).slice(0, 7));
  };
  const blocks = [...document.querySelectorAll('.long-text-block')];
  const numbers = blocks.flatMap((block) => block.textContent.split('\n').filter(Boolean).map((line) => Number(line.slice(0, 7))));
  return {
    top: lineAt(box.top + 20), bottom: lineAt(box.bottom - 20), blocks: blocks.length, drawn: numbers.length,
    gap: numbers.findIndex((nr, index) => index > 0 && nr !== numbers[index - 1] + 1), first: numbers[0], last: numbers.at(-1),
    broken: blocks.some((block) => block.textContent.includes('\uFFFD')), foot: document.querySelector('.long-text .pane-foot-text').textContent,
    scrollTop: scroller.scrollTop, row: parseFloat(getComputedStyle(scroller.querySelector('.pane-media-text')).lineHeight),
    line: blocks.reduce((sum, block) => sum + block.getBoundingClientRect().height, 0) / numbers.length, // a line takes one row or, in a narrow pane, more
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

  /** Stores a file in pieces: one message takes 6 MB at most. */
  const store = async (uploadId, name, bytes) => {
    const piece = 2 * 1024 * 1024;
    for (let index = 0; index * piece < bytes.length; index++) {
      await rpc.call('files.uploadChunk', { uploadId, index, dataBase64: bytes.subarray(index * piece, (index + 1) * piece).toString('base64'),
        final: (index + 1) * piece >= bytes.length, name, mime: 'text/plain' });
    }
  };
  await store('up_longtextlog01', 'server.log', Buffer.from(log));
  await store('up_longtextbin01', 'not-really.txt', Buffer.alloc(3 * 1024 * 1024, 1));
  await store('up_longtextold01', 'old journal', Buffer.from(log.replaceAll('€', 'Euro').replaceAll('–', '-'), 'latin1')); // no ending, and no UTF-8: stored without a type
  await store('up_longtextpage1', 'report.html', Buffer.from(REPORT));
  await store('up_longtextpage2', 'table.html', Buffer.from(TABLE));
  await store('up_longtextzip01', 'delivery.zip', zip([{ name: 'server.log', data: log }]));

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
  assert.match(start.foot, /^[\d.]+ (B|KB|MB) of [\d.]+ MB$/);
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

  // ---- pulled on while a place on the way is still being read: where it was let go
  await page.evaluate(async () => {
    const scroller = document.querySelector('.long-text-scroll');
    for (const part of [0.2, 0.35, 0.6, 0.75]) {
      scroller.scrollTop = scroller.scrollHeight * part;
      await new Promise((done) => requestAnimationFrame(done));
    }
  });
  const pulled = await until((seen) => seen.top !== null && Math.abs(seen.top / LINES - 0.75) < 0.05, 'three quarters');
  assert.equal(pulled.gap, -1);

  // ---- a narrower window: other line breaks, the same place
  await size(760, 800);
  const narrow = await until((seen) => seen.top !== null && Math.abs(seen.top - pulled.top) <= 3, `narrow, still at line ${pulled.top}`);
  assert.equal(narrow.gap, -1);
  const wide = await page.evaluate(() => { const scroller = document.querySelector('.long-text-scroll'); return scroller.scrollWidth - scroller.clientWidth; });
  assert.ok(wide <= 0, `no line runs out of the pane (${wide} px)`);
  await shot('4-narrow');
  await size(1280, 800);

  // ---- near the end the lines get lower: the page ends above where the view stood, and the same line stays at the top
  const higher = await page.addStyleTag({ content: '.long-text .pane-media-text { line-height: 60px !important; }' });
  await foot.getByRole('button', { name: 'End', exact: true }).click();
  await until((seen) => seen.row === 60 && seen.last === LINES - 1 && seen.bottom >= LINES - 2, 'high lines, the end');
  await page.locator('.long-text-scroll').hover();
  await page.mouse.wheel(0, -3000);
  const high = await until((seen) => seen.bottom !== null && Math.abs(LINES - seen.bottom - 3000 / seen.line) <= 2, 'high lines, up from the end');
  await higher.evaluate((style) => style.remove());
  const low = await until((seen) => seen.row < 60 && seen.top !== null && Math.abs(seen.top - high.top) <= 2, `low lines, still at line ${high.top}`);
  assert.equal(low.gap, -1);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('5-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- a file that only calls itself text
  await open('not-really.txt');
  await page.locator('.b-media-note', { hasText: 'This file is not text.' }).waitFor();
  await shot('6-no-text');

  // ---- a text nothing names, and one inside a zip: from the first line to the last, too
  const toItsEnd = async (what) => {
    await page.locator('.long-text-block').first().waitFor();
    const first = await until((seen) => seen.top === 0 && seen.bottom > 5, `${what}: the first line stands at the top`);
    assert.equal(first.broken, false, `${what}: its letters are right`);
    assert.match(await page.locator('.long-text-block').first().textContent(), /^0000000 Grüße aus Wien/);
    await foot.getByRole('button', { name: 'End', exact: true }).click();
    const last = await until((seen) => seen.last === LINES - 1 && seen.bottom >= LINES - 2, `${what}: its last line`);
    assert.equal(last.gap, -1);
  };
  await open('old journal');
  await toItsEnd('a text nothing names');
  await shot('7-unnamed');
  await open('delivery.zip');
  await page.locator('.archive-row', { hasText: 'server.log' }).click();
  await toItsEnd('a text inside a zip');
  await shot('8-in-a-zip');

  // ---- a web page of 10 MB: the page itself to its last words and every picture in it; the line under it says only that its script did not run
  const frame = page.locator('iframe.pane-html');
  const inFrame = page.frameLocator('iframe.pane-html');
  await open('report.html');
  await inFrame.locator('#end').waitFor();
  assert.equal(await inFrame.locator('h1').textContent(), 'Grüße aus Wien');
  assert.equal(await inFrame.locator('#end').textContent(), 'The last words.', 'its script did not run');
  assert.deepEqual(await inFrame.locator('img').evaluateAll((all) => Promise.all(all.map(async (img) => { await img.decode(); return img.naturalWidth; }))), Array(PICTURES).fill(320));
  assert.equal(await frame.getAttribute('sandbox'), '', 'the same locked frame as for a short page');
  assert.match(await page.locator('.long-text .pane-foot-text').textContent(), /^[\d.]+ MB · Scripts don't run here$/, 'all of it stands there');
  assert.deepEqual(await page.locator('.long-text .pane-foot').getByRole('button').allTextContents(), ['Show as text']);
  assert.equal(await page.locator('.long-text-block').count(), 0, 'and none of its code');
  const fills = await page.evaluate(() => { const [box, view] = [document.querySelector('iframe.pane-html'), document.querySelector('.pane-media')].map((el) => el.getBoundingClientRect()); return { wide: view.width - box.width, high: box.height / view.height }; });
  assert.ok(Math.abs(fills.wide) <= 2 && fills.high > 0.7, `it fills the pane (${JSON.stringify(fills)})`);
  await shot('10-page');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('11-page-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- a page with more in it than one frame can draw: its start, cut between two cells, and how much of the file that is
  await open('table.html');
  await inFrame.locator('#r1000').waitFor({ state: 'attached' });
  assert.match(await page.locator('.long-text .pane-foot-text').textContent(), /^The first [\d.]+ MB of [\d.]+ MB$/);
  // row 1000 stands long before the last one on a busy machine: count once no more rows come in
  const allRows = async () => {
    let seen = -1;
    for (let i = 0; i < 30; i++) {
      const now = await inFrame.locator('tr').count();
      if (now === seen) return now;
      seen = now;
      await page.waitForTimeout(1000);
    }
    return seen;
  };
  const rows = await allRows();
  assert.ok(rows > 20_000 && rows < ROWS, `${rows} of ${ROWS} rows`);
  assert.equal(await inFrame.locator('#r1000').textContent(), '1000Grüße5 €ok7000');
  await shot('12-table');
  // the rest of it is one press away, as text, which has no limit – and the page is there again as it was
  await page.locator('.long-text .pane-foot').getByRole('button', { name: 'Show as text', exact: true }).click();
  await page.waitForFunction((last) => document.querySelector('.long-text-scroll')?.textContent.includes(`<tr id="r${last}">`), rows + 3);
  await page.locator('.long-text .pane-foot').getByRole('button', { name: 'End', exact: true }).click();
  await page.waitForFunction((last) => document.querySelector('.long-text-scroll')?.textContent.includes(`<tr id="r${last}">`), ROWS - 1);
  await shot('12b-table-text');
  await page.locator('.long-text .pane-foot').getByRole('button', { name: 'Show as page', exact: true }).click();
  await inFrame.locator('#r1000').waitFor({ state: 'attached' });
  assert.equal(await allRows(), rows);

  // ---- a phone: a finger's swing runs on by itself, and no frame of it shows a gap or a step back
  await strip.locator('.browser-strip-tab', { hasText: 'server.log' }).locator('.browser-strip-choose').click();
  await size(390, 844);
  await page.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).click();
  await page.locator('.phone-pane .long-text-block').first().waitFor();
  await until((seen) => seen.top === 0 && seen.bottom > 5, 'phone: the first line stands at the top');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await page.evaluate(`window.longTextLook = ${look}`);
  /** Swings by `px` (up the file when below zero) and gives back what stood there in each frame, until it lies still. */
  const swing = async (px) => {
    const frames = page.evaluate(async () => {
      const seen = [window.longTextLook()];
      for (let since = performance.now(); performance.now() - since < (seen.at(-1).scrollTop === seen[0].scrollTop ? 2000 : 500);) {
        await new Promise((done) => requestAnimationFrame(done));
        seen.push(window.longTextLook());
        if (seen.at(-1).scrollTop !== seen.at(-2).scrollTop) since = performance.now();
      }
      return seen;
    });
    // each event says when it happened, 12 ms apart: a busy machine that sends the last one late does not turn the swing into a finger that rests first (no run after it)
    const start = Date.now() / 1000;
    const touch = (type, y, step) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y, id: 1 }], timestamp: start + step * 0.012 });
    const from = 440 + px / 2;
    await touch('touchStart', from, 0);
    for (let step = 1; step <= 5; step++) { await touch('touchMove', from - (px * step) / 5, step); await page.waitForTimeout(12); }
    await touch('touchEnd', 0, 6);
    return await frames;
  };
  const swings = async (px, times, what) => {
    const way = [];
    let cameIn = 0;
    for (let nr = 1; nr <= times; nr++) {
      const frames = await swing(px);
      cameIn += frames.filter((seen, index) => index > 0 && (px > 0 ? seen.last > frames[index - 1].last : seen.first < frames[index - 1].first)).length;
      for (const [index, seen] of frames.entries()) {
        const where = `${what}, swing ${nr}, frame ${index} of ${frames.length}: ${JSON.stringify([frames[index - 1], seen])}`;
        assert.ok(seen.top !== null && seen.bottom !== null && seen.gap === -1, `a gap: ${where}`);
        assert.ok(index === 0 || (px > 0 ? seen.top >= frames[index - 1].top : seen.top <= frames[index - 1].top), `a step back: ${where}`);
      }
      way.push(Math.abs(frames.at(-1).top - frames[0].top) * frames[0].line);
    }
    t.diagnostic(`${what}: ${way.map((far) => Math.round(far)).join(', ')} px; ${cameIn} times new text came in on the way`);
    assert.ok(cameIn > 0, `${what}: new text came in while it ran`);
    assert.ok(Math.min(...way) > Math.abs(px) * 1.2, `${what}: each swing ran on after the finger left (${way.map(Math.round).join(', ')} px)`);
  };
  await swings(550, 8, 'phone, down');
  await swings(-550, 8, 'phone, back up');
  await shot('9-phone');
  await foot.getByRole('button', { name: 'End', exact: true }).click();
  await until((seen) => seen.last === LINES - 1 && seen.bottom >= LINES - 2, 'phone: the end');
  await swings(-550, 8, 'phone, up from the end'); // this text comes in above the view, with heights nobody knew
  const room = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, foot: document.querySelector('.long-text .pane-foot').getBoundingClientRect().bottom - innerHeight }));
  assert.ok(room.over <= 1 && room.foot <= 0, `phone: all of it fits the screen (${JSON.stringify(room)})`);

  // ---- the web page there
  await size(1280, 800);
  await strip.locator('.browser-strip-tab', { hasText: 'report.html' }).locator('.browser-strip-choose').click();
  await size(390, 844);
  if (!await page.locator('.phone-pane').isVisible()) await page.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).click();
  await page.frameLocator('.phone-pane iframe.pane-html').locator('#end').waitFor();
  const small = await page.locator('.phone-pane iframe.pane-html').boundingBox();
  assert.ok(small.x >= 0 && small.x + small.width <= 391 && small.width > 380 && small.height > 500, `the page fits the phone (${JSON.stringify(small)})`);
  await shot('13-phone-page');
  await size(1280, 800);
  await strip.locator('.browser-strip-tab', { hasText: 'table.html' }).locator('.browser-strip-choose').click();
  await size(390, 844);
  if (!await page.locator('.phone-pane').isVisible()) await page.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).click();
  await page.locator('.phone-pane .long-text .pane-foot').getByRole('button', { name: 'Show as text', exact: true }).click();
  await page.locator('.phone-pane .long-text-block').first().waitFor();
  await page.waitForFunction(() => / of [\d.]+ MB$/.test(document.querySelector('.phone-pane .pane-foot-text')?.textContent ?? ''));
  const line = await page.evaluate(() => { const foot = document.querySelector('.phone-pane .long-text .pane-foot'); return { over: foot.scrollWidth - foot.clientWidth, cut: [...foot.querySelectorAll('.pane-foot-text')].map((el) => el.scrollWidth - el.clientWidth), right: Math.max(...[...foot.children].map((el) => el.getBoundingClientRect().right)) }; });
  await shot('14-phone-table');
  assert.ok(line.over <= 0 && line.right <= 390, `phone: the line holds its buttons (${JSON.stringify(line)})`);
  t.diagnostic(`phone: the line under the text ${JSON.stringify(line)}`);
  assert.deepEqual(errors, []);
});
