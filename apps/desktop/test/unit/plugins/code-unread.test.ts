// A plugin's folder that cannot be read for a moment (locked, too many open files): that says nothing about what lies in it, so
// what runs goes on, what is not up yet comes by itself later, and nobody gives a yes meanwhile. Real processes, real files.
// Owns: these assertions only, and a read that fails on purpose. Never: a process or a file that is not this test's own.

import assert from 'node:assert/strict';
import files from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { readCode } from '../../../src/runtime/plugins/fingerprint.ts';
import { tempDir } from '../store/helpers.ts';
import { alive, until, version, world, type World } from './code-helpers.ts';

const TOOL = 'plugin.dice.which';
const quiet = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1500); });
const status = async (w: World): Promise<string | undefined> => (await w.plugins.get('dice')).code?.status;

/** From now on listing a folder whose path ends like this fails, for everybody in this process, until the returned call. */
function unread(t: TestContext, ends: string, code: string): () => void {
  const { readdir } = files;
  const set = (now: unknown): void => { Object.assign(files, { readdir: now }); syncBuiltinESMExports(); };
  set((at: string, ...rest: unknown[]) => (String(at).endsWith(path.normalize(ends))
    ? Promise.reject(Object.assign(new Error(`${code}: scandir '${at}'`), { code }))
    : (readdir as (...all: unknown[]) => unknown)(at, ...rest)));
  const back = (): void => set(readdir);
  t.after(back);
  return back;
}

test('only a missing folder is no code; one that cannot be read is an error', async (t) => {
  const temp = tempDir('wf-unread-');
  t.after(() => temp.cleanup());
  const dir = path.join(temp.dir, 'dice');
  assert.equal(await readCode(dir), undefined);
  await files.mkdir(path.join(dir, 'lib'), { recursive: true });
  await files.writeFile(path.join(dir, 'plugin.ts'), 'export default () => {};\n');
  for (const code of ['EACCES', 'EMFILE', 'EBUSY']) {
    const back = unread(t, 'dice', code);
    await assert.rejects(readCode(dir), { code });
    back();
  }
  const back = unread(t, 'dice/lib', 'EMFILE'); // of Autark, not of this folder
  await assert.rejects(readCode(dir), { code: 'EMFILE' });
  back();
  assert.equal((await readCode(dir))?.unsure, undefined);
});

test('the plugins folder cannot be read when Autark starts: a plugin starts by itself later', { timeout: 240_000 }, async (t) => {
  const back = unread(t, 'plugins', 'EMFILE');
  const said: string[] = [];
  const w = world(t, { files: { 'dice/plugin.ts': version('one') }, deps: { log: { warn: (text: string) => { said.push(text); } } } });
  await w.runner.touched(undefined); // as the watched folder does it; nobody waits for its end there
  await quiet();
  assert.equal(w.ran().length, 0);
  assert.equal(said.length, 1, said.join('; '));
  back();
  await until('it runs', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\none$/);
  assert.equal(w.ran().length, 1);
});

test('a running plugin whose folder cannot be read goes on, a change is met afterwards, and a pause ends it all the same', { timeout: 300_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('one') } });
  await until('it runs', async () => await status(w) === 'running');
  for (const folder of ['plugins', 'plugins/dice']) {
    const back = unread(t, folder, 'EMFILE');
    await w.runner.touched(undefined);
    await w.runner.touched('dice');
    await quiet();
    assert.match(await w.call(TOOL), /\none$/, folder);
    assert.equal(w.ran().length, 1, folder);
    back();
  }

  const back = unread(t, 'plugins/dice', 'EACCES');
  w.write('dice/plugin.ts', version('two'));
  await quiet();
  assert.match(await w.call(TOOL), /\none$/);
  back();
  await until('the change runs', async () => w.tools.has(TOOL) && /\ntwo$/.test(await w.call(TOOL)));

  const again = unread(t, 'plugins/dice', 'EACCES');
  w.set({ paused: ['dice'] });
  await until('it ended', () => w.up() === 0 && !alive(w.ran()[1].pid));
  assert.equal(w.tools.size, 0);
  again();
  w.set({ paused: [] });
  await until('it is back', () => w.tools.has(TOOL));
});

test('Secure mode: no yes and no start while its files cannot be read, in plain words, and both work afterwards', { timeout: 300_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': version('one') }, deps: { times: { idleMs: 1000 } } });
  await until('it waits for the yes', async () => await status(w) === 'waiting');
  const { mark } = (await w.plugins.get('dice')).code!;
  for (const folder of ['plugins', 'plugins/dice']) {
    const back = unread(t, folder, 'EACCES');
    await assert.rejects(w.runner.allow('dice', mark), (error: Error & { code?: string }) => error.code === 'unavailable' && /^Its files cannot be read just now/.test(error.message));
    back();
  }
  assert.equal(w.kv.get('plugin-yes', 'dice'), undefined);
  await w.runner.allow('dice', mark);
  await until('it ran and rests', async () => w.ran().length === 1 && await status(w) === 'resting');

  const back = unread(t, 'plugins/dice', 'EACCES');
  await assert.rejects(w.runner.ask('dice', 'tool', 'which', {}), /cannot be read just now/);
  assert.equal(w.ran().length, 1);
  back();
  await until('it answers again', () => w.runner.ask('dice', 'tool', 'which', {}).then(() => true, () => false));
});
