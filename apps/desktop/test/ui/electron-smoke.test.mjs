// Electron window smoke test (real main + preload + utility-process runtime + built UI) with the
// deterministic demo engine in an isolated test profile – nothing touches the person's data.
// Checks: the window boots (a fresh profile starts on the first-run layer), the runtime connects over the
// MessagePort, onboarding is finished the simple way (onboarding.start over RPC – first-run-window.test.mjs clicks
// through the cards), the Manager's chat answers a message, Shift+Enter makes a newline in the composer without
// sending, a chat message's text can be selected and copied (read back from Electron's clipboard), no renderer
// errors; saves screenshots (light, dark,
// 640×480) for review.
// Run: npm run test:ui   (SCREENSHOTS=<dir> keeps the screenshots)

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('desktop window boots, connects and chats with the demo engine', { timeout: 180_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-ui-'));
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

  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); win.center(); });
  await page.locator('.first-run-view').waitFor({ timeout: 20_000 }); // a fresh profile starts on the first-run tour
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(shots, 'first-run-light.png') });

  // Finish onboarding the simple way: the runtime's own onboarding.start (the Manager's first chat with the app's start
  // text), then open that chat – the layer goes away by itself once the settings say 'done'.
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  const { conversationId } = await rpc.call('onboarding.start');
  await page.locator('.first-run-view').waitFor({ state: 'detached', timeout: 20_000 });
  await page.evaluate((id) => { location.hash = `#/chat/${encodeURIComponent(id)}`; }, conversationId);

  // The Manager's chat answers through the runtime. Its first turn reads the start line too (F07: the person's line from
  // Start, delivered to nobody), so the demo engine echoes two lines – the start line's, then this message's – and a
  // regex text match reads the raw text, newline included.
  const composer = page.locator('textarea').first();
  await composer.waitFor({ state: 'visible', timeout: 20_000 });

  // Shift+Enter starts a new line in the composer and does not send (the default: Enter sends).
  await composer.fill('first line');
  await composer.press('Shift+Enter');
  await composer.pressSequentially('second line');
  assert.match(await composer.inputValue(), /first line\nsecond line/, 'Shift+Enter inserts a newline');
  await page.waitForTimeout(300);
  assert.equal(await composer.inputValue(), 'first line\nsecond line', 'Shift+Enter did not send (the composer still holds both lines)');
  assert.equal(await page.locator('.message.human', { hasText: 'second line' }).count(), 0, 'Shift+Enter did not send a message');
  await composer.fill('');

  await composer.fill('Hello from the smoke test');
  await page.locator('button.send-button').first().click();
  await page.getByText(/Echo: [^\n]*\n[^\n]*Hello from the smoke test/).first().waitFor({ timeout: 60_000 });

  // A chat message's text can be selected (.message is user-select: text) and copied to the clipboard.
  const message = page.locator('.message.human', { hasText: 'Hello from the smoke test' }).last();
  await message.waitFor({ state: 'visible', timeout: 20_000 });
  await app.evaluate(({ clipboard }) => clipboard.writeText('')); // empty first, so a copy must really write
  // Drag along the line of text itself, as a person does. The message's own box is wider than the right-hand bubble and
  // also holds the meta row, so its middle lies under the text and a drag there selects nothing.
  await message.scrollIntoViewIfNeeded();
  const textLine = () => message.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.data.includes('Hello from the smoke test')) node = walker.nextNode();
    const range = document.createRange();
    range.selectNodeContents(node);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, y: top + height / 2 };
  });
  // The echo may still move the list: drag only once the line has stood still for a moment.
  let line = await textLine();
  for (let previous = null; JSON.stringify(previous) !== JSON.stringify(line);) {
    await page.waitForTimeout(250);
    [previous, line] = [line, await textLine()];
  }
  await page.mouse.move(line.left + 1, line.y);
  await page.mouse.down();
  await page.mouse.move(line.right - 1, line.y, { steps: 8 });
  await page.mouse.up();
  const selected = await page.evaluate(() => window.getSelection().toString());
  assert.notEqual(selected, '', 'message text can be selected');
  assert.match(selected, /Hello from the smoke test/, 'the selection holds the message text');
  await page.keyboard.press('Control+C');
  await page.waitForTimeout(300);
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.match(copied, /Hello from the smoke test/, 'copy puts the selected text on the clipboard');
  await page.evaluate(() => window.getSelection().removeAllRanges()); // the screenshots below stay clean

  await page.screenshot({ path: path.join(shots, 'chat-light.png') });

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'chat-dark.png') });

  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(640, 480); });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(shots, 'chat-640x480.png') });

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
