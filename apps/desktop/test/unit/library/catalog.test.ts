// The local catalogue of the public library (library/catalog.ts, library/hub.ts readCatalog; DESIGN-2 §4) against a stand-in of
// GitHub: one sync reads the index's catalog-meta.json and, only when its sha256 is not the one held, the whole catalogue (a
// release asset, gzipped), which replaces every row; a catalogue that does not match its meta, is too large (gz or unpacked),
// broken or foreign keeps the old rows and is tried again after againIn(tries, PACE.work); a sync starts at most once a day;
// AUTARK_LIBRARY_URL points meta and asset at one base; a schema mismatch refills; an entry that would build a bad URL is left
// out; and a search is a pure local read.
// 04.12.2026 (owner asked about 100,000 skills): the meta + release asset replace catalog.json with If-None-Match.
// Owns: these assertions. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { CATALOG_VERSION, catalogFileOf, catalogSize, closeCatalogs, openCatalogFile, searchCatalog, syncCatalog, whenSynced } from '../../../src/runtime/library/catalog.ts';
import { MAX_CATALOG, MAX_CATALOG_GZ, rowOf } from '../../../src/runtime/library/hub.ts';
import { COMMIT, fakeNet, row, world } from './fake-index.ts';

const ROWS = [
  row({ id: 'pdf', description: 'Fill and merge PDF forms.', repo: 'anthropics/skills', path: 'skills/pdf', commit: COMMIT, ghStars: 12000, stars: 9, votes: 2, files: ['reference.md', 'scripts/fill.py'] }),
  row({ id: 'docx', description: 'Write Word documents with tracked changes.', repo: 'anthropics/skills', path: 'skills/docx', commit: COMMIT, ghStars: 12000 }),
  row({ id: 'tax-forms', description: 'Prepare tax forms and PDF filings for small teams.', owner: '52c4f46b3a4a8ca4', license: 'CC0-1.0' }),
  row({ id: 'xlsx', description: 'Spreadsheets: formulas, charts and PDF export.', repo: 'anthropics/skills', path: 'skills/xlsx', commit: COMMIT, ghStars: 12000 }),
  row({ id: 'poem', description: 'Write a poem.', kind: 'note' }),
];

test('one sync reads the meta and the whole catalogue and replaces every row; a meta that names the catalogue held downloads nothing', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    assert.deepEqual(await syncCatalog(w.services), { ok: true, rows: 5, changed: true });
    assert.deepEqual([net.metaCalls().length, net.assetCalls().length], [1, 1]);
    assert.deepEqual(searchCatalog(w.services, 'tax').hits.map((hit) => [hit.entry.id, hit.entry.owner, hit.entry.license]), [['tax-forms', '52c4f46b3a4a8ca4', 'CC0-1.0']]);
    assert.deepEqual(await syncCatalog(w.services), { ok: true, rows: 5, changed: false });
    assert.deepEqual([net.metaCalls().length, net.assetCalls().length], [2, 1], 'the meta names the catalogue held: no download');
    net.entries([row({ id: 'pdf', description: 'Fill PDF forms, rewritten.', repo: 'anthropics/skills', path: 'skills/pdf', commit: COMMIT, stars: 20, votes: 4 }), row({ id: 'csv', description: 'Clean CSV files.' })]);
    assert.deepEqual(await syncCatalog(w.services), { ok: true, rows: 2, changed: true });
    assert.equal(net.assetCalls().length, 2, 'a new sha256 in the meta: one download');
    assert.deepEqual(searchCatalog(w.services, 'rewritten').hits.map((hit) => [hit.entry.id, hit.entry.votes]), [['pdf', 4]], 'the new row replaced the old one in the text index too');
    assert.equal(searchCatalog(w.services, 'tracked changes').hits.length, 0, 'an entry the catalogue no longer holds is gone');
    assert.equal(catalogSize(w.services), 2);
  } finally { net.restore(); w.done(); }
});

test('a catalogue that does not match its meta is refused, the old rows stay, and the next try reads it again', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    await syncCatalog(w.services);
    net.entries(ROWS.slice(0, 2));
    net.state.asset = gzipSync(JSON.stringify({ v: 1, built: 2, entries: [] })); // the asset of another day, still being replaced
    const refused = await syncCatalog(w.services);
    assert.ok(!refused.ok && /does not match its meta/.test(refused.error) && refused.retryInMs === 60_000, JSON.stringify(refused));
    assert.equal(catalogSize(w.services), 5, 'the old rows stay');
    net.state.asset = undefined;
    assert.deepEqual(await syncCatalog(w.services), { ok: true, rows: 2, changed: true });
  } finally { net.restore(); w.done(); }
});

test('size limits: a meta naming a gz over the limit downloads nothing; a gz past the limit is cut off; one that unpacks past the JSON limit is refused', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    await syncCatalog(w.services);
    net.state.meta = { v: 1, built: 2, sha256: 'b'.repeat(64), bytes: MAX_CATALOG_GZ + 1, count: 1 };
    const named = await syncCatalog(w.services);
    assert.ok(!named.ok && /the catalogue is too large/.test(named.error), JSON.stringify(named));
    assert.equal(net.assetCalls().length, 1, 'nothing downloaded');
    net.state.meta = undefined;
    net.entries(ROWS.slice(0, 2));
    net.state.asset = Buffer.alloc(MAX_CATALOG_GZ + 1); // the meta says small, the answer is not
    const cut = await syncCatalog(w.services);
    assert.ok(!cut.ok && /the answer is too large/.test(cut.error), JSON.stringify(cut));
    net.state.asset = undefined;
    net.state.catalog = ' '.repeat(MAX_CATALOG + 1); // a small gz that unpacks past the limit
    const unpacked = await syncCatalog(w.services);
    assert.ok(!unpacked.ok && /the catalogue is too large/.test(unpacked.error), JSON.stringify(unpacked));
    assert.equal(catalogSize(w.services), 5, 'the old rows stay');
  } finally { net.restore(); w.done(); }
});

test('a broken or foreign catalogue keeps the old rows and is tried again after againIn(tries, PACE.work): 1 min, then 2; a good one starts over', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    await syncCatalog(w.services);
    net.state.catalog = '{"v": 1, "entries": [';
    const broken = await syncCatalog(w.services);
    assert.ok(!broken.ok && /the catalogue is no JSON/.test(broken.error) && broken.retryInMs === 60_000, JSON.stringify(broken));
    net.state.catalog = { v: 2, entries: [] };
    const foreign = await syncCatalog(w.services);
    assert.ok(!foreign.ok && /the catalogue is not of format 1/.test(foreign.error) && foreign.retryInMs === 120_000, JSON.stringify(foreign));
    net.state.meta = '{"v": 1';
    const meta = await syncCatalog(w.services);
    assert.ok(!meta.ok && /catalog-meta\.json is no JSON/.test(meta.error), JSON.stringify(meta));
    net.state.meta = { v: 2, sha256: 'c'.repeat(64), bytes: 10 };
    const metaFormat = await syncCatalog(w.services);
    assert.ok(!metaFormat.ok && /catalog-meta\.json is not of format 1/.test(metaFormat.error), JSON.stringify(metaFormat));
    net.state.meta = undefined;
    assert.equal(catalogSize(w.services), 5, 'the old rows stay');
    net.state.down = 'offline';
    const down = await syncCatalog(w.services);
    assert.ok(!down.ok && /GitHub did not answer: offline/.test(down.error));
    net.state.down = '';
    net.entries(ROWS.slice(0, 2));
    assert.deepEqual(await syncCatalog(w.services), { ok: true, rows: 2, changed: true });
    net.state.down = 'offline';
    const again = await syncCatalog(w.services);
    assert.equal(!again.ok && again.retryInMs, 60_000, 'tries start over after a good sync');
  } finally { net.restore(); w.done(); }
});

test('opening starts a sync only when the last one is older than an hour', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    openCatalogFile(w.services);
    await whenSynced(w.services);
    assert.equal(net.metaCalls().length, 1);
    w.clock.advance(50 * 60_000);
    openCatalogFile(w.services);
    await whenSynced(w.services);
    assert.equal(net.metaCalls().length, 1, 'within the hour: no sync');
    w.clock.advance(11 * 60_000);
    openCatalogFile(w.services);
    await whenSynced(w.services);
    assert.deepEqual([net.metaCalls().length, net.assetCalls().length], [2, 1], 'an hour later: one look at the meta, no download of the same catalogue');
  } finally { net.restore(); w.done(); }
});

test('AUTARK_LIBRARY_URL points the meta and the catalogue at one test base', async () => {
  const w = world();
  const base = 'http://127.0.0.1:8123/index/';
  const net = fakeNet({ base });
  const before = process.env.AUTARK_LIBRARY_URL;
  process.env.AUTARK_LIBRARY_URL = base.slice(0, -1);
  try {
    net.entries(ROWS);
    assert.deepEqual(await syncCatalog(w.services), { ok: true, rows: 5, changed: true });
    assert.deepEqual(net.calls.map((call) => call.url), [`${base}catalog-meta.json`, `${base}catalog.json.gz`]);
  } finally {
    if (before === undefined) delete process.env.AUTARK_LIBRARY_URL; else process.env.AUTARK_LIBRARY_URL = before;
    net.restore(); w.done();
  }
});

test('a schema version mismatch deletes the file and it fills again from the whole catalogue', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    await syncCatalog(w.services);
    closeCatalogs();
    const raw = new DatabaseSync(catalogFileOf(w.services));
    raw.exec(`PRAGMA user_version = ${CATALOG_VERSION + 1}`);
    raw.close();
    openCatalogFile(w.services);
    await whenSynced(w.services);
    assert.equal(catalogSize(w.services), 5, 'refilled');
    assert.equal(net.assetCalls().length, 2, 'the sha256 held went with the old file: downloaded again');
  } finally { net.restore(); w.done(); }
});

test('an entry that would build a bad address is left out; a file name that is not a plain path is dropped', () => {
  const good = { id: 'pdf', kind: 'skill', name: 'pdf', repo: 'anthropics/skills', path: 'skills/pdf', commit: COMMIT, hash: 'b'.repeat(64), files: ['reference.md', '../escape.sh', '.hidden', 'a/../b', 'SKILL.md'], updated: '2026-12-01' };
  assert.deepEqual(rowOf(good)?.files, ['reference.md', '.hidden']);
  for (const bad of [{ repo: '../x' }, { repo: 'a/b/c' }, { commit: 'main' }, { path: '../up' }, { hash: 'abc' }, { kind: 'tool' }, { id: 'a b' }]) {
    assert.equal(rowOf({ ...good, ...bad }), undefined, JSON.stringify(bad));
  }
  assert.deepEqual([rowOf({ ...good, repo: '', commit: 'main', path: 'x' })?.commit, rowOf({ ...good, repo: '', path: 'x' })?.path], ['', ''], 'a shared entry has no commit or path of its own');
  assert.equal(rowOf({ ...good, updated: 1796378400000 })?.updated, '', 'updated is a day');
});

test('a search is a local read: it never calls the network; name counts more than description; kind, noScripts (by file names) and pages', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries(ROWS);
    await syncCatalog(w.services);
    const calls = net.calls.length;
    net.state.down = 'offline';
    const found = searchCatalog(w.services, 'pdf forms', { limit: 10 });
    assert.equal(found.hits[0].entry.id, 'pdf', 'name match first');
    assert.deepEqual(found.hits.map((hit) => hit.entry.id).sort(), ['pdf', 'tax-forms', 'xlsx']);
    assert.ok(found.hits[0].matched >= 2);
    assert.deepEqual(found.hits[0].entry.files, ['reference.md', 'scripts/fill.py']);
    assert.equal(searchCatalog(w.services, 'pdf forms', { noScripts: true }).hits.some((hit) => hit.entry.id === 'pdf'), false, 'pdf brings scripts/fill.py');
    assert.deepEqual(searchCatalog(w.services, 'write', { kind: 'note' }).hits.map((hit) => hit.entry.id), ['poem']);
    const one = searchCatalog(w.services, 'pdf forms', { limit: 1 });
    const two = searchCatalog(w.services, 'pdf forms', { limit: 1, page: 2 });
    assert.deepEqual([one.more, one.hits.length, two.hits.length, two.hits[0].entry.id === one.hits[0].entry.id], [true, 1, 1, false]);
    assert.equal(searchCatalog(w.services, undefined, { limit: 3 }).hits[0].entry.id, 'pdf', 'no words: rating and trust decide');
    assert.equal(net.calls.length, calls, 'no request came out of a search');
  } finally { net.restore(); w.done(); }
});
