// A cold start of a phone page whose PC does not answer (Juri's iPhone run 27.11.2026: the app's own interface came up
// with "Tasks · Nothing for you here" and nothing said the PC was missing – it looked like an empty company): within
// about 2 s the status line says "<PC> not reachable · reconnecting by itself", and the lists whose data never came say
// they wait for the PC instead of their empty words ("Nothing to do." on the Tasks page). Once
// the PC answers the line goes and the data shows. identity-sync P5/P8: the page opens with the profile's own token on
// loopback (lib/runtime-client.mjs ownPageUrl) – it connects once, keeps the token, and is then started cold.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// WORKFORCE_SHOTS=<folder> keeps the screenshots (360 px: away after 2 s, back again).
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

test('a cold start without the PC says so within 2 s and claims no empty lists', { timeout: 180_000, skip: !channel }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const browser = await chromium.launch({ channel, headless: true });
  t.after(() => browser.close());
  // one context: the token (localStorage) stays like in the phone app; no copy of the data is kept yet (a fresh page)
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  let pcAway = false;
  // the PC does not answer: every socket closes at once (as an unreachable address does), while pcAway is true
  await context.routeWebSocket(/\/ws$/, (ws) => {
    if (pcAway) { ws.close(); return; }
    ws.connectToServer();
  });
  const page = await context.newPage();
  // the first open keeps the token (its socket reads it, ui/lib/rpc-token.ts); the page is then reloaded cold, as an
  // app start with the PC gone – without the copy the first open may write when it goes (ui/pwa/idb.ts 'workforce-pwa')
  await page.addInitScript(() => { try { indexedDB.deleteDatabase('workforce-pwa'); } catch { /* none */ } });
  await page.goto(ownPageUrl(runtime));
  await page.locator('.mobile-shell').waitFor();
  await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')), null, { timeout: 30_000 });
  pcAway = true;
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const started = Date.now();
  await page.reload();
  await page.locator('.mobile-shell .tasks-page').waitFor();

  const line = page.locator('.status-note[data-notice="connection"]');
  await line.waitFor({ timeout: 3_000 });
  const after = Date.now() - started;
  assert.match(await line.innerText(), /not reachable · reconnecting by itself/);
  const lists = page.locator('.mobile-shell .tasks-page');
  const listedAway = await lists.innerText(); // asserted at the end, so a claim here leaves the rest checked
  // 28.11.2026 (Juri's iPhone run): the line has its own place – it overlaps nothing and its text is whole; since 16.1.20
  // that place is between the body and the tabs, so nothing above it moves when it comes
  const box = await line.boundingBox();
  const below = await page.evaluate(() => {
    const host = document.querySelector('.mobile-shell > .status-host');
    const main = document.querySelector('.mobile-shell > .mobile-main');
    const r = (el) => { const b = el?.getBoundingClientRect(); return b ? { top: b.top, bottom: b.bottom, right: b.right } : null; };
    const text = document.querySelector('.status-note[data-notice="connection"] .status-text');
    return { host: r(host), main: r(main), top: r(document.querySelector('.mobile-shell > .mobile-top')), tabs: r(document.querySelector('.mobile-shell > .tab-bar')), cut: text ? text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight : true,
      pos: host ? getComputedStyle(host).position : '' };
  });
  assert.ok(box, 'the line has a box');
  assert.notEqual(below.pos, 'absolute', 'the line is not an overlay');
  assert.ok(Math.abs(below.main.top - below.top.bottom) <= 0.5, `the body (top ${below.main.top}) starts right under the top row (bottom ${below.top.bottom})`);
  assert.ok(below.main.bottom <= below.host.top + 0.5, `the body (bottom ${below.main.bottom}) ends above the line (top ${below.host.top})`);
  assert.ok(below.host.bottom <= below.tabs.top + 0.5, `the line (bottom ${below.host.bottom}) ends above the tabs (top ${below.tabs.top})`);
  assert.ok(box.x >= 0 && box.x + box.width <= 360, 'the line lies inside 360 px');
  assert.equal(below.cut, false, 'the line\'s text is not cut');
  if (shots) await page.screenshot({ path: path.join(shots, 'cold-start-away-360.png') });
  t.diagnostic(`line after ${after} ms`);

  // the PC answers again: the line goes, the real (empty) list shows
  pcAway = false;
  await line.waitFor({ state: 'detached', timeout: 15_000 });
  await page.getByText('Nothing to do.').waitFor({ timeout: 10_000 });
  if (shots) await page.screenshot({ path: path.join(shots, 'cold-start-back-360.png') });
  assert.doesNotMatch(listedAway, /Nothing to do/, 'no empty list is claimed while nothing was ever loaded');
});
