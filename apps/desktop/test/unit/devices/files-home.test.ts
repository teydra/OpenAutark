// The plain rules of the root home:<agent> of the one file engine (devices/files/roots.ts, scan.ts, hooks.ts; the kind
// that uses them: devices/sync/kinds/home.ts): which paths travel, the walk, one file's look, a folder's identity and the
// guard; the rule 'keep both' on a file's own version vector and the name of the version kept beside; what the mirror
// before the units agreed on counts once, for the very folder it was kept for (home-take.ts firstVv).

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Guard, ROOTS, bumpVv, copyName, decide, dominates, joinVv, look, rootId, walk } from '../../../src/runtime/devices/files/index.ts';
import { firstVv } from '../../../src/runtime/devices/sync/kinds/home-take.ts';
import type { Folder } from '../../../src/runtime/devices/sync/kinds/home-folder.ts';

const HOME = ROOTS.home;
const carried = (rel: string) => HOME.carries(rel);
const made: string[] = [];
const tmp = async (prefix: string) => { const dir = await mkdtemp(path.join(os.tmpdir(), prefix)); made.push(dir); return dir; };
after(async () => { for (const dir of made) await rm(dir, { recursive: true, force: true }).catch(() => undefined); });
const v = (sha: string, vv: Record<string, number>) => ({ sha, vv });

test('a project carries its files, never .git, node_modules, .venv, __pycache__, a part file or a path that climbs', () => {
  for (const rel of ['a.txt', 'src/deep/x.ts', '.env', '.github/workflows/ci.yml']) assert.equal(carried(rel), true, rel);
  for (const rel of ['', '.git/config', 'web/node_modules/x/index.js', '.venv/bin/python', 'lib/__pycache__/a.pyc', '../up.txt', 'a/../b', 'a//b', 'C:/x', 'a\\b', 'a.txt.1234.autark-part', 'aux.txt', 'src/CON', 'a<b.txt', 'trailing.', 'trailing ']) assert.equal(carried(rel), false, rel);
  assert.equal(HOME.maxBytes, 256 * 1024 * 1024, 'a larger file stays on its device');
});

test('the walk lists carried files only and never enters a skipped folder', async () => {
  const root = await tmp('home-walk-');
  for (const rel of ['a.txt', 'src/b.ts', '.git/HEAD', 'node_modules/p/i.js', 'src/__pycache__/c.pyc', 'x.txt.9.autark-part']) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), rel);
  }
  assert.deepEqual((await walk(root, HOME)).sort(), ['a.txt', 'src/b.ts']);
});

test('a look hashes a file only when its size or time moved', async () => {
  const root = await tmp('home-look-');
  await writeFile(path.join(root, 'a.txt'), 'one');
  const guard = new Guard(root, HOME);
  const first = await look(root, 'a.txt', undefined, guard) as { sha: string; size: number; mtime: number };
  assert.equal(first.sha.length, 64);
  assert.equal(await look(root, 'a.txt', first, guard), first, 'unchanged: the same entry, no hash');
  await writeFile(path.join(root, 'a.txt'), 'two!');
  assert.notEqual((await look(root, 'a.txt', first, guard) as typeof first).sha, first.sha);
  assert.equal(await look(root, 'none.txt', first, guard), 'gone');
  assert.equal(await look(root, 'no/such/folder/x.txt', undefined, guard), 'gone');
  assert.equal(await look(root, '.git/config', undefined, guard), 'skip');
  await mkdir(path.join(root, 'now-a-folder'));
  assert.equal(await look(root, 'now-a-folder', first, guard), 'skip', 'a folder where a file was is no deletion');
});

test('a look says the size its hash covers, also of a file that grows meanwhile', async () => {
  const root = await tmp('home-grows-');
  const file = path.join(root, 'run.log');
  const guard = new Guard(root, HOME);
  const ok = guard.ok.bind(guard);
  guard.ok = async (rel) => { await appendFile(file, ' two'); return ok(rel); }; // asked between the file's size and its hash
  await writeFile(file, 'one');
  const { sha, size } = await look(root, 'run.log', undefined, guard) as { sha: string; size: number };
  assert.deepEqual({ sha, size }, { sha: createHash('sha256').update('one two').digest('hex'), size: 7 });
});

test('one decision per file on its own vector: what saw the other comes or stays; both changed without seeing – both stay', () => {
  assert.equal(decide(v('a', { 1: 1 }), v('a', { 2: 1 })), 'same', 'the same content: the vectors join');
  assert.equal(decide(v('', {}), v('', { 1: 2 })), 'same');
  assert.equal(decide(v('a', { 1: 1 }), v('b', { 1: 1, 2: 1 })), 'take', 'changed there after mine');
  assert.equal(decide(v('a', { 1: 1 }), v('d', { 1: 1, 2: 3 })), 'take', 'changed there three times while I was off: still taken, never doubled');
  assert.equal(decide(v('', {}), v('b', { 2: 1 })), 'take', 'new there');
  assert.equal(decide(v('a', { 1: 1 }), v('', { 1: 1, 2: 1 })), 'take', 'removed there after mine: the removal comes');
  assert.equal(decide(v('b', { 1: 2 }), v('a', { 1: 1 })), 'keep', 'mine saw theirs: mine stays and goes back');
  assert.equal(decide(v('b', { 1: 1, 2: 1 }), v('', { 1: 1, 3: 1 })), 'keep', 'removed there without seeing my change: the change stays');
  assert.equal(decide(v('', { 1: 1, 2: 1 }), v('c', { 1: 1, 3: 1 })), 'take', 'removed here, changed there: the change comes');
  assert.equal(decide(v('b', { 1: 1, 2: 1 }), v('c', { 1: 1, 3: 1 })), 'aside', 'both changed it offline: both stay');
  assert.equal(decide(v('b', { 2: 1 }), v('c', { 3: 1 })), 'aside', 'never met: both stay');
  assert.equal(decide(v('b', { 0: 1 }), v('c', { 0: 1 })), 'aside', 'the same vector with other content never overwrites');
  assert.equal(dominates({ 1: 2 }, { 1: 2 }), false);
  assert.deepEqual(joinVv({ 1: 2, 2: 1 }, { 1: 1, 3: 4 }), { 1: 2, 2: 1, 3: 4 });
  assert.deepEqual(bumpVv({ 1: 2 }, 3), { 1: 2, 3: 1 });
});

test('the version kept beside is named after the device that wrote it', () => {
  assert.equal(copyName('notes.md', 'Tower'), 'notes (from Tower).md');
  assert.equal(copyName('src/deep/a.test.ts', 'Notebook'), 'src/deep/a.test (from Notebook).ts');
  assert.equal(copyName('.env', 'Tower'), '.env (from Tower)');
  assert.equal(copyName('Makefile', 'My/PC:1'), 'Makefile (from My PC 1)');
});

test('what the mirror before the units agreed on counts once, only for the very folder it was kept for', async () => {
  const data = await tmp('home-index-');
  const folder: Folder = { agentId: 'ag_1', mode: 'fresh', home: '/p/one', root: '/p/one', key: '/p/one', id: '1:7', why: '' };
  await mkdir(path.join(data, 'share'));
  const file = path.join(data, 'share', `project-${createHash('sha256').update(folder.key).digest('hex').slice(0, 24)}.json`);
  await writeFile(file, JSON.stringify({ home: '/p/one', id: '1:7', files: {}, agreed: { B: { 'a.txt': 'aaa', 'b.txt': 'bbb' } } }));
  const first = firstVv(data, folder, 2);
  assert.deepEqual(first('a.txt', 'aaa'), { 0: 1 }, 'what both had: one version every home had');
  assert.deepEqual(first('b.txt', 'ccc'), { 0: 1, 2: 1 }, 'changed here since: one more change of this device');
  assert.deepEqual(first('new.txt', 'ddd'), { 2: 1 }, 'never agreed: it stands alone');
  assert.deepEqual(firstVv(data, { ...folder, id: '1:8' }, 2)('a.txt', 'aaa'), { 2: 1 }, 'another folder under the same path');
  assert.deepEqual(firstVv(undefined, folder, 2)('a.txt', 'aaa'), { 2: 1 });
});

test('a folder has an identity: the same path with another folder is another one, no folder is none', async () => {
  const base = await tmp('home-id-');
  const root = path.join(base, 'p');
  assert.equal(rootId(root), undefined);
  await mkdir(root);
  const first = rootId(root);
  assert.ok(first);
  assert.equal(rootId(root), first);
  const oldRoot = path.join(base, 'renamed');
  await rename(root, oldRoot);
  await mkdir(root);
  assert.equal(rootId(oldRoot), first, 'the original directory remains live under its renamed path');
  const replacement = rootId(root);
  assert.ok(replacement);
  assert.notEqual(replacement, first, 'the replacement exists alongside the original');
  await writeFile(path.join(base, 'file'), 'x');
  assert.equal(rootId(path.join(base, 'file')), undefined);
});

test('the guard lets no path leave the folder through a link or junction', async () => {
  const base = await tmp('home-guard-');
  const root = path.join(base, 'p');
  await mkdir(path.join(root, 'real/deep'), { recursive: true });
  await mkdir(path.join(base, 'outside'));
  await writeFile(path.join(base, 'outside', 'secret.txt'), 'x');
  await symlink(path.join(base, 'outside'), path.join(root, 'linked'), 'junction');
  const guard = new Guard(root, HOME);
  assert.equal(await guard.ok('a.txt'), true);
  assert.equal(await guard.ok('real/deep/a.txt'), true);
  assert.equal(await guard.ok('real/new/folder/a.txt'), true, 'folders that are not there yet');
  assert.equal(await guard.ok('linked/secret.txt'), false);
  assert.equal(await guard.ok('linked/new/a.txt'), false);
  assert.equal(await guard.ok('../outside/secret.txt'), false);
  assert.equal(await look(root, 'linked/secret.txt', undefined, guard), 'skip');
  assert.equal(await look(root, 'linked/none.txt', undefined, guard), 'skip', 'nothing behind a link reads as gone');
  assert.deepEqual(await walk(root, HOME), []);
});
