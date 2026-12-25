// Secure mode and a program from the store: the person's tick is their yes to exactly the files the store lists. Without a tick,
// without their own click, with files the store did not bring or with a byte that is another one now, it is installed and waits.
// Owns: these assertions only. Never: reaches the internet.

import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { TestClient } from '../rpc/s1-helpers.ts';
import { until, version, type World } from './code-helpers.ts';
import { agentOf, CLICK, install, look, market, PERSON } from './store-helpers.ts';

const TOOL = 'plugin.dice.which';
const SECURE = { trust: false } as const;
const files = (name: string) => ({ 'index.html': 'hi', 'plugin.ts': version(name) });
const quiet = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1500); });

/** Installed, and nothing of it ran. */
async function waits(w: World, ran = 0): Promise<void> {
  await until('it waits for the yes', async () => (await w.plugins.list()).find((plugin) => plugin.id === 'dice')?.code?.status === 'waiting');
  await quiet();
  assert.deepEqual([w.up(), w.ran().length], [0, ran]);
}

test('the tick at the install runs it without a second question, and the tick at the update the new version', { timeout: 300_000 }, async (t) => {
  const { s, w } = await market(t, SECURE);
  s.put('ada.dice', files('one'));
  const window = new TestClient(w.fixture.server, PERSON);
  const first = await window.call<{ step: string; ask: boolean; shown: string }>('plugins.install', { id: 'ada.dice' });
  assert.deepEqual([first.step, first.ask], ['look', true]);
  await quiet();
  assert.equal(w.ran().length, 0, 'the look runs nothing');
  assert.equal((await window.call<{ step: string }>('plugins.install', { id: 'ada.dice', shown: first.shown })).step, 'look', 'without the tick it is asked again');
  assert.equal((await window.call<{ step: string }>('plugins.install', { id: 'ada.dice', shown: first.shown, agreed: true })).step, 'done');
  await until('it runs', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\none$/);

  s.put('ada.dice', files('two'));
  w.state.ahead += 6 * 60_000;
  await install(w, 'ada.dice');
  await until('the new one runs', async () => w.tools.has(TOOL) && /\ntwo$/.test(await w.call(TOOL)));
  assert.equal(w.up(), 1);
});

test('a tick on a phone of theirs that shows the app beside itself is no yes', { timeout: 300_000 }, async (t) => {
  const { s, w } = await market(t, SECURE);
  s.put('ada.dice', files('one'));
  const aside = new TestClient(w.fixture.server, { kind: 'device', deviceId: 'dev_phone', secure: true, aside: true } as never);
  const { shown } = await aside.call<{ shown: string }>('plugins.install', { id: 'ada.dice' });
  assert.equal((await aside.call<{ step: string }>('plugins.install', { id: 'ada.dice', shown, agreed: true })).step, 'done');
  await waits(w);
});

test('their own phone gives the yes as plugins.allow would take it', { timeout: 300_000 }, async (t) => {
  const { s, w } = await market(t, SECURE);
  s.put('ada.dice', files('one'));
  const phone = new TestClient(w.fixture.server, { kind: 'device', deviceId: 'dev_phone', secure: true } as never);
  const { shown } = await phone.call<{ shown: string }>('plugins.install', { id: 'ada.dice' });
  await phone.call('plugins.install', { id: 'ada.dice', shown, agreed: true });
  await until('it runs', () => w.tools.has(TOOL));
});

test('installed by an agent it waits, should the mode change in between', { timeout: 300_000 }, async (t) => {
  const { s, w } = await market(t, SECURE);
  s.put('ada.dice', files('one'));
  await w.store.install('ada.dice', agentOf('ag_1'));
  assert.equal((await w.store.install('ada.dice', agentOf('ag_1'), { agreed: true })).step, 'done');
  await waits(w);
});

test('an update that takes own files along waits for a yes to the whole folder', { timeout: 300_000 }, async (t) => {
  const { s, w } = await market(t, SECURE);
  s.put('ada.dice', files('one'));
  await install(w, 'ada.dice');
  await until('it runs', () => w.tools.has(TOOL));
  await w.call(TOOL);
  w.write('dice/helper.js', 'export const x = 1;');
  await until('it asks anew', async () => (await w.plugins.get('dice')).code?.status === 'waiting');
  s.put('ada.dice', files('two'));
  w.state.ahead += 6 * 60_000;
  await install(w, 'ada.dice');
  assert.ok(readdirSync(w.dir('dice')).includes('helper.js'));
  await waits(w, 1);
});

test('a byte that is another one when the yes is given: installed, and it waits', { timeout: 300_000 }, async (t) => {
  // The very moment after the folder got its place, before the yes: whoever changes it then gets nothing to run.
  let change = (): void => undefined;
  const { s, w } = await market(t, { ...SECURE, store: { step: (at: string) => { if (at === 'record') change(); } } });
  s.put('ada.dice', files('one'));
  change = () => { writeFileSync(path.join(w.dir('dice'), 'plugin.ts'), version('other')); };
  const { shown } = await look(w, 'ada.dice');
  assert.equal((await w.store.install('ada.dice', CLICK, { shown, agreed: true })).step, 'done');
  await waits(w);
});
