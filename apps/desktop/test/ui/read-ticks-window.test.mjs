// Electron window check of the ticks under the person's own lines (2.1.34, 19.12.2026): "delivered" (two thin ticks) and "read" (two
// bold ticks – the agent had the line in a model call) must be clearly different on a phone, light and dark, and the PC's look stays.
// Real runtime, demo engine: a line the agent answers ends up read by the turn that had it; a quiet line written after it (silent: it
// wakes nobody, so no model call has it) stays delivered. Both stand in one frame at 390 px; the window really is that wide.
// What the phone APP's own store cannot know – an agent's cursor – reaches it as `seen` of sync.receipts (unit tests
// line-receipts-seen.test.ts, receipts.test.ts); here the window draws what it is given.
// Numbers: the ink of each pair on the ground it is drawn on must hold 4.5:1 (WCAG AA), and the pairs part by weight and size, not by
// colour alone. Photos (SCREENSHOTS=<dir>) at 390 px, light and dark, and a close-up of both rows.
// Run: npm run build && node --test test/ui/read-ticks-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.
// Owns: this check. Never: a real phone, a real model call.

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

test('on a phone the read ticks and the delivered ticks differ in weight, size and ink; the PC look stays', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-ticks-'));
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
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows().find((entry) => entry.isVisible()) ?? BrowserWindow.getAllWindows()[0];
    if (win.isMaximized()) win.unmaximize();
    win.setMinimumSize(320, 480);
    win.setContentSize(w, h);
  }, [width, height]);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await size(390, 844);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Ticks', agentIds: [manager.id] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Please confirm with OK.' });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);

  const lines = page.locator('article.message.human');
  await lines.first().waitFor({ timeout: 30_000 });
  assert.ok(await page.evaluate(() => window.innerWidth) <= 400, 'the window really is phone wide');
  await page.locator('.mobile-shell').waitFor({ timeout: 15_000 });
  // The demo engine answers the line: that turn had it in its call, so its ticks turn bold – through the real cursor and receipts.
  await lines.nth(0).locator('.receipt.seen').waitFor({ timeout: 60_000 });
  // A quiet line wakes nobody: no call has it, it stays delivered while the first one stays read.
  await rpc.call('messages.send', { conversationId: chat.id, body: 'A quiet note after it.', silent: true });
  await lines.nth(1).locator('.receipt.delivered').waitFor({ timeout: 30_000 });
  assert.equal(await lines.nth(0).locator('.receipt.seen').count(), 1, 'the first line is still read');
  assert.equal(await lines.nth(1).locator('.receipt.seen').count(), 0, 'a line no call has had is not read');

  /** The ticks' own numbers as the page draws them: ink, ground (the first opaque one up the tree), weight and size. */
  const measure = (line) => line.locator('.receipt').evaluate((mark) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const rgba = (css) => { context.clearRect(0, 0, 1, 1); context.fillStyle = css; context.fillRect(0, 0, 1, 1); const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data; return { r, g, b, a: a / 255 }; };
    let ground = null;
    for (let node = mark; node && !ground; node = node.parentElement) { const colour = rgba(getComputedStyle(node).backgroundColor); if (colour.a === 1) ground = colour; }
    ground ??= { r: 255, g: 255, b: 255, a: 1 };
    const lum = ({ r, g, b }) => { const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
    const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const ink = rgba(getComputedStyle(mark).color);
    const svg = mark.querySelector('svg');
    const box = svg.getBoundingClientRect();
    return {
      state: [...mark.classList].filter((name) => name !== 'receipt').join(' '),
      contrast: Math.round(ratio(ink, ground) * 100) / 100,
      stroke: Number.parseFloat(getComputedStyle(svg).strokeWidth), // in the viewBox's units
      // px on screen: the viewBox (20 x 16) is fitted into the box
      drawn: Math.round(Number.parseFloat(getComputedStyle(svg).strokeWidth) * Math.min(box.width / 20, box.height / 16) * 100) / 100,
      width: Math.round(box.width * 10) / 10, height: Math.round(box.height * 10) / 10,
      pill: rgba(getComputedStyle(mark).backgroundColor).a === 1,
    };
  });

  const seenNumbers = {};
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    const read = await measure(lines.nth(0));
    const delivered = await measure(lines.nth(1));
    seenNumbers[scheme] = { read, delivered };
    assert.equal(read.state, 'seen');
    assert.equal(delivered.state, 'delivered');
    assert.ok(read.contrast >= 4.5 && delivered.contrast >= 4.5, `both pairs are readable on their ground in ${scheme}: read ${read.contrast}:1, delivered ${delivered.contrast}:1`);
    assert.ok(read.drawn >= delivered.drawn * 2, `the read pair is at least twice as heavy as the delivered one on screen (${read.drawn}px against ${delivered.drawn}px)`);
    assert.ok(read.width > delivered.width && read.height > delivered.height, 'and larger');
    assert.ok(read.pill && !delivered.pill, 'the read pair stands on the own bubble\'s grey, the delivered one on the page');
    assert.ok(read.contrast > delivered.contrast, 'and its ink is stronger');
    await shot(`ticks-phone-${scheme}`);
    await page.locator('.message-column').screenshot({ path: path.join(shots, `ticks-phone-rows-${scheme}.png`) }).catch(() => undefined);
  }
  console.log(JSON.stringify(seenNumbers));

  // The PC keeps its look: thin 1.6 and bold 2.8, no ground, the same size; only the phone's rules are scoped to the phone frame.
  await size(1280, 860);
  await page.waitForFunction(() => !document.querySelector('.mobile-shell'), undefined, { timeout: 15_000 }).catch(async () => { await page.reload(); await page.waitForSelector('.shell', { timeout: 60_000 }); });
  await lines.first().waitFor({ timeout: 30_000 });
  await page.emulateMedia({ colorScheme: 'light' });
  const pcRead = await measure(lines.nth(0));
  const pcDelivered = await measure(lines.nth(1));
  assert.deepEqual([pcRead.stroke, pcDelivered.stroke], [2.8, 1.6], 'the PC\'s strokes are what they were');
  assert.deepEqual([pcRead.pill, pcDelivered.pill], [false, false], 'no ground on the PC');
  assert.deepEqual([pcRead.width, pcRead.height, pcDelivered.width, pcDelivered.height], [17, 13, 17, 13], 'and the size');
  await shot('ticks-pc-light');

  // CEO 25.12.2026 (26.1.15): read as soon as a model call had the line, not when the turn ends. This turn never ends (its tool hangs):
  // the line that woke the agent turns bold while it works. One written meanwhile waits for the next model call, and none comes while the
  // tool hangs, so it stays delivered (that it turns bold with that call: test/unit/agents/had-line.test.ts).
  const answers = async () => (await rpc.call('messages.list', { conversationId: chat.id, limit: 100 })).filter((line) => line.authorId === manager.id && line.kind === 'text').length;
  const before = await answers();
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Start the long job. [[hang:Bash {"command":"long job"}]]' });
  await lines.nth(2).locator('.receipt.seen').waitFor({ timeout: 30_000 });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'And make it blue.' });
  await lines.nth(3).locator('.receipt.delivered').waitFor({ timeout: 30_000 });
  assert.equal(await lines.nth(2).locator('.receipt.seen').count(), 1, 'the line the turn began with stays read');
  assert.equal(await answers(), before, 'the turn is still at work: nothing was answered yet');
  await shot('ticks-pc-while-working');
  assert.deepEqual(errors.filter((message) => !/Autofill|favicon/.test(message)), [], 'no errors in the window');
});
