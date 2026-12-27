// What a change costs in a big synced folder (devices/folders/engine.ts, disk.ts): what changed is read, not all the rest.
// Beside folders-engine.test.ts. Throwaway folders only.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { F, many, setup, shaOf, type Pc } from './folders-engine-rig.ts';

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

async function until(what: () => boolean, why: string): Promise<void> {
  for (let i = 0; i < 400 && !what(); i++) await sleep(25);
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
