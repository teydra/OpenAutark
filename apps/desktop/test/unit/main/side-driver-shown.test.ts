// 6A2 / 8-1.13 (person: "Es ist aber nicht in der Seitenleiste"): an agent's open in the person's browser says whether
// the person sees the tab now – a shown tab gets a short wait for its pane to place it, a background tab is told at once,
// and a browser without that check says nothing (shown left out).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';

const agent = { id: 'ag_ada', name: 'Ada' };

function setup(shownAfter: number | null) {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  pageHandlers(contents.debugger, { tree: checkoutTree() });
  contents.debugger.handlers['Page.navigate'] = (p) => { contents.url = p.url as string; return { frameId: 'main', loaderId: 'l1' }; };
  const browser = fakeBrowser({ 'web-1': contents }) as ReturnType<typeof fakeBrowser> & { sideShown?: (id: string) => boolean };
  const asked: number[] = [];
  const start = clock.now;
  if (shownAfter !== null) browser.sideShown = () => { asked.push(clock.now - start); return clock.now - start >= shownAfter; };
  browser.sideOpen = (url) => { browser.opened.push(url); return 'web-1'; };
  const driver = new SideDriver({ browser: () => browser, now: () => clock.now, sleep: async (ms) => { clock.now += ms; } });
  driver.tab('web-1', contents as never);
  return { driver, asked, clock, browser };
}

test('a shown open waits briefly for its pane and says shown: true', async () => {
  const { driver, asked } = setup(0);
  const before = asked.length;
  const out = await driver.call({ action: 'open', agent, url: 'https://shop.example/terms', show: true });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.shown, true);
  assert.ok(asked.length > before);
});

test('a background open the person does not see says shown: false at once, without waiting', async () => {
  const { driver, clock } = setup(Number.POSITIVE_INFINITY);
  const out = await driver.call({ action: 'open', agent, url: 'https://shop.example/terms', newTab: false });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.shown, false);
  const t = clock.now;
  const again = await driver.call({ action: 'open', agent, url: 'https://shop.example/terms', newTab: false });
  assert.equal(again.shown, false);
  assert.ok(clock.now - t < 1_500, 'no wait for a tab not meant to be shown');
});

test('a shown open whose pane never places it ends after about 1.5 s with shown: false', async () => {
  const { driver, asked } = setup(Number.POSITIVE_INFINITY);
  const out = await driver.call({ action: 'open', agent, url: 'https://shop.example/terms', show: true });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.shown, false);
  const waited = asked.at(-1)! - asked[0]!;
  assert.ok(asked.length >= 10 && asked.length <= 20, `polled while waiting (${asked.length})`);
  assert.ok(waited >= 1_400 && waited <= 1_600, `about 1.5 s (${waited})`);
});

test('a pane placed a moment later counts as shown', async () => {
  const { driver, browser } = setup(Number.POSITIVE_INFINITY);
  let asks = 0;
  browser.sideShown = () => { asks += 1; return asks >= 4; }; // the renderer places it on the fourth look (~300 ms)
  const out = await driver.call({ action: 'open', agent, url: 'https://shop.example/terms', show: true });
  assert.equal(out.shown, true);
  assert.equal(asks, 4);
});

test('without the check (an older browser surface) shown is left out', async () => {
  const { driver } = setup(null);
  const out = await driver.call({ action: 'open', agent, url: 'https://shop.example/terms', show: true });
  assert.equal(out.ok, true, out.error);
  assert.equal('shown' in out, false);
});
