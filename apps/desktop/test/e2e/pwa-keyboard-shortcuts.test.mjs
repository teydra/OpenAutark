// The command palette's "Keyboard shortcuts" in a real page: it opens a read-only list of what is registered here,
// Escape closes it with the keyboard back where it was, and the phone layout does not offer it.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// WORKFORCE_SHOTS=<folder> keeps the screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.WORKFORCE_SHOTS;
const mac = process.platform === 'darwin';

test('the palette opens the list of keyboard shortcuts, and Escape gives the keyboard back', { timeout: 180_000, skip: !channel }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const owner = runtime.client;
  const manager = (await owner.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await owner.call('chats.create', { title: 'Shortcut check', agentIds: [manager.id] });

  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, colorScheme: 'dark' });
  await page.goto(ownPageUrl(runtime));
  await page.locator('.app-frame').waitFor();
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const field = page.locator('.composer textarea');
  await field.click();
  await page.keyboard.type('half a sentence');

  await page.keyboard.press('ControlOrMeta+k');
  const newChat = page.locator('.palette-row', { hasText: 'New chat' });
  await page.locator('.palette-row', { hasText: 'Feedback' }).waitFor();
  assert.equal(await newChat.count(), 0);
  await page.locator('.palette-input').fill('shortcut');
  const entry = page.locator('.palette-row', { hasText: 'Keyboard shortcuts' });
  await entry.waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'after-palette.png') });
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await dialog.waitFor();
  const rows = Object.fromEntries(await dialog.locator('.shortcut-row').evaluateAll((all) => all.map((row) => [row.querySelector('dt').textContent, row.querySelector('dd').textContent])));
  // a web page: no text size, feedback key or system-wide keys
  assert.deepEqual(rows, {
    'Search and commands': mac ? '⌘K' : 'Ctrl+K',
    'Open or close Settings': mac ? '⌘,' : 'Ctrl+,',
    'Show or hide sidebar': mac ? '⌘B' : 'Ctrl+B',
    'Send': 'Enter',
    'New line': mac ? '⇧Enter' : 'Shift+Enter',
  });
  if (shots) await page.screenshot({ path: path.join(shots, 'after-list.png') });

  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  // asserted at the end, so a lost focus leaves the rest checked
  const focused = await page.evaluate(() => `${document.activeElement?.tagName.toLowerCase()}.${document.activeElement?.className}`);
  const held = await field.evaluate((el) => el === document.activeElement);
  assert.equal(await field.inputValue(), 'half a sentence');

  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('.mobile-shell').waitFor();
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('.palette-row', { hasText: 'Feedback' }).waitFor(); // no query: every action is listed
  assert.equal(await entry.count(), 0, 'the phone layout does not offer it');
  assert.equal(await newChat.count(), 0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/chats'; });
  await page.locator('.mobile-shell .chat-list .chat-rows').first().waitFor();
  assert.equal(await page.locator('.mobile-shell').getByRole('button', { name: 'New chat', exact: true }).count(), 1);
  assert.equal(held, true, `the keyboard is back in the message field (after Escape it was in ${focused})`);
});
