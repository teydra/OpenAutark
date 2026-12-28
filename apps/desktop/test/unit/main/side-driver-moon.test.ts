// A Moonwalk job on a side tab through the driver's checked public calls, on the fake debugger.
// Owns: the job stays on its tab, a person's input wins and an invalid command never runs. Never: a real browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { MOON_WORLD } from '../../../src/shared/model/moon-eyes.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';

function setup() {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  const dbg = contents.debugger;
  pageHandlers(dbg, { tree: checkoutTree() });
  const fallback = dbg.handlers['Runtime.evaluate']!;
  const add = dbg.handlers['Page.addScriptToEvaluateOnNewDocument']!;
  dbg.handlers['Page.addScriptToEvaluateOnNewDocument'] = (p) => p.worldName === MOON_WORLD ? { identifier: 'moon' } : add(p);
  dbg.handlers['Page.createIsolatedWorld'] = (p) => ({ executionContextId: p.worldName === MOON_WORLD ? 8 : 5 });
  dbg.handlers['Runtime.evaluate'] = (p) => {
    if (p.contextId !== 8) return fallback(p);
    const value = p.expression === '__moon.read()'
      ? { title: contents.title, url: contents.url, focus: -1, lines: [[0]], items: [{ kind: '', name: 'Next', about: '', state: '' }] }
      : p.expression === '__moon.unchanged()' ? true
      : p.expression === '__moon.spot(0)' ? { x: 70, y: 80 } : 0;
    return { result: { value } };
  };
  const browser = fakeBrowser({ 'web-1': contents });
  const driver = new SideDriver({ browser: () => browser, pointer: () => undefined, now: () => clock.now, sleep: async (ms) => { clock.now += ms; } });
  driver.tab('web-1', contents as never);
  const send = (call: unknown, id = 'ag_test') => driver.call({ action: 'moon', agent: { id, name: 'Agent' }, moon: { job: 'job1', call } });
  return { driver, dbg, send, browser };
}

test('one agent, one job, the same tab; a click by the person stops the next command', async (t) => {
  const { driver, dbg, send } = setup();
  t.after(() => driver.dispose());
  const begin = await send({ op: 'begin' });
  assert.equal(begin.ok, true, begin.error);
  assert.equal((await send({ op: 'look' }, 'ag_else')).ok, false);
  assert.equal((await send({ op: 'begin' }, 'ag_else')).ok, false);
  const look = await send({ op: 'look' });
  assert.equal(look.tab, 'web-1');
  assert.deepEqual(look.moon?.view?.lines, ['[100 Next]']);
  const press = { op: 'do', seen: look.moon?.view?.id, step: { do: 'press', n: 100 } };
  assert.equal((await send({ ...press, step: { do: 'path', points: [[101, 2]] } })).ok, false);
  dbg.report({ k: 'in', e: 'click', x: 140, y: 116 });
  assert.match(String((await send(press)).moon?.why), /person used/);
  assert.equal(dbg.named('Input.dispatchMouseEvent').length, 0);
  const done = await send(press);
  assert.equal(done.ok, true, done.error);
  assert.equal(dbg.named('Input.dispatchMouseEvent').filter((s) => s.params.type === 'mousePressed').length, 1);
  assert.equal((await send({ op: 'end' })).ok, true);
  assert.equal((await send(press)).ok, false);
  assert.ok(dbg.named('Page.removeScriptToEvaluateOnNewDocument').some((s) => s.params.identifier === 'moon'));
});

test('an allowed press that never reached its tab is answered with the reason, any other command fails', async (t) => {
  const { driver, dbg, send } = setup();
  t.after(() => driver.dispose());
  const press = { op: 'do', seen: 1, step: { do: 'press', n: 100 } };
  const allowed = { ...press, step: { ...press.step, within: 1000, permit: { button: 'Next', to: 'Ben', fields: [{ text: 'Hi' }] } } };
  const reason = async (): Promise<string> => {
    const said = await send(allowed);
    assert.equal(said.ok, true, said.error);
    return String(said.moon?.why);
  };
  assert.equal((await send(press)).ok, false);
  assert.match(await reason(), /./);
  assert.equal((await send({ op: 'begin' })).ok, true);
  await send({ op: 'look' });
  assert.equal((await send({ op: 'end' })).ok, true);
  assert.equal((await send(press)).ok, false);
  assert.match(await reason(), /./);
  assert.equal(dbg.named('Input.dispatchMouseEvent').length, 0);
});

test('Moonwalk shares a tab with its opener only when acting, not on a look', async (t) => {
  const { driver, browser, send } = setup();
  t.after(() => driver.dispose());
  const agent = { id: 'ag_opener', name: 'Opener' };
  browser.pages = browser.pages.map((page) => ({ ...page, opener: { agentId: agent.id, agentName: agent.name } }));
  const mine = async () => (await driver.call({ action: 'tabs', agent })).tabs![0]!.mine;
  assert.equal((await send({ op: 'begin' })).ok, true);
  const look = await send({ op: 'look' });
  assert.equal(await mine(), true);
  const press = await send({ op: 'do', seen: look.moon?.view?.id, step: { do: 'press', n: 100 } });
  assert.equal(press.ok, true, press.error);
  assert.equal((await send({ op: 'end' })).ok, true);
  assert.ok(!(await mine()));
  assert.match((await driver.call({ action: 'close', agent, tab: 'web-1' })).error!, /Agent works in this tab too/);
  assert.equal(browser.pages.length, 1);
});

test('Moonwalk turns on the same navigation guard as other actions in a side tab', async (t) => {
  const { driver, dbg } = setup();
  t.after(() => driver.dispose());
  const begin = await driver.call({ action: 'moon', agent: { id: 'ag_test', name: 'Agent' },
    web: { sites: ['docs.example'] }, moon: { job: 'job1', call: { op: 'begin' } } });
  assert.equal(begin.ok, true, begin.error);
  assert.ok(dbg.named('Fetch.enable').length);
});
