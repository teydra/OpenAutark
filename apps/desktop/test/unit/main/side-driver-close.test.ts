// 26.12.2026: an agent closes only its own tabs in the person's browser (side-driver/driver.ts): not the person's, not another
// agent's, not one the person took over or another agent works in – unless the person asked for that tab to be closed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';

const ada = { id: 'ag_ada', name: 'Ada' };
const bo = { id: 'ag_bo', name: 'Bo' };
const by = (agent: { id: string; name: string }) => ({ opener: { agentId: agent.id, agentName: agent.name } });

function setup(pages: Record<string, object>) {
  const clock = { now: 1_000_000 };
  const contents = new Map(Object.keys(pages).map((id) => {
    const page = new FakeContents(clock);
    pageHandlers(page.debugger, { tree: checkoutTree() });
    return [id, page] as const;
  }));
  const browser = fakeBrowser(Object.fromEntries(contents));
  browser.pages = browser.pages.map((page) => ({ ...page, ...pages[page.id] }));
  const driver = new SideDriver({ browser: () => browser, now: () => clock.now, sleep: async (ms) => { clock.now += ms; } });
  for (const [id, page] of contents) driver.tab(id, page as never);
  return { driver, browser, contents };
}
const open = (browser: { pages: Array<{ id: string }> }) => browser.pages.map((page) => page.id);

test('the list marks the own tabs; only those close, the others stay with a sentence why', async () => {
  const { driver, browser } = setup({ 'web-mine': by(ada), 'web-person': {}, 'web-bo': by(bo), 'web-taken': { ...by(ada), used: true } });
  const list = await driver.call({ action: 'tabs', agent: ada });
  assert.deepEqual(list.tabs!.filter((tab) => tab.mine).map((tab) => tab.id), ['web-mine']);

  const refused = async (tab: string) => (await driver.call({ action: 'close', agent: ada, tab })).error!;
  assert.match(await refused('web-person'), /person's\. It stays open/);
  assert.match(await refused('web-bo'), /Bo did/);
  assert.match(await refused('web-taken'), /person has used this tab/);
  assert.match(await refused('web-gone'), /no side-browser tab/);
  assert.deepEqual(open(browser), ['web-mine', 'web-person', 'web-bo', 'web-taken']);

  assert.equal((await driver.call({ action: 'close', agent: ada, tab: 'web-mine' })).ok, true);
  assert.equal((await driver.call({ action: 'close', agent: ada, tab: 'web-person', asked: true })).ok, true);
  assert.deepEqual(open(browser), ['web-bo', 'web-taken']);
});

test('a tab another agent works in is shared: its opener does not close it; a later session of the same agent closes its own', async () => {
  const { driver, browser } = setup({ 'web-shared': by(ada), 'web-own': by(ada) });
  assert.equal((await driver.call({ action: 'act', agent: bo, tab: 'web-shared', steps: [{ action: 'press', key: 'Tab' }] })).ok, true);
  assert.match((await driver.call({ action: 'close', agent: ada, tab: 'web-shared' })).error!, /Bo works in this tab too/);
  // another run of Ada (same agent id) has no memory of the first, the tab still is hers
  assert.equal((await driver.call({ action: 'close', agent: ada, tab: 'web-own' })).ok, true);
  assert.deepEqual(open(browser), ['web-shared']);
});

test('only reading a tab does not make it shared', async () => {
  const { driver, browser } = setup({ 'web-mine': by(ada) });
  await driver.call({ action: 'snapshot', agent: bo, tab: 'web-mine' });
  assert.equal((await driver.call({ action: 'close', agent: ada, tab: 'web-mine' })).ok, true);
  assert.deepEqual(open(browser), []);
});

test('the tab the person has in front of them stays unless they ask', async () => {
  const { driver, browser } = setup({ 'web-mine': by(ada) });
  Object.assign(browser, { sideShown: () => true });
  assert.match((await driver.call({ action: 'close', agent: ada, tab: 'web-mine' })).error!, /in front of them/);
  assert.equal((await driver.call({ action: 'close', agent: ada, tab: 'web-mine', asked: true })).ok, true);
  assert.deepEqual(open(browser), []);
});

test('a tab the person watches from their phone or another PC counts as in front of them when it is to close', async () => {
  const { driver, browser } = setup({ 'web-mine': by(ada) });
  Object.assign(browser, { sideShown: (_id: string, orWatched?: boolean) => Boolean(orWatched) }); // not painted here, only watched
  assert.match((await driver.call({ action: 'close', agent: ada, tab: 'web-mine' })).error!, /in front of them/);
  assert.equal((await driver.call({ action: 'close', agent: ada, tab: 'web-mine', asked: true })).ok, true);
});

test('a second agent in a tab ends its preview without marking it as the person\'s', async () => {
  const { driver, browser } = setup({ 'web-shared': by(ada) });
  const kept: unknown[] = [];
  Object.assign(browser, { sideKeep: (...args: unknown[]) => kept.push(args) });
  const press = { action: 'act' as const, tab: 'web-shared', steps: [{ action: 'press' as const, key: 'Tab' }] };
  await driver.call({ ...press, agent: ada });
  assert.deepEqual(kept, []);
  await driver.call({ ...press, agent: bo });
  assert.deepEqual(kept, [['web-shared', false]]);
});

test('open with newTab: false and no tab of its own leaves the tab the person looks at alone', async () => {
  const { driver, browser } = setup({ 'web-person': {} });
  const out = await driver.call({ action: 'open', agent: ada, url: 'https://shop.example/terms', newTab: false });
  assert.equal(out.ok, false); // the fake refuses a new tab: what counts is that one was asked for
  assert.deepEqual(browser.opened, ['https://shop.example/terms']);
});

test('an agent presses no shortcut of the browser itself; the keys of the page still go through', async () => {
  const { driver, contents } = setup({ 'web-mine': by(ada) });
  const press = (key: string) => driver.call({ action: 'act', agent: ada, tab: 'web-mine', steps: [{ action: 'press', key }] });
  const sent = () => contents.get('web-mine')!.debugger.named('Input.dispatchKeyEvent').length;
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  for (const key of [`${mod}+W`, `${mod}+T`, `${mod}+R`, `${mod}+1`, 'Control+Tab', 'F5']) {
    assert.match((await press(key)).error!, /shortcut of the browser/, key);
  }
  assert.equal(sent(), 0);
  for (const key of [`${mod}+A`, `${mod}+C`, 'Enter', 'Escape', 'ArrowLeft']) assert.equal((await press(key)).ok, true, key);
  assert.ok(sent() > 0);
});

test('open with newTab: false navigates the agent\'s own tab, not one the person took over or one it only read', async () => {
  for (const [page, stays] of [[by(ada), false], [{ ...by(ada), used: true }, true], [{}, true], [by(bo), true]] as const) {
    const { driver, browser, contents } = setup({ 'web-a': page });
    await driver.call({ action: 'snapshot', agent: ada, tab: 'web-a' });
    await driver.call({ action: 'open', agent: ada, url: 'https://shop.example/terms', newTab: false });
    const navigated = contents.get('web-a')!.debugger.named('Page.navigate').length > 0;
    assert.equal(navigated, !stays);
    assert.equal(browser.opened.length, stays ? 1 : 0);
  }
});
