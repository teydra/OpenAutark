// What a change costs in a big synced folder (devices/folders/engine.ts, disk.ts): what changed is read, not all the rest.
// Beside folders-engine.test.ts. Throwaway folders only.

import assert from 'node:assert/strict';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Looks } from '../../../src/runtime/devices/folders/looks.ts';
import { F, many, Net, setup, shaOf, type Pc } from './folders-engine-rig.ts';

const FILES = 400;

/** From here on: how many files the engine's looks list and how many of its own rows they read. */
function counting(pc: Pc): { lists: number; files: number; rows: number } {
  const seen = { lists: 0, files: 0, rows: 0 };
  const { store, source } = pc.engine['o'];
  const { mine } = store;
  const { list } = source;
  store.mine = (...at) => { const all = mine(...at); seen.rows += all.size; return all; };
  source.list = async (...only) => { const out = await list.apply(source, only); seen.lists++; seen.files += out?.files.size ?? 0; return out; };
  return seen;
}

async function until(what: () => boolean, why: string, tries = 400): Promise<void> {
  for (let i = 0; i < tries && !what(); i++) await sleep(25);
  assert.ok(what(), why);
}

/** Writes a file with the time of now, the way a program does. */
const save = (pc: Pc, rel: string, text: string): void => { mkdirSync(path.dirname(pc.file(rel)), { recursive: true }); writeFileSync(pc.file(rel), text); };

test('one changed, one new and one deleted file in a big folder: only these are read, not the whole folder', async (t) => {
  const [, a] = await setup(t, ['a'], many(FILES));
  const seen = counting(a);
  a.write('many/7', 'changed').write('many/new', 'new').remove('many/8');
  const sha = (rel: string) => a.store.row(F, 'a', rel)?.sha;
  await until(() => sha('many/7') === shaOf('changed') && sha('many/new') === shaOf('new') && sha('many/8') === '', 'the three changes are recorded');
  await sleep(700); // what these looks may have set off themselves
  assert.ok(seen.files < 50 && seen.rows < 50, `read ${seen.files} files and ${seen.rows} rows of ${FILES} in ${seen.lists} looks`);
});

test('a change in a name that never travels is no reason to look', async (t) => {
  const [, a] = await setup(t, ['a'], { ...many(20), 'app/x': 'x' });
  save(a, '.git/index', '1');
  save(a, 'app/node_modules/one/index.js', '1');
  await sleep(1500); // the new folders themselves
  const seen = counting(a);
  for (let i = 0; i < 10; i++) { save(a, '.git/index', `${i}`); save(a, 'app/node_modules/one/index.js', `${i}`); await sleep(100); }
  await sleep(700);
  assert.equal(seen.lists, 0);
});

test('a file that stays locked is asked for again, the rest of the folder is not', async (t) => {
  const [, a] = await setup(t, ['a'], many(FILES));
  const { source } = a.engine['o'];
  const { hash } = source;
  let locked = true;
  source.hash = async (rel) => (locked && rel === 'many/7' ? undefined : hash.call(source, rel));
  const seen = counting(a);
  a.write('many/7', 'changed');
  await sleep(2500);
  assert.ok(seen.lists > 0 && seen.files < 50 && seen.rows < 50, `read ${seen.files} files and ${seen.rows} rows of ${FILES} in ${seen.lists} looks`);
  locked = false;
  await until(() => a.store.row(F, 'a', 'many/7')?.sha === shaOf('changed'), 'recorded once it is free');
});

/** Deliver exactly these watch events, including noise and missed notifications on an otherwise real disk. */
async function watching(pc: Pc) {
  await pc.engine.stop();
  let hint: (rel?: string, named?: boolean) => void = () => assert.fail('not watching');
  pc.start({ ...pc.source, watch: (fn) => { hint = fn; return () => {}; } });
  await until(() => !!pc.engine['listing'], 'it looked');
  await pc.engine['queue'];
  return hint;
}

test('reading a folder and a file: no scan for changes or for versions to bring', async (t) => {
  const [, a] = await setup(t, ['a'], many(20));
  const hint = await watching(a);
  const seen = counting(a);
  let walks = 0;
  const { store } = a.engine['o'], { open } = store;
  store.open = () => { walks++; return open(); };
  for (let i = 0; i < 10; i++) { hint('many'); hint('many/7'); }
  await until(() => seen.lists > 0, 'it checked the hints');
  await a.engine['queue'];
  assert.deepEqual([seen.files, seen.rows, walks], [1, 1, 0]);
});

test('a stale list cannot turn an empty folder into deletions, even if the watch missed the other file', async (t) => {
  const [, a] = await setup(t, ['a'], { first: 'f', second: 's' });
  const hint = await watching(a);
  const { store } = a.engine['o'], { put } = store;
  const changes: string[] = [];
  store.put = (...args) => { changes.push(args[0]); put(...args); };
  a.remove('first').remove('second');
  hint('first', true);
  await until(() => !a.store.row(F, 'a', 'first'), 'it linked anew');
  assert.deepEqual([changes, store.mine().size], [[], 0]);
});

test('a renamed directory includes its children, never a sibling with the same prefix', async (t) => {
  const [, a] = await setup(t, ['a'], { 'a/b': '1', 'a/z/y': '2', 'a-1': '3', 'a0': '4', 'ab/x': '5' });
  const hint = await watching(a);
  const { store } = a.engine['o'];
  assert.deepEqual([...store.mine(['a']).keys()].sort(), ['a/b', 'a/z/y']);
  renameSync(a.file('a'), a.file('c'));
  hint('a', true);
  hint('c', true);
  await until(() => store.mine(['c']).size === 2 && [...store.mine(['a']).values()].every(({ sha }) => !sha), 'both sides arrived');
  await a.engine['queue'];
  assert.deepEqual(a.engine['listing'], await a.source.list());
});

test('first link: a second batch does not read all the rows in the first again', async (t) => {
  const a = new Net(t, 'a').pcs.get('a')!;
  const count = 1010;
  for (const [rel, text] of Object.entries(many(count))) a.write(rel, text);
  a.start({ ...a.source, watch: () => () => {} });
  const seen = counting(a);
  const rows = () => a.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM folder_files')!.n;
  await until(() => rows() === count, 'every file was recorded', 2400);
  await a.engine['queue'];
  assert.equal(seen.rows, 0);
  assert.equal(seen.files, count * 2);
});

test('a rename with only the old name reported does not discard the history of the whole folder', async (t) => {
  const [, a] = await setup(t, ['a'], { first: 'f' });
  const hint = await watching(a);
  renameSync(a.file('first'), a.file('last'));
  hint('first', true);
  await until(() => a.store.row(F, 'a', 'last')?.sha === shaOf('f'), 'the missed name was found');
  assert.equal(a.store.row(F, 'a', 'first')?.sha, '', 'the original row is still known');
});

test('read echoes never force a whole look; a rename at capacity does', () => {
  const looks = new Looks(2000);
  for (let i = 0; i < 10_000; i++) assert.ok(looks.touch('tree/' + i));
  assert.ok(looks.touch('tree/0', true));
  assert.equal(looks.touch('extra', true), false);
  assert.equal(looks.take({ files: new Map(), problems: new Map(), unread: [] })!.paths.size, 1000);
});

test('an unchanged locked file keeps resting when the watch reports the read', (t) => {
  const looks = new Looks(2000);
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const list = { files: new Map([['x', { stamp: 'same', size: 12, at: 1 }]]), problems: new Map(), unread: [] };
  const again = () => looks.compare(undefined, list, new Map(), new Map()).ready;
  assert.deepEqual(again(), []);
  time = 2000;
  assert.deepEqual(again(), ['x']);
  looks.later('x');
  time = 2500;
  assert.deepEqual(again(), []);
  time = 4000;
  assert.deepEqual(again(), ['x']);
});
