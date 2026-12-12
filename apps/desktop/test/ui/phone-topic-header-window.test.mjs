// The chat header of a 1:1 with a topic on the phone page (the runtime's own UI in Chromium, fake engine, isolated profile).
// One "name · topic" line is cut inside the name on a narrow phone ("Man…"), so on the phone the topic is the title and
// the name is the line under it.
// Run: npm run build && node --test test/ui/phone-topic-header-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { ownPageUrl, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

const TOPIC = 'Tick test for the phone app';
const LONG_TOPIC = 'Tick test for the phone app and every other thing we want to check before release';
// The runtime's own page needs an installed Chrome or Edge (as secret-attachments-window.test.mjs opens it);
// AUTARK_TEST_CHROMIUM names another browser.
const executablePath = process.env.AUTARK_TEST_CHROMIUM;
const channel = executablePath ? undefined : process.env.WORKFORCE_PWA_CHANNEL || detectChannel();
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';

test('phone: the header of a chat with a topic shows the topic, at 270, 360 and 390 px', { timeout: 180_000 }, async (t) => {
  if (shots) await mkdir(shots, { recursive: true });
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const rpc = runtime.client;
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: TOPIC, agentIds: [manager.id] });
  const errors = [];
  /** The runtime's own page in a browser of its own: the phone's (touch) or the computer's. */
  const open = async (options) => {
    const browser = await chromium.launch({ executablePath, channel });
    t.after(() => browser.close());
    const page = await (await browser.newContext({ colorScheme: 'dark', ...options })).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(ownPageUrl(runtime));
    await page.locator('.shell, .mobile-shell').first().waitFor({ timeout: 30_000 });
    await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
    await page.locator('.chat-header .chat-title').waitFor({ timeout: 15_000 });
    return page;
  };
  const shot = async (page, name) => { await page.waitForTimeout(200); if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const page = await open({ viewport: { width: 270, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  /** What of the header's two lines is really to be seen: each line's text and the part of it that fits before the cut. */
  const header = (of = page) => of.locator('.chat-header .chat-head').evaluate((head) => {
    const seen = (el) => {
      const text = el?.textContent ?? '';
      const node = el?.firstChild;
      if (!node) return { text, shown: '' };
      const cut = el.scrollWidth > el.clientWidth;
      const limit = el.getBoundingClientRect().right - (cut ? parseFloat(getComputedStyle(el).fontSize) : -0.5); // room of the "…"
      const range = document.createRange();
      let end = 0;
      while (end < text.length) {
        range.setStart(node, 0);
        range.setEnd(node, end + 1);
        if (range.getBoundingClientRect().right > limit) break;
        end += 1;
      }
      return { text, shown: text.slice(0, end) };
    };
    return { title: seen(head.querySelector('.chat-title')), sub: seen(head.querySelector('.chat-resting')), page: document.scrollingElement.scrollWidth - innerWidth };
  });

  for (const width of [270, 360, 390]) {
    await page.setViewportSize({ width, height: 640 });
    await shot(page, `topic-header-${width}`);
    const now = await header();
    t.diagnostic(`${width}: ${JSON.stringify(now)}`);
    assert.ok(now.title.shown.includes('Tick t'), `${width} px: the topic is to be seen in the header (only "${now.title.shown}" of "${now.title.text}")`);
    assert.equal(now.title.text, TOPIC, `${width} px: the topic has the title line`);
    assert.equal(now.sub.text, manager.name, `${width} px: the name is the line under it`);
    assert.ok(now.page <= 1, `${width} px: the page does not scroll sideways (${now.page}px)`);
  }

  // a topic too long for the line is cut at its end; the name under it stays whole
  const long = await rpc.call('chats.create', { title: LONG_TOPIC, agentIds: [manager.id] });
  await page.setViewportSize({ width: 270, height: 640 });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, long.id);
  await page.waitForFunction((topic) => document.querySelector('.chat-header .chat-title')?.textContent === topic, LONG_TOPIC, { timeout: 15_000 });
  await shot(page, 'long-topic-header-270');
  const cut = await page.locator('.chat-header .chat-title').evaluate((el) => ({ over: el.scrollWidth > el.clientWidth, end: getComputedStyle(el).textOverflow }));
  assert.deepEqual(cut, { over: true, end: 'ellipsis' }, 'a long topic ends in "…"');
  const under = await header();
  assert.equal(under.sub.shown, manager.name, `the whole name is under a long topic (only "${under.sub.shown}")`);
  assert.ok(under.page <= 1, `a long topic does not scroll the page sideways (${under.page}px)`);

  // the computer's header is as before: one line "name · topic"
  const desktop = await open({ viewport: { width: 1280, height: 800 } });
  await shot(desktop, 'topic-header-desktop');
  assert.equal((await header(desktop)).title.text, `${manager.name} · ${TOPIC}`, 'desktop: unchanged');

  // a chat without a topic is as before on the phone: the name, the role under it
  await page.setViewportSize({ width: 360, height: 640 });
  const direct = await rpc.call('chats.direct', { memberId: manager.id });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, direct.id);
  await page.waitForFunction((name) => document.querySelector('.chat-header .chat-title')?.textContent === name, manager.name, { timeout: 15_000 });
  await shot(page, 'no-topic-header-360');
  assert.equal((await header()).sub.text, (manager.role ?? '').trim(), 'no topic: the role under the name');
  assert.deepEqual(errors, []);
});
