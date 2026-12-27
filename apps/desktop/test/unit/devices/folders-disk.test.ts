// A folder on this PC's disk as a source of the folder sync (devices/folders/disk.ts): nothing is ever lost or overwritten
// unseen, what cannot be read is said to be unread, and nothing leaves the root. Throwaway folders only.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { diskSource } from '../../../src/runtime/devices/folders/disk.ts';
import { OWN, WHY, type Source } from '../../../src/runtime/devices/folders/source.ts';

const sha = (text: string): string => (text ? createHash('sha256').update(text).digest('hex') : '');
const AT = Date.UTC(2026, 0, 2, 3, 4, 5);

function folder(t: TestContext, files: Record<string, string> = {}): { root: string; source: ReturnType<typeof diskSource>; read(rel: string): string | undefined } {
  const root = mkdtempSync(path.join(tmpdir(), 'folders-disk-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return { root, source: diskSource(root), read: (rel) => (existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), 'utf8') : undefined) };
}
/** Brings `next` and puts it where `now` is. */
async function bring(source: Source, rel: string, now: string, next: string, why: 'replaced' | 'deleted' | 'lost' = next ? 'replaced' : 'deleted') {
  if (next) { if (!await source.held(sha(next), next.length)) await source.append(sha(next), 0, Buffer.from(next)); assert.equal(await source.whole(sha(next)), true); }
  const aside = now ? await source.aside(rel, why, sha(now)) : '';
  return { aside, put: await source.put(rel, { expect: sha(now), sha: sha(next), at: AT, aside }) };
}

test('put: a new file, a newer version, a removal – with the version\'s own time, and the old ones set aside', async (t) => {
  const { root, source, read } = folder(t);
  const made = await bring(source, 'a/b/notes.md', '', 'one');
  assert.equal(read('a/b/notes.md'), 'one');
  assert.equal(statSync(path.join(root, 'a/b/notes.md')).mtimeMs, AT);
  const listed = (await source.list()).files.get('a/b/notes.md');
  assert.deepEqual(typeof made.put === 'object' && 'done' in made.put && made.put.entry, listed, 'what put says is what the next look sees');
  const replaced = await bring(source, 'a/b/notes.md', 'one', 'two');
  assert.equal(read('a/b/notes.md'), 'two');
  assert.equal(read(`${OWN}/${replaced.aside}`), 'one');
  const removed = await bring(source, 'a/b/notes.md', 'two', '');
  assert.equal(read('a/b/notes.md'), undefined);
  assert.match(removed.aside, /^trash\/000001-\d{4}-\d\d-\d\d\/a\/b\/notes\.md$/);
  assert.equal(read(`${OWN}/${removed.aside}`), 'two');
  assert.equal(existsSync(path.join(root, 'a')), false, 'folders that got empty go too');
  assert.deepEqual(readdirSync(path.join(root, OWN, 'parts')), []);
});

test('put: a content set aside a moment ago moves on to its new name; another one than that stays where it lies', async (t) => {
  const { source, read } = folder(t, { 'old.txt': 'one', 'other.txt': 'two', 'here.txt': 'here' });
  const { aside } = await bring(source, 'old.txt', 'one', '');
  assert.deepEqual(await source.put('new.txt', { expect: '', sha: sha('two'), at: AT, aside: '', from: aside }), 'gone');
  assert.equal(await source.put('new.txt', { expect: '', sha: sha('one'), at: AT, aside: '', from: 'trash/000001-2026-01-01/none.txt' }), 'gone');
  assert.equal(await source.put('here.txt', { expect: '', sha: sha('one'), at: AT, aside: '', from: aside }), 'changed');
  assert.deepEqual([read('new.txt'), read('here.txt'), read(`${OWN}/${aside}`)], [undefined, 'here', 'one']);
  const put = await source.put('sub/new.txt', { expect: '', sha: sha('one'), at: AT, aside: '', from: aside });
  assert.ok(typeof put === 'object' && 'done' in put);
  assert.deepEqual(put.entry, (await source.list()).files.get('sub/new.txt'));
  assert.deepEqual([read('sub/new.txt'), read(`${OWN}/${aside}`)], ['one', undefined], 'one content, one place');
});

test('put: anything else there than expected is left alone', async (t) => {
  const { source, read } = folder(t, { 'mine.txt': 'saved since', 'new.txt': 'made here' });
  assert.equal((await bring(source, 'mine.txt', 'old', 'theirs')).put, 'changed');
  assert.equal((await bring(source, 'new.txt', '', 'theirs')).put, 'changed');
  assert.equal((await bring(source, 'mine.txt', 'old', '')).put, 'changed');
  assert.equal((await bring(source, 'away.txt', 'old', '')).put, 'changed');
  assert.equal((await bring(source, 'no/folder/away.txt', 'old', '')).put, 'changed');
  assert.deepEqual([read('mine.txt'), read('new.txt')], ['saved since', 'made here']);
});

test('put: a folder where the file belongs, or a file where a folder belongs, blocks it and stays', async (t) => {
  const { source, read } = folder(t, { 'x/inner.txt': 'i', y: 'file' });
  assert.deepEqual((await bring(source, 'x', '', 'theirs')).put, { problem: WHY.blocked });
  assert.deepEqual((await bring(source, 'y/deeper.txt', '', 'theirs too')).put, { problem: WHY.blocked });
  assert.deepEqual([read('x/inner.txt'), read('y')], ['i', 'file']);
});

test('nothing leaves the root: no link is followed, listed or written through, no path climbs out', async (t) => {
  const outside = folder(t, { 'secret.txt': 'private' });
  const { root, source } = folder(t, { 'a.txt': 'a' });
  symlinkSync(outside.root, path.join(root, 'door'), 'junction');
  const listing = await source.list();
  assert.deepEqual([...listing.files.keys()], ['a.txt']);
  assert.equal(listing.problems.get('door'), WHY.link);
  assert.ok(listing.unread.includes('door'), 'files known below it are not gone');
  assert.deepEqual((await bring(source, 'door/secret.txt', 'private', 'mine')).put, { problem: WHY.blocked });
  assert.equal(await source.read('door/secret.txt', 0), undefined);
  assert.equal(await source.hash('door/secret.txt'), undefined);
  for (const rel of ['../up.txt', 'a/../../up.txt', '/etc/x', 'C:/x', 'a\\..\\x', '.git/config', `${OWN}/mark`, '']) {
    assert.equal(await source.read(rel, 0), undefined, rel);
    const put = await source.put(rel, { expect: '', sha: sha('theirs'), at: AT, aside: '' });
    assert.ok(typeof put === 'object' && 'problem' in put, rel);
  }
  assert.equal(outside.read('secret.txt'), 'private');
});

test('list: .git, node_modules, clutter and the own folder stay out; names another system cannot hold are named', async (t) => {
  const { source } = folder(t, { 'a.txt': 'a', '.git/config': 'g', 'sub/node_modules/x.js': 'x', 'sub/.DS_Store': 'd', 'sub/ok.txt': 'o', '.env': 'e' });
  await source.setMark('m');
  const listing = await source.list();
  assert.deepEqual([...listing.files.keys()].sort(), ['.env', 'a.txt', 'sub/ok.txt']);
  assert.deepEqual([...listing.problems], []);
  for (const name of ['con', 'a:b', 'dot.', 'space ', 'q?']) {
    const put = await source.put(`sub/${name}`, { expect: '', sha: sha('x'), at: AT, aside: '' });
    assert.deepEqual(put, { problem: WHY.name }, name);
  }
});

test('names: the same name in other letters is a clash, for a file and for a folder on the way', async (t) => {
  const { root, source, read } = folder(t, { 'Docs/Read.txt': 'mine' });
  const insensitive = existsSync(path.join(root, 'docs'));
  const file = (await bring(source, 'Docs/read.txt', '', 'theirs')).put;
  const below = (await bring(source, 'docs/other.txt', '', 'theirs')).put;
  assert.equal(read('Docs/Read.txt'), 'mine');
  if (insensitive) {
    assert.deepEqual([file, below], [{ problem: WHY.clash }, { problem: WHY.clash }]);
    assert.deepEqual([...(await source.list()).files.keys()], ['Docs/Read.txt']);
  } else {
    const listing = await source.list();
    assert.deepEqual([...listing.files.keys()], [], 'both stand here, neither can travel');
    assert.ok(listing.unread.includes('Docs') && listing.unread.includes('docs'), 'and neither counts as deleted');
  }
});

test('names: a decomposed name on the disk is the composed one everywhere else', async (t) => {
  const { source, root } = folder(t, { ['Cafe\u0301/re\u0301sume\u0301.txt']: 'one' });
  assert.deepEqual([...(await source.list()).files.keys()], ['Caf\u00e9/r\u00e9sum\u00e9.txt']);
  assert.equal((await source.hash('Caf\u00e9/r\u00e9sum\u00e9.txt'))?.sha, sha('one'));
  const { put } = await bring(source, 'Caf\u00e9/r\u00e9sum\u00e9.txt', 'one', 'two');
  assert.ok(typeof put === 'object' && 'done' in put);
  assert.equal(readdirSync(root).filter((name) => name !== OWN).length, 1, 'no second folder beside it');
  assert.deepEqual([...(await source.list()).files.keys()], ['Caf\u00e9/r\u00e9sum\u00e9.txt']);
});

test('hash: a file just written is looked at again, an old one is not', async (t) => {
  const { source } = folder(t, { 'now.txt': 'now' });
  assert.equal((await source.hash('now.txt'))?.entry.stamp, '');
  await bring(source, 'old.txt', '', 'old');
  assert.deepEqual((await source.hash('old.txt'))?.entry, (await source.list()).files.get('old.txt'));
  assert.equal(await source.hash('none.txt'), undefined);
});

test('mark: a root that is not there says so, one that was never marked has none, and one where nothing could travel says that too', async (t) => {
  const { root, source } = folder(t, { 'desktop.ini': 'stays here' });
  assert.deepEqual(await source.mark(), { bare: true });
  mkdirSync(path.join(root, 'sub'));
  assert.deepEqual(await source.mark(), {});
  await source.setMark('f.1');
  assert.deepEqual(await source.mark(), { text: 'f.1' });
  rmSync(root, { recursive: true });
  assert.ok('missing' in await source.mark());
  await assert.rejects(source.list());
});

test('mark: one that cannot be read, because it changes or a virus scanner holds it, is read once more a moment later', async (t) => {
  const { root, source } = folder(t);
  const mark = path.join(root, OWN, 'mark');
  mkdirSync(mark, { recursive: true }); // no program reads a folder as a file
  assert.deepEqual(await source.mark(), { missing: 'The folder cannot be read now.' });
  setTimeout(() => { rmSync(mark, { recursive: true }); writeFileSync(mark, 'f.1'); }, 50);
  assert.deepEqual(await source.mark(), { text: 'f.1' });
});

test('parts: a transfer goes on where it stopped, a wrong one is thrown away, a full disk takes none', async (t) => {
  const { root, source } = folder(t);
  const text = 'abcdefgh';
  await source.append(sha(text), 0, Buffer.from('abcd'));
  assert.equal(await source.held(sha(text), 8), 4);
  assert.equal(await diskSource(root).held(sha(text), 8), 4, 'after a restart too');
  await assert.rejects(source.append(sha(text), 2, Buffer.from('cd')));
  assert.equal(await source.whole(sha(text)), false);
  assert.equal(await source.held(sha(text), 8), 0);
  assert.equal(await diskSource(root, async () => 1024).held(sha(text), 8), 'full');
});

test('parts: one that is also the name of a placed file is never written into', async (t) => {
  const { root, source, read } = folder(t, { 'a.txt': 'abcd' });
  await source.setMark('m');
  linkSync(path.join(root, 'a.txt'), path.join(root, OWN, 'parts', sha('abcdefgh')));
  assert.equal(await source.held(sha('abcdefgh'), 8), 0);
  linkSync(path.join(root, 'a.txt'), path.join(root, OWN, 'parts', sha('other')));
  writeFileSync(path.join(root, 'b.txt'), 'other');
  assert.equal(await source.copy('b.txt', sha('other')), true);
  assert.equal(read('a.txt'), 'abcd');
});

test('back: only the very content that was set aside returns, and only where nothing is', async (t) => {
  const { source, read } = folder(t);
  await bring(source, 'a.txt', '', 'one');
  const { aside } = await bring(source, 'a.txt', 'one', 'two');
  await source.back('a.txt', aside, sha('one'));
  assert.equal(read('a.txt'), 'two');
  await bring(source, 'a.txt', 'two', '');
  await source.back('a.txt', aside, sha('two'));
  assert.equal(read('a.txt'), undefined, 'an older copy in that place is not the one');
  await source.back('a.txt', aside, sha('one'));
  assert.equal(read('a.txt'), 'one');
});

test('trash: a file deleted more than once on one day is there with every content it had, in the one folder of that day', async (t) => {
  const { root, source, read } = folder(t);
  const went: string[] = [];
  for (const text of ['one', 'two', 'three', 'two']) {
    await bring(source, 'sub/a.txt', '', text);
    const { aside, put } = await bring(source, 'sub/a.txt', text, '');
    assert.ok(typeof put === 'object' && 'done' in put);
    went.push(aside);
  }
  assert.deepEqual(went.map((aside) => read(`${OWN}/${aside}`)), ['one', 'two', 'three', 'two']);
  assert.equal(readdirSync(path.join(root, OWN, 'trash')).length, 1, 'a file that comes and goes all day pushes no older day out');
});
test('trash: a dropped version has its own name, a file and a folder of one name both fit, the oldest days go by number', async (t) => {
  const { root, source, read } = folder(t, { 'a.txt': 'one' });
  const lost = await source.aside('sub/a.txt', 'lost', sha('one'));
  assert.match(lost, new RegExp(`/sub/a \\(${sha('one').slice(0, 8)}\\)\\.txt$`));
  const first = (await bring(source, 'a.txt', 'one', '')).aside;
  await bring(source, 'a.txt/below.txt', '', 'two');
  const second = (await bring(source, 'a.txt/below.txt', 'two', '')).aside;
  assert.deepEqual([read(`${OWN}/${first}`), read(`${OWN}/${second}`)], ['one', 'two']);
  assert.notEqual(first.split('/')[1], second.split('/')[1]);
  for (let n = 3; n <= 33; n++) mkdirSync(path.join(root, OWN, 'trash', `${String(n).padStart(6, '0')}-1999-01-01`)); // a clock that is wrong
  writeFileSync(path.join(root, OWN, 'parts', sha('keep')), 'ke');
  writeFileSync(path.join(root, OWN, 'parts', sha('drop')), 'dr');
  await source.tidy(new Set([sha('keep')]));
  assert.deepEqual(readdirSync(path.join(root, OWN, 'trash')).length, 30);
  assert.equal(existsSync(path.join(root, OWN, 'trash', '000033-1999-01-01')), true);
  assert.deepEqual(readdirSync(path.join(root, OWN, 'parts')), [sha('keep')]);
});
