// An agent's home project as units of the version-vector sync (devices/sync/kinds/home.ts, home-folder.ts, home-take.ts),
// two or three fake devices with a disk each: a new home gets the project at the same path without .git and node_modules;
// a change and a removal travel at once; two homes that changed one file offline both keep both versions; a file changed
// several times while the other home was off is taken, never doubled; a removal never beats a change it did not see; a
// folder that goes deletes nothing on the other home, and one replaced by another folder keeps and gets everything; a home
// that is removed gets and gives nothing more, keeps its files and forgets its sign-ins; a device that is no home is refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { profileHooks } from '../../../src/runtime/browser/sessions.ts';
import { servePiece } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { Folders } from '../../../src/runtime/devices/sync/kinds/home-folder.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { Net, link, unitCalls } from './sync-net.ts';
import { MARA, calm, cookie, homePc, profile, sessionOf, until, type HomePc } from './home-rig.ts';

const names = async (pc: HomePc, dir = '') => (await readdir(path.join(pc.root, dir)).catch(() => [] as string[])).sort();
const both = (net: Net, a: HomePc, b: HomePc) => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); };

/** A and B, Mara runs on A and is at home on B too; A's project holds `files`, and B got them. */
async function mirrored(files: Record<string, string>) {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B']);
  const b = await homePc(net, 'B', 'A', ['B']);
  for (const [rel, text] of Object.entries(files)) await a.write(rel, text);
  link(a, b);
  await until(async () => (await Promise.all(Object.keys(files).map((rel) => b.read(rel)))).every((text, index) => text === Object.values(files)[index]), 'the project on B');
  await calm();
  return { net, a, b };
}

test('a new home gets the whole project at the same path – without .git and node_modules; a change and a removal travel at once, both ways', async () => {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B']);
  const b = await homePc(net, 'B', 'A', ['B']);
  await a.write('README.md', 'hello');
  await a.write('src/deep/main.ts', 'code');
  await a.write('.git/HEAD', 'ref: main');
  await a.write('web/node_modules/p/index.js', 'dependency');
  link(a, b);
  await until(async () => await b.read('src/deep/main.ts') === 'code', 'the project on B');
  assert.equal(await b.read('README.md'), 'hello');
  assert.deepEqual(await names(b), ['README.md', 'src'], 'no .git, and no node_modules (nor the folder that held only it)');

  await a.write('README.md', 'hello again');
  await a.write('docs/new.md', 'a new folder');
  await a.changed('README.md', 'docs');
  await until(async () => await b.read('README.md') === 'hello again' && await b.read('docs/new.md') === 'a new folder', 'the change on B');

  await rm(path.join(b.root, 'src/deep/main.ts'));
  await b.changed('src/deep/main.ts');
  await until(async () => await a.read('src/deep/main.ts') === undefined, 'the removal on A');
  assert.equal(await a.read('README.md'), 'hello again');
});

test('two homes change one file offline: both versions stay on both, the one beside named after the device that wrote it', async () => {
  const { net, a, b } = await mirrored({ 'notes.md': 'first' });
  net.part(a, b);
  await a.write('notes.md', 'written on A');
  await a.changed('notes.md');
  await b.write('notes.md', 'written on B');
  await b.changed('notes.md');
  both(net, a, b);
  await until(async () => (await names(a)).length === 2 && (await names(b)).length === 2, 'both versions on both');
  await calm();
  assert.deepEqual(await names(a), await names(b));
  const copy = (await names(a)).find((name) => name !== 'notes.md')!;
  assert.match(copy, /^notes \(from [AB]\)\.md$/);
  const kept = copy.includes('from A') ? 'written on A' : 'written on B';
  for (const pc of [a, b]) {
    assert.equal(await pc.read(copy), kept, `${pc.id}: the version beside is its writer's`);
    assert.equal(await pc.read('notes.md'), kept === 'written on A' ? 'written on B' : 'written on A', `${pc.id}: the other keeps the name`);
  }
});

test('a file changed three times while the other home was off is taken, never doubled; a removal never beats a change it did not see', async () => {
  const { net, a, b } = await mirrored({ 'a.txt': '1', 'b.txt': 'x' });
  net.part(a, b);
  for (const text of ['2', '3', '4']) { await a.write('a.txt', text); await a.changed('a.txt'); }
  await rm(path.join(a.root, 'b.txt'));
  await a.changed('b.txt');
  await b.write('b.txt', 'changed on B');
  await b.changed('b.txt');
  both(net, a, b);
  await until(async () => await b.read('a.txt') === '4' && await a.read('b.txt') === 'changed on B', 'both sides met');
  await calm();
  for (const pc of [a, b]) {
    assert.deepEqual(await names(pc), ['a.txt', 'b.txt'], `${pc.id}: nothing doubled, nothing lost`);
    assert.equal(await pc.read('b.txt'), 'changed on B', `${pc.id}: the change stays`);
  }
});

test('a project folder that goes deletes nothing on the other home; Mara hears it once; a folder there again is filled', async () => {
  const { a, b } = await mirrored({ 'a.txt': 'one', 'docs/b.txt': 'two' });
  await rm(b.root, { recursive: true });
  await b.changed('');
  await until(() => takeRepairNotes(a.h.services, MARA, 'main').some((note) => /home-project-of-mara is no longer there on B/.test(note)), 'the line on A, where Mara runs');
  assert.equal(await a.read('a.txt'), 'one', 'nothing removed on A');
  assert.equal(await a.read('docs/b.txt'), 'two');
  await a.write('a.txt', 'one, later');
  await a.changed('a.txt');
  await calm();
  assert.equal(existsSync(b.root), false, 'a folder that went is not made again');
  await mkdir(b.root);
  b.sync.core.online('A'); // the next look (a link-up, a change of the agent or the rules) finds a folder there again
  await until(async () => await b.read('a.txt') === 'one, later' && await b.read('docs/b.txt') === 'two', 'the folder filled again');
  assert.equal(await a.read('docs/b.txt'), 'two');
});

test('a fresh look that loses its folder row during the walk tells no file under the old id', async () => {
  const { net, a, b } = await mirrored({ 'a.txt': 'one' });
  net.part(a, b);
  b.detach();
  const kv = new KvRepo(b.h.db);
  const key = `${MARA}:a.txt`;
  kv.delete('sync.home.folder', MARA);
  kv.delete('sync.home', key);
  const seen: string[] = [];
  const look = b.sync.core.kinds.get('home')!.refresh!((_, id) => { seen.push(id); });
  await Promise.resolve();
  assert.ok(kv.has('sync.home.folder', MARA));
  kv.delete('sync.home.folder', MARA);
  await look;
  assert.equal(kv.has('sync.home', key), false);
  assert.ok(!seen.includes(key));
});

test('a folder is alive only at the id that now owns its row', async () => {
  const { b } = await mirrored({ 'a.txt': 'one' });
  const folders = new Folders(b.h.services, b.sync.core.numbers, (home) => path.join(b.disk, path.basename(home)));
  const folder = folders.evaluate(MARA);
  assert.deepEqual([folder.mode, folders.alive(folder)], ['on', true]);
  const kv = new KvRepo(b.h.db);
  kv.set('sync.home.folder', 'ag_mara_moved', kv.get('sync.home.folder', MARA), b.h.clock.now()); // what numbers/restamp.ts does to the row
  kv.delete('sync.home.folder', MARA);
  assert.equal(folders.alive(folder), false);
  assert.equal(folders.alive({ ...folder, agentId: 'ag_mara_moved' }), true);
});

test('a project folder replaced by another one starts fresh: nothing is deleted, a file that differs stays beside, both get everything', async () => {
  const { a, b } = await mirrored({ 'a.txt': 'one', 'b.txt': 'two' });
  await rename(b.root, `${b.root}.old`);
  await mkdir(b.root);
  await b.write('a.txt', 'another a');
  await b.write('c.txt', 'three');
  await b.changed('');
  await until(async () => await a.read('c.txt') === 'three' && await b.read('b.txt') === 'two' && await a.read('a (from B).txt') === 'another a', 'both keep and get everything');
  await calm();
  for (const pc of [a, b]) {
    assert.deepEqual(await names(pc), ['a (from B).txt', 'a.txt', 'b.txt', 'c.txt'], pc.id);
    assert.equal(await pc.read('a.txt'), 'one', `${pc.id}: the version the homes had keeps the name`);
  }
});

test('a removed home gets and gives nothing more, keeps its project files and forgets its sign-ins; a device that is no home is refused', async () => {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B', 'C']);
  const b = await homePc(net, 'B', 'A', ['B', 'C']);
  const c = await homePc(net, 'C', 'A', ['B', 'C']);
  await a.write('a.txt', 'one');
  link(a, b); link(a, c); link(b, c);
  await until(async () => await b.read('a.txt') === 'one' && await c.read('a.txt') === 'one', 'the project on B and C');
  const onA = profile({ cookies: [cookie('sid', 'signed in on A')], origins: [] });
  await profileHooks.get(a.h.services.paths)!.closing(sessionOf(onA));
  const kept = path.join(c.data, 'share', `browser-${MARA}.in.bin`);
  await until(() => existsSync(kept), 'the sign-in waits on C');

  for (const pc of [a, b, c]) pc.mara('A', ['B']); // C is no home of Mara any more
  await until(() => !existsSync(kept), 'C forgot her sign-ins');
  await calm();
  const before = net.calls.length;
  await a.write('a.txt', 'two');
  await a.changed('a.txt');
  await until(async () => await b.read('a.txt') === 'two', 'the change on B');
  await c.write('only-c.txt', 'mine');
  await c.changed('only-c.txt');
  await calm();
  assert.equal(await c.read('a.txt'), 'one', 'C keeps its files, and gets no change');
  assert.equal(await a.read('only-c.txt'), undefined, 'nothing comes from C');
  assert.ok(net.calls.slice(before).every((call) => call.to !== 'C' || !JSON.stringify(call.params).includes('"k":"home"')), 'no home unit to C');
  await assert.rejects(servePiece(a.h.services, { op: 'home', agentId: MARA, rel: 'a.txt', offset: 0 }, 'C'), /at home on/);
  await assert.rejects(servePiece(a.h.services, { op: 'browser', agentId: MARA, sha: 'x', offset: 0 }, 'C'), /at home on/);
  assert.ok(unitCalls(net, 'home').length > 0);
});

test('a device whose rules close the folder to the agent mirrors nothing and says why once; opened, it takes what waited', async () => {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B']);
  const b = await homePc(net, 'B', 'A', ['B']);
  let verdict = 'ask';
  Object.assign(b.h.services, { security: { check: () => verdict } });
  await a.write('a.txt', 'one');
  link(a, b);
  await until(() => takeRepairNotes(a.h.services, MARA, 'main').some((note) => /changing files in .*home-project-of-mara is closed to me on B/.test(note)), 'the line on A');
  await calm();
  assert.equal(existsSync(b.root), false, 'nothing made or written on B');
  verdict = 'open';
  b.h.bus.emit('settings.updated', {} as never);
  await until(async () => await b.read('a.txt') === 'one', 'what waited, on the disk');
});

test('two agents with the same home project share one folder: its files come once, nothing doubles', async () => {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B']);
  const b = await homePc(net, 'B', 'A', ['B']);
  for (const pc of [a, b]) { pc.homes.set('ag_noor', pc.homes.get(MARA)!); pc.h.org.add({ ...pc.h.org.require(MARA), id: 'ag_noor', name: 'Noor' }); }
  await a.write('shared.md', 'for both');
  link(a, b);
  await until(async () => await b.read('shared.md') === 'for both', 'the file on B');
  await a.write('shared.md', 'changed');
  await a.changed('shared.md');
  await until(async () => await b.read('shared.md') === 'changed', 'the change on B');
  await calm();
  assert.deepEqual(await names(b), ['shared.md']);
  assert.deepEqual(await names(a), ['shared.md']);
});
