// A plugin the store takes out: it is switched off here until a person switches it on again, and it stays off through a restart,
// another folder name and an update that is no longer there. And what is told to whoever counts: one use, and stars.
// Owns: these assertions only. Never: reaches the internet, or sends a row.

import assert from 'node:assert/strict';
import { cpSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { PluginStoreInfo } from '../../../src/shared/api/methods-plugin-store.ts';
import { alive, until, version, type World } from './code-helpers.ts';
import { refused } from './plugin-rig.ts';
import { CLICK, agentOf, inPlugins, install, look, market, OUT, PERSON } from './store-helpers.ts';
import { TestClient } from '../rpc/s1-helpers.ts';

const DAY = 25 * 3_600_000;
const FILES = { 'index.html': '<title>Dice</title>hi', 'plugin.ts': version('one') };
const TAKEN = { id: 'ada.dice', why: 'harmful', since: '2026-12-25' };
const TOOL = 'plugin.dice.which';
const storeOf = async (w: World, name = 'dice'): Promise<PluginStoreInfo | undefined> => (await w.plugins.list()).find((plugin) => plugin.id === name)?.store;
/** The next day's look. */
const nextDay = async (w: World): Promise<void> => { w.state.ahead += DAY; await w.store.tick(); };
const opens = (w: World, name = 'dice'): Promise<boolean> => w.plugins.open(name).then(() => true, (error: { code?: string }) => { assert.equal(error.code, 'forbidden'); return false; });

test('taken out: its program ends, its dashboard does not open, and a click switches both on again', { timeout: 300_000 }, async (t) => {
  const told: Array<{ id: string; title: string; body: string }> = [];
  const { s, w } = await market(t, { store: { tell: (notice) => { told.push(notice); } } });
  s.put('ada.dice', FILES);
  await install(w, 'ada.dice');
  await until('it runs', () => w.tools.has(TOOL));
  assert.equal(await opens(w), true);

  s.out([TAKEN]);
  await nextDay(w);
  assert.deepEqual([(await storeOf(w))?.out, (await storeOf(w))?.ended], ['harmful', undefined]);
  assert.equal(await opens(w), false);
  await until('its program ended', () => w.up() === 0 && w.tools.size === 0);
  assert.equal(alive(w.ran()[0].pid), false);
  assert.equal((await w.plugins.get('dice')).code?.status, 'off');
  await assert.rejects(w.runner.ask('dice', 'tool', 'which', {}));
  assert.equal(w.ran().length, 1);

  const window = new TestClient(w.fixture.server, PERSON);
  await window.call('plugins.again', { id: 'ada.dice' });
  assert.equal((await storeOf(w))?.out, undefined, 'the next list has no reason any more');
  assert.equal(await opens(w), true);
  await until('it runs again', () => w.tools.has(TOOL));
  await nextDay(w);
  assert.equal((await storeOf(w))?.out, undefined, 'the same reason does not switch it off twice');
  const title = '“Dice” is switched off';
  assert.deepEqual(told, [{ id: 'dice', title, body: 'The store took this plugin out because it does harm. Autark cannot undo what it did before.' }], 'the person hears it once');

  s.out([{ ...TAKEN, why: 'broken', since: '2026-12-27' }]);
  await nextDay(w);
  assert.equal((await storeOf(w))?.out, 'broken', 'a new one does');
  assert.deepEqual(told.slice(1), [{ id: 'dice', title, body: 'The store took this plugin out because it does not work.' }]);
  assert.equal(await opens(w), false);
});

test('off stays off: no longer named, after a restart, under another name, and nothing of it starts', { timeout: 300_000 }, async (t) => {
  const { s, w } = await market(t);
  s.put('ada.dice', FILES);
  await install(w, 'ada.dice');
  await until('it runs', () => w.tools.has(TOOL));
  s.out([TAKEN]);
  await nextDay(w);
  s.out([]);
  await nextDay(w);
  assert.equal((await storeOf(w))?.out, 'harmful', 'an entry that is gone is no word that it is fine');
  await until('its program ended', () => w.up() === 0);

  await w.quit();
  const ran = w.ran().length;
  renameSync(w.dir('dice'), w.dir('cubes'));
  const next = w.next();
  assert.equal((await storeOf(next, 'cubes'))?.out, 'harmful');
  assert.equal(await opens(next, 'cubes'), false);
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  assert.deepEqual([next.up(), next.ran().length], [0, ran]);
});

test('off stays off for a copy of it with a changed file, and somebody else\'s folder of that name is not meant', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.dice', { 'index.html': 'hi', 'more.txt': 'more' });
  await install(w, 'ada.dice');
  s.out([TAKEN]);
  await nextDay(w);
  const aside = path.join(path.dirname(w.dir('.')), 'aside');
  cpSync(w.dir('dice'), aside, { recursive: true });
  rmSync(w.dir('dice'), { recursive: true });
  renameSync(aside, w.dir('dice'));
  w.write('dice/more.txt', 'changed');
  assert.equal((await storeOf(w))?.out, 'harmful');
  assert.equal(await opens(w), false);

  rmSync(w.dir('dice'), { recursive: true });
  w.write('dice/index.html', 'somebody else');
  await until('it is seen', async () => (await w.plugins.list()).length === 1 && await storeOf(w) === undefined);
  assert.equal(await opens(w), true);
});

test('what was taken out is not installed, by nobody, and a look at the store switches off at once', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.dice', { 'index.html': 'hi' });
  s.put('ada.two', { 'index.html': 'hi' });
  await install(w, 'ada.dice');
  s.out([TAKEN, { ...TAKEN, id: 'ada.two', why: 'name' }]);
  w.state.ahead += 6 * 60_000;
  assert.deepEqual((await w.store.find()).plugins, []);
  assert.equal((await storeOf(w))?.out, 'harmful');
  for (const caller of [CLICK, agentOf('ag_1')]) await assert.rejects(w.store.install('ada.two', caller), refused('forbidden', /name belongs to somebody else/));
  assert.deepEqual(inPlugins(w), ['dice']);
});

test('switched on again, it is offered no version of a plugin that stays taken out', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.dice', { 'index.html': 'one' });
  await install(w, 'ada.dice');
  s.put('ada.dice', { 'index.html': 'two' });
  await nextDay(w);
  assert.ok((await storeOf(w))?.update);
  s.out([TAKEN]);
  await nextDay(w);
  await w.store.again('ada.dice');
  const store = await storeOf(w);
  assert.deepEqual([store?.out, store?.update, store?.ended], [undefined, undefined, true], 'its row says that no update comes');
  await assert.rejects(w.store.install('ada.dice', CLICK), refused('forbidden', /because it does harm/));
});

test('a broken list of what was taken out changes nothing', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.dice', { 'index.html': 'hi' });
  await install(w, 'ada.dice');
  s.out([TAKEN]);
  await nextDay(w);
  for (const body of [404, 500, '', '{"v":1}'] as const) {
    s.served.set(OUT, body);
    await nextDay(w);
    assert.equal((await storeOf(w))?.out, 'harmful', String(body));
  }
  s.out([{ ...TAKEN, why: 'broken', since: '2026-12-27' }]);
  w.state.ahead += 3_600_000;
  await w.store.tick();
  assert.equal((await storeOf(w))?.out, 'broken', 'it is asked for again an hour later, not a day');
});

test('one use is counted when it is installed, none for the look, an update or a second try; stars are a row each', async (t) => {
  const rows: unknown[] = [];
  const { s, w } = await market(t, { store: { signal: async (row) => { rows.push(row); } } });
  s.put('ada.dice', { 'index.html': 'one' });
  await look(w, 'ada.dice');
  assert.deepEqual(rows, []);
  await install(w, 'ada.dice');
  assert.deepEqual(rows.splice(0), [{ t: 'use', entry: 'ada.dice' }]);
  await w.store.rate('ada.dice', 4);
  assert.deepEqual(rows.splice(0), [{ t: 'rate', entry: 'ada.dice', stars: 4 }]);
  assert.equal((await storeOf(w))?.stars, 4);

  s.put('ada.dice', { 'index.html': 'two' });
  w.state.ahead += 6 * 60_000;
  await install(w, 'ada.dice');
  assert.deepEqual(rows, []);
  assert.equal((await storeOf(w))?.stars, 4, 'the stars stay with an update');
  await assert.rejects(w.store.rate('ada.other', 4), refused('not_found'));
  await assert.rejects(w.store.again('ada.other'), refused('not_found'));
});

test('a row that cannot be sent holds nothing up', async (t) => {
  const { s, w } = await market(t, { store: { signal: async () => { throw new Error('no internet'); } } });
  s.put('ada.dice', { 'index.html': 'one' });
  await install(w, 'ada.dice');
  await w.store.rate('ada.dice', 5);
  assert.equal((await storeOf(w))?.stars, 5);
});
