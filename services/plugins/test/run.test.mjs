// The daily run, day after day against a small GitHub of our own: when a version comes out, what ends a plugin and what
// never may, what two listings at once lead to, the guards before the list is written, and how little is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sayNotes } from '../comments.mjs';
import { sha256 } from '../file-list.mjs';
import { buildList, readMain } from '../list.mjs';
import { addDays } from '../rules.mjs';
import { listing, PAGE, STORE, world } from './fake-github.mjs';

const worlds = [];
const fresh = () => { const w = world(); worlds.push(w); return w; };
test.after(() => { for (const w of worlds) w.clean(); });
const ID = 'maria-k.my-day';
const FILE = `plugins/${ID}.json`;
const jan = (day) => `2027-01-${String(day).padStart(2, '0')}`;
const page = (text) => ({ 'index.html': `<title>My day</title>${text}\n` });

/** maria-k's plugin, in the store since 1 January. */
async function maria(files = page('one')) {
  const w = fresh();
  w.listed('maria-k', 'my-day', files, 7);
  await w.run(jan(1));
  return w;
}
const git = (w) => w.calls.filter(({ address }) => /\/git\/trees\/|raw\./.test(address)).length;

test('from the request to the list: the entry as the contract words it, and its file list', async () => {
  const w = fresh();
  w.repo('Maria-K/my-day', { 'index.html': '<h1>Hi</h1>\n', 'plugin.json': '{"title":"Hi"}\n' });
  await w.run(jan(1));
  assert.deepEqual(w.read('plugins.json'), { v: 1, run: 1, at: jan(1), plugins: [] });
  assert.equal(await w.answer(w.request('Maria-K', { [FILE]: listing('Maria-K/my-day') })), 'merged');
  await w.run(jan(2));
  const hash = '3b65b90a7aea4b33ea98b9c2f1ff44feccc2f9421e14af7efe028736b925f013';
  assert.deepEqual(w.read('plugins.json'), {
    v: 1, run: 2, at: jan(2), plugins: [{
      id: ID, repo: 'Maria-K/my-day', path: '', commit: w.head('maria-k/my-day'), hash, files: 2, bytes: 27, title: 'Hi',
      dashboard: true, program: false, internet: false, listed: jan(2), since: jan(2), installs: 0, votes: 0,
    }],
  });
  assert.equal(sha256(readFileSync(path.join(w.index, 'files', `${hash}.txt`))), hash);
});

test('a new version waits seven days, and the list says until when', async () => {
  const w = await maria();
  const first = w.head('maria-k/my-day');
  const second = w.push('maria-k/my-day', page('two'));
  for (let day = 2; day <= 8; day++) {
    await w.run(jan(day));
    assert.deepEqual([w.entry(ID).commit, w.entry(ID).next, w.entry(ID).since], [first, jan(9), jan(1)]);
  }
  await w.run(jan(9));
  const entry = w.entry(ID);
  assert.deepEqual([entry.commit, entry.next, entry.since, entry.listed], [second, undefined, jan(2), jan(1)]);
});

test('somebody who pushes every day still gets versions out, each a week later', async () => {
  const w = await maria();
  const pushed = { 1: w.head('maria-k/my-day') };
  for (let day = 2; day <= 20; day++) {
    pushed[day] = w.push('maria-k/my-day', page(`day ${day}`));
    await w.run(jan(day));
    assert.equal(w.entry(ID).commit, pushed[Math.max(1, day - 7)], `on day ${day}`);
  }
});

test('undone means gone: a version that was taken back never comes out, also not on the day it would have', async () => {
  const w = await maria();
  w.push('maria-k/my-day', page('stolen'));
  const stolen = w.head('maria-k/my-day');
  for (let day = 2; day <= 8; day++) await w.run(jan(day));
  const back = w.push('maria-k/my-day', page('one'));
  for (let day = 9; day <= 20; day++) {
    await w.run(jan(day));
    assert.equal(w.entry(ID).commit, back);
    assert.equal(w.entry(ID).next, undefined);
  }
  assert.notEqual(back, stolen);
});

test('back to a version that waits: what came after it is dropped, and it keeps its own day', async () => {
  const w = await maria();
  w.push('maria-k/my-day', page('good'));
  await w.run(jan(2));
  w.push('maria-k/my-day', page('stolen'));
  await w.run(jan(3));
  const good = w.push('maria-k/my-day', page('good'));
  await w.run(jan(4));
  assert.equal(w.entry(ID).next, jan(9));
  for (let day = 5; day <= 12; day++) { await w.run(jan(day)); assert.equal(w.entry(ID).commit === good, day >= 9, `on day ${day}`); }
  assert.equal(readdirSync(path.join(w.index, 'files')).length, 3); // the pin, the first version and the stolen one, which older lists may name
});

test('a later version that breaks a rule is not taken; its author hears it once, and the pin stands still', async () => {
  const w = await maria();
  const first = w.head('maria-k/my-day');
  w.push('maria-k/my-day', page('two'));
  await w.run(jan(2));
  w.push('maria-k/my-day', { ...page('three'), 'data.txt': { mode: '120000', content: '/etc/passwd' } });
  for (let day = 3; day <= 12; day++) {
    const { notes } = await w.run(jan(day));
    assert.equal(await sayNotes(w.hub(), STORE, notes), 0);
    assert.equal(w.entry(ID).commit, first, `on day ${day}`);
  }
  const said = w.said(7);
  assert.equal(said.split('====').length, 1);
  assert.match(said, /`data\.txt` is a link to another file/);
  assert.match(said, /The version in the store stays as it is/);
  const fixed = w.push('maria-k/my-day', page('four'));
  await w.run(jan(13));
  // the one before had waited long enough, and nobody took it back
  assert.equal(w.entry(ID).since, jan(2));
  await w.run(jan(20));
  assert.equal(w.entry(ID).commit, fixed);
});

test('a comment that did not get through is tried again on the next day', async () => {
  const w = await maria();
  w.push('maria-k/my-day', { 'README.md': 'x' });
  const { notes } = await w.run(jan(2));
  w.fault = (address, body, init) => (init.method === 'POST' && address.includes('/comments') ? new Response('', { status: 502 }) : undefined);
  assert.equal(await sayNotes(w.hub(), STORE, notes), 1);
  w.fault = undefined;
  assert.equal(await sayNotes(w.hub(), STORE, (await w.run(jan(3))).notes), 0);
  assert.match(w.said(7), /There is no page and no program/);
});

test('a later version cannot take the title of somebody else, and a title taken later stops nobody\'s updates', async () => {
  const w = await maria();
  w.listed('bob', 'notes', PAGE('Notes'), 8);
  await w.run(jan(2));
  w.push('bob/notes', PAGE('MY DΑY'));
  const { notes } = await w.run(jan(3));
  assert.match(notes[0].sentences[0], /already called `My day`/);
  assert.equal(w.entry('bob.notes').title, 'Notes');
  const next = w.push('maria-k/my-day', page('two'));
  await w.run(jan(4));
  await w.run(jan(11));
  assert.equal(w.entry(ID).commit, next);
});

test('another owner ends the plugin, also when the repository stays the same; it comes back with its owner', async () => {
  const w = await maria();
  const repo = [...w.repos.values()].find((one) => one.name === 'maria-k/my-day');
  const { owner } = repo;
  w.listed('bob', 'notes', PAGE('Notes'));
  await w.run(jan(2));
  Object.assign(repo, { owner: w.account('eve'), name: 'eve/my-day' });
  await w.run(jan(3));
  assert.equal(w.entry(ID), undefined);
  assert.equal(w.read('state/plugins.json').plugins[ID].owner, owner.id);
  Object.assign(repo, { owner, name: 'maria-k/my-day' });
  await w.run(jan(4));
  assert.equal(w.entry(ID).listed, jan(1));
});

test('private or gone ends it; its name taken by somebody else does not bring it back', async () => {
  const w = await maria();
  w.listed('bob', 'notes', PAGE('Notes'));
  await w.run(jan(2));
  const repo = [...w.repos.values()].find((one) => one.name === 'maria-k/my-day');
  repo.isPrivate = true;
  await w.run(jan(3));
  assert.equal(w.entry(ID), undefined);
  repo.isPrivate = false;
  await w.run(jan(4));
  assert.ok(w.entry(ID));
  repo.gone = true;
  await w.run(jan(5));
  assert.equal(w.entry(ID), undefined);
  w.repo('maria-k/my-day', page('one'), { owner: { ...w.account('maria-k'), id: 4711 } });
  await w.run(jan(6));
  assert.equal(w.entry(ID), undefined);
});

test('no clear answer never ends or changes an entry', async () => {
  const limit = { status: 403, headers: { 'x-ratelimit-remaining': '0' } };
  const odd = { data: { r0: null }, errors: [{ type: 'SERVICE_UNAVAILABLE', path: ['r0'] }] };
  const troubles = {
    'a server error': () => new Response('', { status: 502 }),
    'no connection': () => { throw new TypeError('fetch failed'); },
    'a timeout': () => { throw new DOMException('late', 'TimeoutError'); },
    'the limit': () => new Response('{}', limit),
    'an error that names no repository': () => new Response(JSON.stringify({ data: { r0: null }, errors: [{ type: 'NOT_FOUND' }] })),
    'an error of another kind': () => new Response(JSON.stringify(odd)),
    'nothing, and no error': () => new Response('{"data":{"r0":null}}'),
  };
  const w = await maria();
  const before = w.entry(ID);
  let day = 2;
  for (const [name, trouble] of Object.entries(troubles)) {
    w.fault = (address, body) => (body?.query?.includes('...R }') ? trouble() : undefined);
    await w.run(jan(day++));
    assert.deepEqual(w.entry(ID), before, name);
  }
  // a new version there, and only its files do not arrive, or arrive as something else
  w.push('maria-k/my-day', page('two'));
  for (const trouble of [() => new Response('', { status: 429 }), () => new Response('x'), () => new Response('<title>My day</title>TWO\n')]) {
    w.fault = (address) => (address.startsWith('https://raw.') ? trouble() : undefined);
    await w.run(jan(day++));
    assert.deepEqual(w.entry(ID), before);
  }
  w.fault = undefined;
  await w.run(jan(day));
  assert.equal(w.entry(ID).next, addDays(jan(day), 7));
});

test('a new login and a new repository name with the same number go on under the old id', async () => {
  const w = await maria();
  const repo = [...w.repos.values()].find((one) => one.name === 'maria-k/my-day');
  repo.owner.login = 'maria-new';
  repo.name = 'maria-new/day';
  w.push('maria-new/day', page('two'));
  await w.run(jan(2));
  assert.deepEqual([w.entry(ID).repo, w.entry(ID).next], ['maria-new/day', jan(9)]);
  await w.run(jan(9));
  assert.equal(w.entry(ID).since, jan(2));
});

test('a repository made anew by its owner goes on; what is new in it waits', async () => {
  const w = await maria();
  [...w.repos.values()].find((one) => one.name === 'maria-k/my-day').gone = true;
  w.repo('maria-k/my-day', page('one'));
  await w.run(jan(2));
  assert.deepEqual([w.entry(ID).commit, w.entry(ID).since], [w.head('maria-k/my-day'), jan(1)]);
  w.push('maria-k/my-day', page('two'));
  await w.run(jan(3));
  assert.equal(w.entry(ID).next, jan(10));
});

test('a file that now names another folder is a new version, and waits like one', async () => {
  const w = await maria();
  w.repo('maria-k/all', { 'my day/index.html': '<title>My day</title>other\n' });
  w.toMain({ [FILE]: listing('maria-k/all', 'my day') }, 9);
  await w.run(jan(2));
  assert.deepEqual([w.entry(ID).repo, w.entry(ID).path, w.entry(ID).next], ['maria-k/my-day', '', jan(9)]);
  await w.run(jan(9));
  assert.deepEqual([w.entry(ID).repo, w.entry(ID).path], ['maria-k/all', 'my day']);
});

test('two let in at once: the later one with the same title, and the sixth of one account, stay out', async () => {
  const w = fresh();
  w.listed('zoe', 'day', PAGE('My day'), 1);
  w.listed('adam', 'day', PAGE('My Day'), 2);
  for (let n = 1; n <= 6; n++) w.listed('bob', `p${n}`, PAGE(`Tool ${'abcdef'[n - 1]}`), 10 + n);
  const { notes } = await w.run(jan(1));
  const ids = w.read('plugins.json').plugins.map(({ id }) => id);
  assert.deepEqual(ids, ['bob.p1', 'bob.p2', 'bob.p3', 'bob.p4', 'bob.p5', 'zoe.day']);
  assert.deepEqual(notes.map(({ request, id }) => [request, id]), [[2, 'adam.day'], [16, 'bob.p6']]);
  assert.equal(w.read('state/plugins.json').plugins['adam.day'].owner, undefined, 'a listing never taken owns no name');
  // a place gets free
  w.toMain({ 'plugins/bob.p1.json': undefined });
  await w.run(jan(2));
  assert.ok(w.entry('bob.p6'));
});

test('main is judged again: a listing that got there past the request keeps no rule by that', async () => {
  const w = fresh();
  w.repo('maria-k/my-day', page('one'));
  w.account('eve');
  w.repo('eve/tool', PAGE('Tool'));
  w.toMain({ 'plugins/eve.my-day.json': listing('maria-k/my-day'), 'plugins/maria-k.tool.json': listing('eve/tool'), 'plugins/eve.broken.json': '{', 'plugins/README.md': 'x', 'plugins/Eve.X.json': listing('eve/tool') });
  await w.run(jan(1));
  assert.deepEqual(w.read('plugins.json').plugins, []);
});

test('its author takes it out, and in again: no new wait to jump, the same day in the entry, the same rules', async () => {
  const w = await maria();
  w.listed('bob', 'notes', PAGE('Notes'));
  w.push('maria-k/my-day', page('two'));
  await w.run(jan(2));
  w.toMain({ [FILE]: undefined });
  await w.run(jan(3));
  assert.equal(w.entry(ID), undefined);
  w.toMain({ [FILE]: listing('maria-k/my-day') }, 12);
  await w.run(jan(4));
  assert.deepEqual([w.entry(ID).listed, w.entry(ID).since, w.entry(ID).next], [jan(1), jan(1), jan(9)]);
});

test('out.json wins over everything, and an unreadable one stops the run', async () => {
  const w = await maria();
  w.listed('bob', 'notes', PAGE('Notes'));
  w.toMain({ 'out.json': `{ "v": 1, "out": [{ "id": "${ID}", "why": "harmful", "since": "${jan(2)}" }] }` });
  await w.run(jan(2));
  assert.deepEqual(w.read('plugins.json').plugins.map(({ id }) => id), ['bob.notes']);
  for (const bad of ['{', '{ "v": 2, "out": [] }', '{ "v": 1, "out": [{ "ID": "x" }] }']) {
    w.toMain({ 'out.json': bad });
    await assert.rejects(w.run(jan(3)));
  }
  assert.equal(w.read('plugins.json').run, 2);
});

test('a list that lost too much is not written, unless a person allows it', async () => {
  const w = fresh();
  const owners = Array.from({ length: 12 }, (_, n) => `user${String.fromCharCode(97 + n)}`);
  for (const [n, login] of owners.entries()) w.listed(login, 'tool', PAGE(`Tool ${'abcdefghjkmn'[n]}`));
  await w.run(jan(1));
  const hide = (count) => { let n = 0; for (const repo of w.repos.values()) if (repo.name.endsWith('/tool')) repo.isPrivate = n++ < count; };
  hide(5); // what one account at most can do
  await w.run(jan(2));
  assert.equal(w.read('plugins.json').plugins.length, 7);
  hide(0);
  await w.run(jan(3));
  hide(6);
  const before = readFileSync(path.join(w.index, 'plugins.json'), 'utf8');
  const state = readFileSync(path.join(w.index, 'state/plugins.json'), 'utf8');
  await assert.rejects(w.run(jan(4)), /would lose 6 of 12 plugins, so nothing was written/);
  assert.equal(readFileSync(path.join(w.index, 'plugins.json'), 'utf8'), before);
  assert.equal(readFileSync(path.join(w.index, 'state/plugins.json'), 'utf8'), state);
  await w.run(jan(4), { allowSmaller: true });
  assert.equal(w.read('plugins.json').plugins.length, 6);
  // authors who leave are no accident
  w.toMain(Object.fromEntries(owners.slice(6).map((login) => [`plugins/${login}.tool.json`, undefined])));
  await w.run(jan(5));
  assert.equal(w.read('plugins.json').plugins.length, 0);
});

test('a small store does not lose its last entry in silence', async () => {
  const w = await maria();
  [...w.repos.values()].find((one) => one.name === 'maria-k/my-day').isPrivate = true;
  await assert.rejects(w.run(jan(2)), /would lose 1 of 1/);
});

test('the newest listings wait when the list is full', () => {
  const version = { repo: 'a/b', path: '', commit: 'c', hash: 'h', files: 1, bytes: 1, title: 'T', dashboard: true, program: false, internet: false, seen: jan(1) };
  const rows = Object.fromEntries([3, 1, 2].map((n) => [`a.p${n}`, { pin: version, noted: [], listed: jan(n) }]));
  const args = { last: { run: 4, plugins: [] }, rows, listings: new Map(Object.keys(rows).map((id) => [id, {}])), out: new Set(), signals: { uses: {}, ratings: {} }, today: jan(9) };
  const whole = buildList(args);
  assert.deepEqual([whole.plugins.map(({ id }) => id), whole.waiting], [['a.p1', 'a.p2', 'a.p3'], 0]);
  const small = buildList({ ...args, limit: Buffer.byteLength(whole.text) - 1 });
  assert.deepEqual([small.plugins.map(({ id }) => id), small.waiting], [['a.p1', 'a.p2'], 1]);
  assert.ok(Buffer.byteLength(small.text) < Buffer.byteLength(whole.text));
  assert.deepEqual(JSON.parse(small.text).plugins, small.plugins);
});

test('only a changed folder is read: a quiet day costs three questions', async () => {
  const w = fresh();
  for (let n = 0; n < 60; n++) w.listed(`user${n}`, 'tool', PAGE(`Tool ${String.fromCharCode(97 + (n % 26))}${'x'.repeat(n)}`));
  w.listed('maria-k', 'all', { 'my-day/index.html': '<title>My day</title>', 'README.md': 'x' });
  w.toMain({ 'plugins/maria-k.all.json': listing('maria-k/all', 'my-day') }, 3);
  await w.run(jan(1));
  assert.equal(w.read('plugins.json').plugins.length, 61);
  w.calls.length = 0;
  await w.run(jan(2));
  assert.equal(git(w), 0);
  assert.ok(w.calls.length <= 3, `${w.calls.length} questions`);
  // a commit beside the plugin's folder: its files are known, the commit moves along
  w.calls.length = 0;
  const commit = w.push('maria-k/all', { 'my-day/index.html': '<title>My day</title>', 'README.md': 'y' });
  await w.run(jan(3));
  assert.equal(git(w), 0);
  assert.deepEqual([w.entry('maria-k.all').commit, w.entry('maria-k.all').next, w.entry('maria-k.all').since], [commit, undefined, jan(1)]);
});

test('a branch that moves while the run reads: the version is the one at the commit GitHub named first', async () => {
  const w = await maria();
  const second = w.push('maria-k/my-day', page('two'));
  w.after = (address, body) => { if (body?.query?.includes('...R }')) { w.after = undefined; w.push('maria-k/my-day', page('three')); } };
  await w.run(jan(2));
  const [noted] = w.read('state/plugins.json').plugins[ID].noted;
  assert.equal(noted.commit, second);
  assert.match(readFileSync(path.join(w.index, 'files', `${noted.hash}.txt`), 'utf8'), new RegExp(sha256(page('two')['index.html'])));
});

test('no time left: what was not read stays as it was, and is the first to be read next time', async () => {
  const w = fresh();
  const owners = ['anna', 'bea', 'carl', 'dora', 'emil', 'finn'];
  for (const login of owners) w.listed(login, 'tool', PAGE(`Tool of ${login}`));
  await w.run(jan(1));
  const forThree = () => { let n = 0; return { clock: () => n++, until: 3 }; };
  const waits = () => w.read('plugins.json').plugins.filter(({ next }) => next !== undefined).length;
  for (const day of [2, 3]) {
    for (const login of owners) w.push(`${login}/tool`, PAGE(`Tool of ${login}`, `day ${day}`));
    await w.run(jan(day), forThree());
    assert.equal(waits(), (day - 1) * 3);
  }
});

test('a file list stays two weeks longer than its version; every version in the list has its own', async () => {
  const w = await maria();
  const { hash } = w.entry(ID);
  const file = path.join(w.index, 'files', `${hash}.txt`);
  w.push('maria-k/my-day', page('two'));
  await w.run(jan(2));
  await w.run(jan(9));
  assert.notEqual(w.entry(ID).hash, hash);
  await w.run(jan(23));
  assert.ok(existsSync(file));
  await w.run(jan(24));
  assert.ok(!existsSync(file));
  assert.ok(existsSync(path.join(w.index, 'files', `${w.entry(ID).hash}.txt`)));
});

test('a branch that lost its state is no first run', async () => {
  for (const break_ of [(w) => rmSync(path.join(w.index, 'state/plugins.json')), (w) => rmSync(path.join(w.index, 'plugins.json')), (w) => writeFileSync(path.join(w.index, 'state/plugins.json'), '{')]) {
    const w = await maria();
    break_(w);
    await assert.rejects(w.run(jan(2)), /last good version/);
  }
});

test('installs and stars come from the rows; without an answer the old numbers stay', async () => {
  const w = await maria();
  let cursor = 'none';
  const { log } = await w.run(jan(2), { rows: async (after) => { cursor = after; throw new Error('the ratings answered 503'); } });
  assert.equal(cursor, undefined);
  assert.match(log.join('\n'), /stay as they were: the ratings answered 503/);
  assert.deepEqual([w.entry(ID).installs, w.entry(ID).votes], [0, 0]);
});

test('on main only plain files with the name of an id are read', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'plugins-main-'));
  try {
    mkdirSync(path.join(dir, 'plugins', 'a.folder.json'), { recursive: true });
    writeFileSync(path.join(dir, 'out.json'), '{"v":1,"out":[]}');
    writeFileSync(path.join(dir, 'plugins', '.gitkeep'), '');
    writeFileSync(path.join(dir, 'plugins', 'a.b.json'), listing('a/b'));
    assert.deepEqual([...readMain(dir).listings], [['a.b', { repo: 'a/b', path: '' }]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
