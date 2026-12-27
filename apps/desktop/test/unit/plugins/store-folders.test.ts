// The folders both sides of the plugin store are tested with (services/plugins/test/folders): the app reads each one as the
// program that keeps the store does, works out the same hash, and gives its program the mark it would have when installed.
// Owns: these assertions only. Never: changes one of those folders, or bends an expectation to fit.

import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readCode } from '../../../src/runtime/plugins/fingerprint.ts';
import { line, parseManifest } from '../../../src/runtime/plugins/folder.ts';
import { accessIn } from '../../../src/runtime/plugins/store/access.ts';
import { contentsOf } from '../../../src/runtime/plugins/store/folder-files.ts';
import { foldersOf, listText, markOf, pathFits, readFilesList, sha256, standApart, type StoreFile } from '../../../src/runtime/plugins/store/files-list.ts';
import { world } from './code-helpers.ts';

const FOLDERS = path.join(import.meta.dirname, '..', '..', '..', '..', '..', 'services', 'plugins', 'test', 'folders');
interface Expected { shows: string; name: string; read: { title: string; about?: string; icon?: string; dashboard: boolean; program: boolean; internet: boolean }; files: number; bytes: number; hash: string }
const cases = readdirSync(FOLDERS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const expected = (name: string): Expected => JSON.parse(readFileSync(path.join(FOLDERS, name, 'expected.json'), 'utf8')) as Expected;

/** The list of a folder's files as the contract writes it. */
async function filesOf(folder: string): Promise<StoreFile[]> {
  const { files } = await contentsOf(folder);
  return [...files.keys()].sort().map((file) => { const bytes = readFileSync(path.join(folder, file)); return { path: file, size: bytes.length, sha256: sha256(bytes) }; });
}
/** The store shows 60 characters of a title and 200 of what a plugin says of itself, a row of the app 80 and 400. */
const short = (words: string | undefined, max: number): string | undefined => words && line(words, max);

test('there are folders to compare', () => { assert.ok(cases.length >= 24, String(cases.length)); });

for (const name of cases) {
  const want = expected(name);
  test(`${name}: ${want.shows}`, async (t) => {
    const w = world(t, { trust: false });
    const folder = path.join(FOLDERS, name, 'plugin');
    cpSync(folder, w.dir(want.name), { recursive: true });
    const files = await filesOf(folder);
    assert.deepEqual([files.length, files.reduce((sum, file) => sum + file.size, 0), sha256(Buffer.from(listText(files)))], [want.files, want.bytes, want.hash]);
    assert.deepEqual(readFilesList(Buffer.from(listText(files)), want), files);

    const { dashboard, program, internet } = want.read;
    assert.deepEqual(accessIn(folder, files), { dashboard, program, internet });
    if (!dashboard && !program) return; // no plugin, and so not in the list
    const [info] = await w.plugins.list();
    assert.equal(short(info.title, 60), want.read.title);
    const manifest = parseManifest(files.some((file) => file.path === 'plugin.json') ? readFileSync(path.join(folder, 'plugin.json'), 'utf8').replace(/^\ufeff/, '') : '{}');
    assert.equal(short('value' in manifest ? manifest.value?.about : undefined, 200), want.read.about);
    if (program) assert.equal(markOf(files), (await readCode(folder))?.mark, 'the mark from the list is the mark from the disk');
  });
}

test('the mark from the list is the one of the disk also for names that sort differently', async (t) => {
  const w = world(t, { trust: false, files: { 'x/plugin.js': '1', 'x/a/b.js': '2', 'x/a.js': '3', 'x/a-b.js': '4', 'x/A2.js': '5', 'x/lib/Z.js': '6', 'x/lib/a.txt': '7', 'x/plugin.json': '{}' } });
  assert.equal(markOf(await filesOf(w.dir('x'))), (await readCode(w.dir('x')))?.mark);
});

test('only paths that Windows, macOS and Linux keep as they are, inside the folder', () => {
  for (const good of ['a', 'index.html', 'a/b/c.js', 'My Day 2.png', '.hidden', 'a/b/c/d/e/f/g/h', 'com.js', 'null.txt']) assert.equal(pathFits(good), true, good);
  for (const bad of ['', '/', '/a', 'a/', 'a//b', '.', '..', '../a', 'a/../b', 'a/./b', 'C:/a', 'a:b', 'a\\b', 'a\nb', 'ä.txt', ' a', 'a ', 'a.', 'a/b.', 'nul', 'NUL.txt', 'a/con', 'com1.js', 'lpt9', 'a*b', 'a?b', 'a/b/c/d/e/f/g/h/i', 'x'.repeat(101), `${'x'.repeat(90)}/${'x'.repeat(90)}`]) {
    assert.equal(pathFits(bad), false, JSON.stringify(bad));
  }
});

test('no two names Windows takes for one, and no file where a folder has to be', () => {
  assert.equal(standApart(['a/x', 'a/y', 'b']), true);
  for (const bad of [['a', 'A'], ['a/x', 'a/X'], ['a', 'a/x'], ['A', 'a/x'], ['a/x', 'A/y']]) assert.equal(standApart(bad), false, bad.join(' '));
  assert.deepEqual(foldersOf(['a/b/c.js', 'a/d.js', 'e']), ['a', 'a/b']);
});

test('a list of files is read only when it is written exactly so', () => {
  const line = (file: string, size = 1): string => `${'a'.repeat(64)} ${size} ${file}\n`;
  const read = (text: string | Buffer, files: number, bytes = files): unknown => readFilesList(Buffer.from(text as string), { hash: sha256(Buffer.from(text as string)), files, bytes });
  assert.ok(read(line('a') + line('b'), 2));
  for (const [why, text, files] of [
    ['no last line end', line('a') + line('b').trimEnd(), 2], ['CRLF', line('a').replace('\n', '\r\n'), 1], ['a BOM', `\ufeff${line('a')}`, 1], ['not in order', line('b') + line('a'), 2],
    ['twice', line('a') + line('a'), 2], ['an empty line', `${line('a')}\n`, 1], ['outside', line('../a'), 1], ['a sign', line('a').replace(' 1 ', ' +1 '), 1], ['a zero in front', line('a').replace(' 1 ', ' 01 '), 1],
    ['two blanks', line('a').replace(' 1 ', '  1 '), 1], ['a big hash', line('a').replaceAll('a'.repeat(64), 'A'.repeat(64)), 1], ['nothing', '', 0], ['git\'s folder', line('.git/config'), 1], ['modules', line('node_modules/x.js'), 1],
  ] as const) assert.equal(read(text, files), undefined, why);
  assert.equal(readFilesList(Buffer.from(line('a')), { hash: 'b'.repeat(64), files: 1, bytes: 1 }), undefined, 'another hash');
});
