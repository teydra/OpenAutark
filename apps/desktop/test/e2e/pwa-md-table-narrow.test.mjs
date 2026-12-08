// A Markdown table in a chat message at 360 px in the phone-width PWA (Stanislaus's S23, 08.12.2026 21:49: "The letters
// are very weird"): a 3-column table whose last column holds a long sentence kept that column one or two letters wide
// for a whole screen. Every column keeps a readable width, a word is never split, and a wider table scrolls sideways
// inside the message – the page itself does not.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// WORKFORCE_SHOTS=<folder> keeps the screenshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ask, ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.WORKFORCE_SHOTS;
const TABLE = [
  'Three open points:',
  '',
  '| Problem | Owner | Task |',
  '|---|---|---|',
  '| Answer after "Allow once" never posts | Felix | 3.4.25: the approval-woken turn keeps its closing words in the run log instead of the chat |',
  '| Permission asks show raw shell | Felix | 3.4.26: one plain sentence, the command itself goes behind "Details". |',
  '| Big phone files show a bare icon | Felix | 23.4.24 |',
].join('\n');

test('a Markdown table in a message stays readable at 360 px', { timeout: 180_000, skip: !channel }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const owner = runtime.client;
  const manager = (await owner.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await owner.call('chats.create', { title: 'Table check', agentIds: [manager.id] });
  await owner.call('events.subscribe', { topics: [`chat:${chat.id}`] });
  const { message: reply } = await ask(owner, chat.id, manager.id, TABLE, { timeoutMs: 60_000 }); // the fake engine echoes it

  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  await page.goto(ownPageUrl(runtime));
  await page.locator('.mobile-shell').waitFor();
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const table = page.locator(`article.message.agent[data-message-id="${reply.id}"] .md table`);
  await table.waitFor({ timeout: 30_000 });
  await table.scrollIntoViewIfNeeded();

  const seen = await table.evaluate((el) => {
    const cells = [...el.querySelectorAll('th, td')].map((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      return { text: cell.textContent.trim().slice(0, 24), width: Math.round(cell.getBoundingClientRect().width), lines, words: cell.textContent.trim().split(/\s+/).length };
    });
    return { cells, page: document.scrollingElement.scrollWidth - innerWidth };
  });
  if (shots) await page.screenshot({ path: path.join(shots, 'md-table-360.png') });

  const narrow = seen.cells.filter((cell) => cell.width < 64);
  assert.deepEqual(narrow, [], 'every column is at least 64 px wide');
  const split = seen.cells.filter((cell) => cell.lines > cell.words);
  assert.deepEqual(split, [], 'a cell has no more lines than words: no word is split letter by letter');
  assert.ok(seen.page <= 1, `the page does not scroll sideways (${seen.page}px); a wider table scrolls inside the message`);
});

