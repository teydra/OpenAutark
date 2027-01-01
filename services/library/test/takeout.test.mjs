// takeout.mjs on a made-up library in memory: GitHub (branch, release, runs) and Firestore (libshare) answered by one fake
// fetch that also notes every change in its order. Nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { pack } from '../build.mjs';
import { sha256, shareMark } from '../index-store.mjs';
import { keyOf } from '../intake.mjs';
import { main, planTakeout } from '../takeout.mjs';

const roots = [];
const tmp = () => { const dir = mkdtempSync(path.join(tmpdir(), 'takeout-test-')); roots.push(dir); return dir; };
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

const { project } = JSON.parse(readFileSync(new URL('../../../apps/desktop/resources/feedback/receiver.json', import.meta.url), 'utf8'));
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ACCOUNT = JSON.stringify({ project_id: project, client_email: 'takeout@example.invalid', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const PUB = Buffer.alloc(32, 7).toString('base64');
const OTHER_PUB = Buffer.alloc(32, 8).toString('base64');
const { key16: KEY } = keyOf(PUB);

const row = (id, over = {}) => ({ id, kind: 'skill', name: id, description: `The ${id} skill – ä, 漢, "quoted".`, license: 'MIT', author: 'acme', repo: 'acme/skills', path: `skills/${id}`, commit: 'c'.repeat(40), hash: sha256(id), files: [], ghStars: 3, stars: 0, votes: 0, uses: 0, flags: '', updated: '2026-12-01', ...over });
const ENTRIES = [row('team-note', { kind: 'note', repo: '', path: 'shared/note/team-note', commit: '', owner: KEY }), row('pdf'), row('bad', { votes: 2 }), row('helper')];
const SECRET = 'the text nobody may print';

/** A library as it is live. `fail(method, url)` may answer a call itself; `changes` notes what was written, in order. */
function library({ entries = ENTRIES, docs = [], fail = () => undefined, runs = [] } = {}) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const changes = [];
  const put = (map, value) => { const sha = createHash('sha1').update(`${map.size}${JSON.stringify(value)}`).digest('hex'); map.set(sha, value); return sha; };
  const gz = pack(1000, entries);
  const files = {
    'catalog-meta.json': `${JSON.stringify({ v: 1, built: 1000, sha256: sha256(gz), bytes: gz.length, count: entries.length })}\n`,
    'notes/bad.json': '[]', 'notes/pdf.json': '[]', 'state/repos.json': '{"repos":{}}',
    'shared/note/team-note/SKILL.md': SECRET, 'shared/note/team-note/a.md': 'x', 'shared/note/team-note-2/SKILL.md': 'another',
  };
  const tree = put(trees, Object.fromEntries(Object.entries(files).map(([name, text]) => [name, put(blobs, text)])));
  const state = { head: put(commits, { tree, parents: [] }), assets: [{ id: 1, name: 'catalog.json.gz', bytes: gz }], docs: [...docs] };
  let nextAsset = 2;
  const answer = (value, status = 200) => new Response(Buffer.isBuffer(value) ? value : JSON.stringify(value), { status });
  const none = () => answer({}, 404);
  const fileOf = (name, sha = state.head) => blobs.get(trees.get(commits.get(sha).tree)[name]);

  function github(method, route, body) {
    let m;
    if (route === '/git/ref/heads/library-index') return answer({ object: { sha: state.head } });
    if (method === 'PATCH' && route === '/git/refs/heads/library-index') {
      const { sha, force } = JSON.parse(body);
      if (force || commits.get(sha).parents[0] !== state.head) return answer({}, 422);
      state.head = sha; changes.push('branch');
      return answer({});
    }
    if (method === 'POST' && route === '/git/trees') {
      const { base_tree: base, tree: items } = JSON.parse(body);
      const next = { ...trees.get(base) };
      for (const item of items) { if (item.sha === null) delete next[item.path]; else next[item.path] = put(blobs, item.content); }
      return answer({ sha: put(trees, next) });
    }
    if (method === 'POST' && route === '/git/commits') return answer({ sha: put(commits, JSON.parse(body)) });
    if ((m = route.match(/^\/git\/commits\/(\w+)$/))) return answer({ tree: { sha: commits.get(m[1]).tree } });
    if ((m = route.match(/^\/git\/trees\/(\w+)\?recursive=1$/))) return answer({ truncated: false, tree: Object.entries(trees.get(m[1])).map(([name, sha]) => ({ path: name, type: 'blob', sha })) });
    if ((m = route.match(/^\/git\/blobs\/(\w+)$/))) return answer({ content: Buffer.from(blobs.get(m[1])).toString('base64') });
    if (route === '/releases/tags/library-catalog') return answer({ id: 9, assets: state.assets.map(({ id, name }) => ({ id, name })) });
    if ((m = route.match(/^\/releases\/9\/assets\?name=(.+)$/))) {
      const asset = { id: nextAsset++, name: m[1], bytes: Buffer.from(body) };
      state.assets.push(asset); changes.push('upload');
      return answer({ id: asset.id, size: asset.bytes.length });
    }
    if ((m = route.match(/^\/releases\/assets\/(\d+)$/))) {
      const asset = state.assets.find((item) => item.id === Number(m[1]));
      if (method === 'DELETE') { state.assets = state.assets.filter((item) => item !== asset); return new Response(null, { status: 204 }); }
      if (method === 'PATCH') { asset.name = JSON.parse(body).name; changes.push('asset'); return answer({}); }
      return answer(asset.bytes);
    }
    if (route.startsWith('/actions/workflows/library.yml/runs')) return answer({ workflow_runs: runs });
    throw new Error(`the fake GitHub does not know ${method} ${route}`);
  }

  function firestore(method, url, body) {
    const shown = (doc) => ({ name: doc.name, updateTime: doc.updateTime, fields: Object.fromEntries(['name', 'kind', 'pub'].map((key) => [key, { stringValue: doc[key === 'name' ? 'title' : key] }]).concat([['at', { timestampValue: doc.updateTime }]])) });
    if (url.pathname.endsWith(':runQuery')) {
      const { structuredQuery: query } = JSON.parse(body);
      assert.ok(!query.select.fields.some((field) => ['body', 'files', 'description'].includes(field.fieldPath)), 'the text is never read');
      const found = state.docs.filter((doc) => doc.title === query.where.fieldFilter.value.stringValue);
      return answer(found.length ? found.map((doc) => ({ document: shown(doc) })) : [{ readTime: 'x' }]);
    }
    const doc = state.docs.find((item) => url.pathname.endsWith(item.name));
    if (!doc) return none();
    if (method === 'DELETE') {
      if (url.searchParams.get('currentDocument.updateTime') !== doc.updateTime) return answer({}, 400);
      state.docs = state.docs.filter((item) => item !== doc); changes.push('row');
      return answer({});
    }
    assert.ok(url.searchParams.getAll('mask.fieldPaths').length, 'the text is never read');
    return answer(shown(doc));
  }

  async function fetchImpl(address, { method = 'GET', body, headers = {} } = {}) {
    const url = new URL(address);
    const failed = fail(method, address, state);
    if (failed) return failed;
    if (url.host === 'oauth2.googleapis.com') return answer({ access_token: 'made-up', expires_in: 3600 });
    if (url.host === 'firestore.googleapis.com') { assert.equal(headers.authorization, 'Bearer made-up'); return firestore(method, url, body); }
    if (url.host === 'raw.githubusercontent.com') {
      assert.equal(headers.authorization, undefined, 'read from outside: without a sign-in');
      const text = fileOf(url.pathname.replace('/teydra/OpenAutark/library-index/', ''));
      return text === undefined ? none() : new Response(text);
    }
    if (url.host === 'github.com') { const asset = state.assets.find((item) => item.name === 'catalog.json.gz'); return asset ? answer(asset.bytes) : none(); }
    if (url.pathname === '/user') return answer({ login: 'someone', id: 1 });
    return github(method, `${url.pathname}${url.search}`.replace('/repos/teydra/OpenAutark', ''), body);
  }

  const lines = [];
  const run = (argv, env = { GH_TOKEN: 'made-up', AUTARK_FIRESTORE_ACCOUNT: ACCOUNT }) => main(argv, { env, fetchImpl, log: (line) => lines.push(line), now: () => 5000, wait: async () => {} });
  const live = () => {
    const bytes = state.assets.find((item) => item.name === 'catalog.json.gz').bytes;
    return { bytes, meta: JSON.parse(fileOf('catalog-meta.json')), entries: JSON.parse(gunzipSync(bytes).toString('utf8')).entries, files: Object.keys(trees.get(commits.get(state.head).tree)), list: fileOf('state/taken-out.json') && JSON.parse(fileOf('state/taken-out.json')) };
  };
  return { state, changes, lines, run, live, gz, out: () => lines.join('\n') };
}

const doc = (id, over = {}) => ({ name: `projects/${project}/databases/(default)/documents/libshare/${id.padEnd(20, '0')}`, title: 'team-note', kind: 'note', pub: PUB, body: SECRET, updateTime: '2026-12-30T10:00:00Z', ...over });
const write = (lib, ...argv) => lib.run([...argv, '--write', '--head', lib.state.head, '--backup', path.join(tmp(), 'former')]);

test('without --write: the rows, the counts and the exact command; nothing is changed, no sign-in is needed', async () => {
  const lib = library();
  assert.equal(await lib.run(['bad'], {}), 0);
  assert.deepEqual([lib.changes, lib.live().bytes.equals(lib.gz)], [[], true]);
  assert.match(lib.out(), /4 rows[^]*goes: bad – skill, acme\/skills\/skills\/bad at c{12}[^]*Afterwards: 3 rows/);
  assert.ok(lib.out().includes(`takeout.mjs bad --write --head ${lib.state.head} --backup <new folder>`));
});

test('a real run: the asset first, then the branch; every other row is the same, the list names the entry', async () => {
  const lib = library();
  assert.equal(await write(lib, 'bad'), 0);
  assert.deepEqual(lib.changes, ['upload', 'asset', 'branch']);
  const { bytes, meta, entries, files, list } = lib.live();
  assert.deepEqual(entries.map((entry) => JSON.stringify(entry)), ENTRIES.filter((entry) => entry.id !== 'bad').map((entry) => JSON.stringify(entry)));
  assert.deepEqual(meta, { v: 1, built: 5000, sha256: sha256(bytes), bytes: bytes.length, count: 3 });
  assert.deepEqual(list, { entries: { bad: { at: '1970-01-01T00:00:05.000Z', hash: sha256('bad') } }, shares: {} });
  assert.deepEqual(files.sort(), ['catalog-meta.json', 'notes/pdf.json', 'shared/note/team-note-2/SKILL.md', 'shared/note/team-note/SKILL.md', 'shared/note/team-note/a.md', 'state/repos.json', 'state/taken-out.json']);
  assert.deepEqual(lib.state.assets.map((asset) => asset.name), ['catalog.json.gz']);
  assert.match(lib.out(), /Read back from outside/);
  // a second one joins the list
  assert.equal(await write(lib, 'helper'), 0);
  assert.deepEqual(Object.keys(lib.live().list.entries), ['bad', 'helper']);
});

test('it refuses, and changes nothing: an unknown id, one taken out already, a moved index, a run under way, a catalogue that does not fit, a used folder', async () => {
  const lib = library();
  await assert.rejects(lib.run(['nobody']), /nobody: no entry of the live catalogue/);
  await assert.rejects(lib.run(['bad', '--write', '--head', 'f'.repeat(40), '--backup', path.join(tmp(), 'x')]), /index changed since that --head/);
  await assert.rejects(lib.run(['bad', '--write', '--backup', path.join(tmp(), 'x')]), /needs --head/);
  await assert.rejects(lib.run(['bad', '--write', '--head', lib.state.head]), /needs --backup/);
  await assert.rejects(lib.run(['bad', '--write', '--head', lib.state.head], {}), /needs GH_TOKEN/);
  await assert.rejects(lib.run(['../bad']), /not an entry id/);
  assert.deepEqual(lib.changes, []);

  const busy = library({ runs: [{ status: 'in_progress' }] });
  await assert.rejects(write(busy, 'bad'), /library\.yml is under way/);
  const moving = library({ fail: (method, url, state) => { if (method === 'POST' && url.endsWith('/git/commits')) state.moved = true; return state.moved && url.endsWith('/git/ref/heads/library-index') ? new Response('{"object":{"sha":"other"}}') : undefined; } });
  await assert.rejects(write(moving, 'bad'), /changed meanwhile/);
  const torn = library();
  torn.state.assets[0].bytes = pack(2000, ENTRIES);
  await assert.rejects(torn.run(['bad']), /does not match its meta/);
  for (const other of [busy, moving, torn]) assert.deepEqual(other.changes, []);

  await write(lib, 'bad');
  await assert.rejects(lib.run(['bad']), /taken out already/);
  const used = tmp();
  const [first] = [library()];
  await first.run(['bad', '--write', '--head', first.state.head, '--backup', used]);
  await assert.rejects(first.run(['pdf', '--write', '--head', first.state.head, '--backup', used]), /is not empty/);
});

test('the same text under a second id has to be named too', () => {
  const live = { catalog: { entries: [row('one', { hash: 'a' }), row('two', { hash: 'a' })] }, list: { entries: {}, shares: {} }, files: new Map(), meta: {} };
  assert.throws(() => planTakeout(live, { ids: ['one'], now: 1 }), /also listed as two/);
  assert.deepEqual(planTakeout(live, { ids: ['one', 'two'], now: 1 }).kept, []);
});

test('the branch cannot move: the former catalogue goes back up; an upload that fails leaves it untouched', async () => {
  const stuck = library({ fail: (method, url) => (method === 'PATCH' && url.includes('/git/refs/') ? new Response('{}', { status: 500 }) : undefined) });
  await assert.rejects(write(stuck, 'bad'), /500[^]*did not move and the former catalogue is up/);
  assert.deepEqual([stuck.live().bytes.equals(stuck.gz), stuck.live().meta.sha256], [true, sha256(stuck.gz)]);
  const offline = library({ fail: (method, url) => (url.startsWith('https://uploads.') ? new Response('{}', { status: 502 }) : undefined) });
  await assert.rejects(write(offline, 'bad'), /502/);
  assert.deepEqual([offline.live().bytes.equals(offline.gz), offline.live().list], [true, undefined]);
});

test('--undo: looks first, then the former catalogue and files are back; refused once the index moved on', async () => {
  const lib = library();
  const before = lib.live();
  const folder = path.join(tmp(), 'former');
  await lib.run(['bad', '--write', '--head', lib.state.head, '--backup', folder]);
  assert.deepEqual(readdirSync(folder).sort(), ['catalog.json.gz', 'takeout.json']);
  lib.changes.length = 0;
  assert.equal(await lib.run(['--undo', folder]), 0);
  assert.deepEqual(lib.changes, []);
  assert.equal(await lib.run(['--undo', folder, '--write']), 0);
  assert.deepEqual(lib.changes, ['upload', 'asset', 'branch']);
  assert.deepEqual(lib.live(), before);
  await assert.rejects(lib.run(['--undo', folder, '--write']), /moved on since/);
});

test('a shared entry: the list and the files first, then its rows in Firestore – only its sender\'s; no text is printed or kept', async () => {
  const lib = library({ docs: [doc('mine'), doc('older', { updateTime: '2026-12-29T10:00:00Z' }), doc('theirs', { pub: OTHER_PUB })] });
  const folder = path.join(tmp(), 'former');
  assert.equal(await lib.run(['team-note', '--write', '--head', lib.state.head, '--backup', folder]), 0);
  assert.deepEqual(lib.changes, ['upload', 'asset', 'branch', 'row', 'row']);
  assert.deepEqual(lib.state.docs.map((item) => item.pub), [OTHER_PUB]);
  const { files, list } = lib.live();
  assert.deepEqual(files.filter((name) => name.startsWith('shared/')), ['shared/note/team-note-2/SKILL.md']);
  assert.deepEqual([Object.keys(list.entries), Object.keys(list.shares)], [['team-note'], [shareMark(KEY, 'team-note')]]);
  assert.equal(list.entries['team-note'].hash, undefined);
  assert.ok(!lib.out().includes(SECRET) && !readFileSync(path.join(folder, 'takeout.json'), 'utf8').includes(SECRET));
});

test('a share that is not listed yet, by its row alone: the catalogue stays, its mark is listed, then the row goes', async () => {
  const lib = library({ docs: [doc('waiting', { title: 'my-secret' })] });
  const id = 'waiting'.padEnd(20, '0');
  assert.equal(await lib.run(['--rows', 'my-secret']), 0);
  assert.match(lib.out(), new RegExp(`${id}  note my-secret, key ${KEY.slice(0, 8)}`));
  assert.equal(await write(lib, '--row', id), 0);
  assert.deepEqual([lib.changes, lib.state.docs, lib.live().bytes.equals(lib.gz)], [['branch', 'row'], [], true]);
  assert.deepEqual([Object.keys(lib.live().list.shares), JSON.stringify(lib.live().list).includes('my-secret')], [[shareMark(KEY, 'my-secret')], false]);
});

test('a row that cannot be deleted: the library is done, and the message names the way to finish', async () => {
  const lib = library({ docs: [doc('mine')], fail: (method, url) => (method === 'DELETE' && url.includes('firestore') ? new Response('{}', { status: 403 }) : undefined) });
  await assert.rejects(write(lib, 'team-note'), /403[^]*datastore\.entities\.get, \.list and \.delete[^]*The library is done[^]*--row mine0+$/);
  assert.equal(lib.live().entries.length, 3);
});

test('without the Firestore account a shared entry leaves the library and the run says what is left (exit 2)', async () => {
  const lib = library({ docs: [doc('mine')] });
  const env = { GH_TOKEN: 'made-up' };
  const argv = ['team-note', '--write', '--head', lib.state.head, '--backup', path.join(tmp(), 'former')];
  assert.equal(await lib.run(argv, env), 2);
  assert.deepEqual([lib.state.docs.length, lib.live().entries.length], [1, 3]);
  assert.match(lib.out(), /STILL TO DO: the row in Firestore/);
  await assert.rejects(lib.run(['--rows', 'team-note'], env), /need AUTARK_FIRESTORE_ACCOUNT/);
  // the row can follow later, by its id
  assert.equal(await write(lib, '--row', 'mine'.padEnd(20, '0')), 0);
  assert.deepEqual(lib.state.docs, []);
});
