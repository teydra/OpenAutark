// What a change costs in a big synced folder (devices/folders/engine.ts, disk.ts): what changed is read, not all the rest.
// Beside folders-engine.test.ts. Throwaway folders only.

import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { onSystemDrive } from '../../../src/runtime/devices/folders/disk.ts';
import { Looks } from '../../../src/runtime/devices/folders/looks.ts';
import { F, many, Net, setup, shaOf, type Pc } from './folders-engine-rig.ts';

const FILES = 400;

test('a drive letter alone is no reason to rely on change events from a network folder', () => {
  const share = '\\\\server\\share';
  assert.ok(onSystemDrive('c:\\folder', 'C:\\Folder', 'C:'));
  assert.ok(!onSystemDrive('Z:\\folder', 'Z:\\folder', 'C:'));
  assert.ok(!onSystemDrive('Z:\\folder', share, 'C:'));
  assert.ok(!onSystemDrive('C:\\link', share, 'C:'));
  assert.ok(!onSystemDrive('C:\\link', '', 'C:'));
  assert.ok(!onSystemDrive('C:\\folder', 'C:\\folder', undefined));
});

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
  assert.equal(a.source.canPace?.(), process.platform === 'win32' && onSystemDrive(a.root, realpathSync.native(a.root), process.env.SystemDrive));
  const seen = counting(a);
  a.write('many/7', 'changed').write('many/new', 'new').remove('many/8');
  const sha = (rel: string) => a.store.row(F, 'a', rel)?.sha;
  await until(() => sha('many/7') === shaOf('changed') && sha('many/new') === shaOf('new') && sha('many/8') === '', 'the three changes are recorded');
  await sleep(700); // what these looks may have set off themselves
  assert.ok(seen.files < 50 && seen.rows < 50, `read ${seen.files} files and ${seen.rows} rows of ${FILES} in ${seen.lists} looks`);
  await a.engine.stop();
  assert.equal(a.source.canPace?.(), false);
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
  for (let i = 0; i < 2; i++) { looks.listed(100); looks.compared(19_900, true); }
  assert.equal(looks.regular, 1_200_000);
  for (let i = 0; i < 10_000; i++) assert.ok(looks.touch('tree/' + i));
  assert.equal(looks.regular, 6000, 'dropped hints cancel only the extra rest');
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

test('the extra time between regular looks is capped and never carried over to a fresh link', () => {
  const looks = new Looks(50);
  const next = (compare: number) => {
    looks.listed(100);
    looks.compared(compare, true);
    return looks.regular;
  };
  assert.equal(next(60_000), 6000);
  assert.equal(next(60_000), 1_800_000);
  looks.reset();
  assert.equal(next(60_000), 6000);
  assert.equal(next(200), 18_000, 'a cheap look shortens the wait immediately');
});

// A regular look includes the time to read and compare the rows, not just the names on disk.
// The clock jumps instead of waiting minutes. Only regular looks should take longer to come round.
for (const listMs of [1000, 20_000]) {
  test('two costly whole looks with a watch: pace the next one, not the changes (' + listMs + ' ms listing)', async (t) => {
    const [, pc] = await setup(t, ['a'], { first: 'x', second: 'y' });
    const hint = await watching(pc);
    const { engine } = pc;
    const { store, source } = engine['o'], { mine } = store, { list } = source;
    let active = true, unread = false, time = engine['lookAt'], whole = 0;
    t.mock.method(performance, 'now', () => time);
    engine['o'].everyMs = 300_000;
    Object.assign(source, { canPace: () => active });
    source.list = async (only) => {
      if (!only) { whole++; time += listMs; }
      if (only?.paths.has('noise/0')) return { at: [], files: new Map(), unread: [], problems: new Map() };
      const result = await list.call(source, only);
      if (result && unread) result.unread.push('locked');
      return result;
    };
    store.mine = (at) => { if (!at) time += 20_000 - listMs; return mine(at); };
    const pass = async (when: number) => {
      time = when;
      await engine['run'](() => engine['pass']());
      assert.deepEqual(pc.logged, []);
      return Math.round(engine['lookAt'] - time);
    };
    const poll = () => pass(engine['lookAt']);
    assert.equal(await poll(), 300_000, 'one slow answer may be a fluke');
    assert.equal(await poll(), 1_200_000, 'two 20 s looks: the usual 60 times their cost');
    pc.write('first', 'named');
    hint('first');
    await pass(Math.max(time + 2000, engine['looks'].rested));
    await pass(Math.max(time + 2000, engine['looks'].rested));
    assert.equal(pc.store.row(F, 'a', 'first')?.sha, shaOf('named'));
    assert.equal(whole, 2, 'the watch kept working without a whole look');
    pc.write('second', 'silent');
    await poll();
    await pass(Math.max(time + 5000, engine['looks'].rested));
    assert.equal(pc.store.row(F, 'a', 'second')?.sha, shaOf('silent'), 'a missed hint is still found');
    if (listMs === 1000) {
      // The first batch was just read echoes. The 5001st hint did not fit; don't wait the full 20 min to find it.
      for (let i = 0; i <= 5000; i++) hint('noise/' + i);
      assert.equal(await pass(Math.max(time + 2000, engine['looks'].rested)), 300_000, 'overflow brings a scheduled look back in');
      assert.equal(whole, 3, 'no immediate whole scan for noise');
      unread = true;
      assert.equal(await poll(), 300_000, 'an unreadable folder needs a regular look, not just hints');
      unread = false;
      assert.equal(await poll(), 1_200_000, 'after a clean whole look it can rest again');
    }
    active = false;
    assert.equal(await poll(), 300_000, 'no extra rest when the watch stops');
  });
}
