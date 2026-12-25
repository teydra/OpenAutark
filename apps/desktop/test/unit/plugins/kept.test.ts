// The word that a plugin's kept value changed ('plugins.kept'), over the real method table and real connections: how often it
// comes, that it carries no value, and who does not hear it. What a dashboard makes of it is in ui/plugins-live-state.test.ts,
// a page of the pages folder in rpc/page-calls.test.ts.
// Owns: these assertions. Never: a plugin's process.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tellKept } from '../../../src/runtime/plugins/kept.ts';
import { rig } from './plugin-rig.ts';

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('twenty writes in a second: the window hears a few words with the name alone, the last one after the last write; no plugin hears any', async (t) => {
  const f = rig(t);
  await f.window.call('events.subscribe', { topics: ['system'] });
  for (const client of [f.weather, f.garden]) await client.call('events.subscribe', { topics: ['system', 'chats', 'tasks'] });
  const words = () => f.window.events('plugins.kept');
  const began = Date.now();
  let before = 0;
  for (let n = 1; n <= 20; n += 1) {
    before = words().length;
    await f.garden.call('plugins.keep', { id: 'garden', state: { n } });
    await wait(50);
  }
  const seconds = (Date.now() - began) / 1000;
  await wait(600);
  assert.ok(words().length > before, 'a word came after the last write');
  assert.deepEqual(await f.window.call('plugins.state', { id: 'garden' }), { state: { n: 20 } });
  assert.ok(words().length >= 3 && words().length <= Math.ceil(seconds * 4) + 2, `${words().length} words in ${seconds} s`);
  for (const { data } of words()) assert.deepEqual(data, { id: 'garden' });
  for (const [name, client] of [['another plugin', f.weather], ['the plugin itself', f.garden]] as const) assert.equal(client.events('plugins.kept').length, 0, name);
  t.diagnostic(`${words().length} words in ${seconds.toFixed(2)} s`);

  const told = words().length;
  await wait(600);
  assert.equal(words().length, told, 'and then it is quiet');
});

test('two plugins are told of apart, and a refused write tells nothing', async (t) => {
  const f = rig(t);
  await f.window.call('events.subscribe', { topics: ['system'] });
  await f.garden.call('plugins.keep', { id: 'garden', state: 1 });
  await f.weather.call('plugins.keep', { id: 'weather', state: 1 });
  await assert.rejects(f.weather.call('plugins.keep', { id: 'weather', state: 'x'.repeat(256 * 1024 + 1) }));
  await wait(600);
  assert.deepEqual(f.window.events('plugins.kept').map(({ data }) => data), [{ id: 'garden' }, { id: 'weather' }]);
});

test('each Autark counts for itself', async () => {
  const heard: string[] = [];
  const bus = (name: string) => ({ emit: () => { heard.push(name); } }) as unknown as Parameters<typeof tellKept>[0];
  const [one, two] = [bus('one'), bus('two')];
  for (const each of [one, two, one]) tellKept(each, 'garden');
  assert.deepEqual(heard, ['one', 'two']);
  await wait(400);
  assert.deepEqual(heard, ['one', 'two', 'one']);
});
