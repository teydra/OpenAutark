// A plugin's data folder (autark.data) with real processes and real files: made at the first use and only then, kept through a
// new version, a pause and a removal that failed, gone with the plugin, and no reason to ask the person for a new yes.
// Owns: these assertions only. Never: a process or a file that is not this test's own.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { dataFolder } from '../../../src/runtime/plugins/data-folder.ts';
import { RemovalIncomplete } from '../../../src/runtime/plugins/removed.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { until, version, world, type World } from './code-helpers.ts';

/** A version that writes a file there and reads it when it is asked to. */
const notes = (name: string): string => version(name, `  const file = () => path.join(autark.data, 'notes.txt');
  autark.tool('write', 'Adds a line.', ({ line }) => { appendFileSync(file(), line + '\\n'); return autark.data; });
  autark.tool('read', 'Says them.', async () => (await import('node:fs')).readFileSync(file(), 'utf8'));
`);
const quiet = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1500); });
const ready = (w: World, tool: string): Promise<void> => until(`${tool} is there`, () => w.tools.has(tool));

test('the folder is there at the first use, outside the plugin; one that never asks has none; Remove takes it, a new version, a pause and a failed removal do not', { timeout: 300_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': notes('one'), 'cards/plugin.ts': notes('cards'), 'plain/plugin.ts': version('plain') } });
  const { data } = w.fixture.paths;
  const person = new TestClient(w.fixture.server, { kind: 'owner', desktop: true, person: true });
  const folder = path.join(data, 'plugin-data', 'dice');
  assert.equal(dataFolder(data, 'dice'), folder);
  for (const tool of ['plugin.dice.write', 'plugin.cards.write', 'plugin.plain.which']) await ready(w, tool);
  await w.call('plugin.dice.which');
  await w.call('plugin.plain.which');
  assert.equal(existsSync(path.join(data, 'plugin-data')), false, 'nobody has asked for it');

  assert.ok((await w.call('plugin.dice.write', { line: 'a' })).endsWith(`\n${folder}`));
  await w.call('plugin.cards.write', { line: 'c' });
  assert.equal(readFileSync(path.join(folder, 'notes.txt'), 'utf8'), 'a\n');
  await quiet();
  assert.deepEqual(w.ran().map(({ name }) => name).sort(), ['cards', 'one', 'plain'], 'a file there starts nothing anew');

  w.set({ paused: ['dice'] });
  await until('it is off', () => !w.tools.has('plugin.dice.read'));
  w.write('dice/plugin.ts', notes('two'));
  w.set({ paused: [] });
  await until('the new version runs', () => w.ran().some(({ name }) => name === 'two'));
  await ready(w, 'plugin.dice.read');
  assert.match(await w.call('plugin.dice.read'), /\na\n*$/, 'the new version reads what the one before wrote');

  w.set({ noBin: true });
  await assert.rejects(person.call('plugins.remove', { id: 'dice' }), /Recycle Bin|Trash/);
  assert.ok(existsSync(path.join(folder, 'notes.txt')), 'it is still there, so it keeps all');
  w.set({ noBin: false });
  await person.call('plugins.remove', { id: 'dice' });
  assert.equal(existsSync(folder), false);
  assert.ok(existsSync(path.join(data, 'plugin-data', 'cards', 'notes.txt')), 'only its own');
  await person.call('plugins.remove', { id: 'plain' });
  assert.equal(existsSync(dataFolder(data, 'plain')), false, 'and one without a folder goes as well');

  w.write('dice/plugin.ts', notes('another'));
  await ready(w, 'plugin.dice.read');
  assert.match(await w.call('plugin.dice.read'), /ENOENT/, 'a new plugin of this name begins with nothing');
});

test('a removal without a call to the handler clears the same state, files, pictures and logs, only if the folder went', async (t) => {
  const w = world(t, { files: { 'dice/dashboard.html': 'One', 'cards/dashboard.html': 'Two' } });
  const { data, logs, temp } = w.fixture.paths;
  const files = (id: string) => [
    path.join(dataFolder(data, id), 'notes.txt'),
    path.join(temp, 'plugin-looks', id, 'one.png'),
    path.join(logs, 'plugins', id + '.log'),
    path.join(logs, 'plugins', id + '.log.old'),
  ];
  for (const id of ['dice', 'cards']) {
    w.kv.set('plugin-state', id, { seen: 1 }, Date.now());
    for (const file of files(id)) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, id);
    }
  }
  const check = (id: string, stays: boolean): void => {
    assert.equal(w.kv.has('plugin-state', id), stays);
    for (const file of files(id)) assert.equal(existsSync(file), stays, file);
  };

  w.set({ noBin: true });
  await assert.rejects(w.plugins.remove('dice'), /Recycle Bin|Trash/);
  check('dice', true);
  w.set({ noBin: false });
  await assert.rejects(w.plugins.remove('dice', () => { throw new Error('withdrawn'); }), /withdrawn/);
  assert.equal(existsSync(w.dir('dice')), true);
  check('dice', true);
  await w.plugins.remove('dice');
  check('dice', false);
  check('cards', true);
});

test('a cleanup error is not a refusal to move the folder: it has already gone', async (t) => {
  let tries = 0;
  const w = world(t, {
    files: { 'dice/dashboard.html': 'One' },
    afterRemove: async () => { tries++; throw new Error('an internal detail'); },
  });
  w.set({ noBin: true });
  await assert.rejects(w.plugins.remove('dice'), /Recycle Bin|Trash/);
  assert.equal(tries, 0);
  assert.equal(existsSync(w.dir('dice')), true);
  w.set({ noBin: false });
  await assert.rejects(w.plugins.remove('dice'), (error) => error instanceof RemovalIncomplete && !error.message.includes('internal detail'));
  assert.equal(tries, 1);
  assert.equal(existsSync(w.dir('dice')), false);
});

test('in Secure mode a file it writes there leaves the yes as it is', { timeout: 240_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': notes('one') } });
  const info = async () => (await w.plugins.get('dice')).code;
  await until('it waits for the yes', async () => (await info())?.status === 'waiting');
  const { mark } = (await info())!;
  await w.plugins.allow('dice', mark);
  await ready(w, 'plugin.dice.write');
  for (const line of ['a', 'b']) await w.call('plugin.dice.write', { line });
  await quiet();
  assert.deepEqual([(await info())?.status, (await info())?.mark], ['running', mark]);
  assert.equal(w.ran().length, 1);

  mkdirSync(path.join(w.dir('dice'), 'kept'));
  writeFileSync(path.join(w.dir('dice'), 'kept', 'notes.txt'), 'a'); // the same file in its own folder
  await until('it asks anew', async () => (await info())?.status === 'waiting');
});
