// build.mjs on a temp checkout of library-index (DESIGN-2 04.12.2026 section 4): the catalogue's shape, the sum and number
// of raters, uses, the hide rule and its way back, trusted sources never hidden, gone entries left out, notes/, and `built`
// kept when nothing changed.
// 04.12.2026 (owner asked about 100,000 skills): the catalogue is catalog.json.gz outside the checkout plus catalog-meta.json
// in it (its sha256 is the gz's), bounded to MAX_ENTRIES best first; a shared entry has no commit of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildIndex, main, MAX_ENTRIES, writeIndex } from '../build.mjs';
import { readSignals, sha256, takenOutText, textHash, writeShared, writeSignals } from '../index-store.mjs';

const roots = [];
const tmp = () => { const dir = mkdtempSync(path.join(tmpdir(), 'build-test-')); roots.push(dir); return dir; };
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

const OWNER = 'ab12cd34ef56ab12';
const row = (id, over = {}) => ({ id, kind: 'skill', name: id, description: `The ${id} skill.`, license: 'MIT', author: 'acme', path: `skills/${id}`, commit: 'c'.repeat(40), hash: 'f'.repeat(64), files: ['LICENSE.txt'], flags: '', updated: Date.UTC(2026, 11, 1, 12), ...over });
const SHARED_AT = Date.UTC(2026, 11, 3, 8);
const rater = (n) => `k${String(n).padStart(15, '0')}`;
const ratings = (list) => Object.fromEntries(list.map(([stars, note, ts], i) => [rater(i), { stars, note, ts }]));

function checkout() {
  const dir = tmp();
  mkdirSync(path.join(dir, 'state'), { recursive: true });
  writeFileSync(path.join(dir, 'state/repos.json'), JSON.stringify({ repos: {
    'anthropics/skills': { stars: 50_000, license: 'Apache-2.0', head: 'c', pushed: 0, tier: 'curated', state: 'ok', checked: 0, entries: [row('pdf', { files: ['scripts/a.py'], flags: 'scripts' }), row('old', { gone: true })] },
    'someone/tools': { stars: 12, license: 'MIT', head: 'c', pushed: 0, tier: 'open', state: 'ok', checked: 0, entries: [row('helper', { author: 'someone' })] },
    'vanished/repo': { stars: 3, license: 'MIT', head: '', pushed: 0, tier: 'tag', state: 'gone', checked: 0, entries: [row('lost')] },
  } }));
  writeShared(dir, { kind: 'note', id: 'csv-cleanup', name: 'csv-cleanup', description: 'Cleans a CSV file.', body: 'I keep one header row and trim cells.', files: { 'a.md': 'x' }, owner: OWNER, updated: SHARED_AT });
  writeSignals(dir, {
    cursor: {}, days: {}, hidden: {},
    ratings: {
      pdf: ratings([[1, '', 1], [1, 'bad', 2], [2, '', 3]]),                         // trusted: never hidden
      helper: ratings([[1, 'no', 1], [2, '', 2], [2, 'meh', 3]]),                    // 3 raters, average 1.7: hidden
      'csv-cleanup': ratings([1, 2, 3, 4, 5, 6].map((n) => [5, `note ${n}`, Date.UTC(2026, 11, n)])),
      lost: ratings([[5, 'gone anyway', 1]]),
    },
    uses: { pdf: [rater(1), rater(2)], lost: [rater(1)] },
  });
  return dir;
}

/** A checkout and the asset file beside it (outside the checkout, as the Action passes it). */
function setup() {
  const dir = checkout();
  return { dir, asset: path.join(tmp(), 'catalog.json.gz') };
}

const catalogOf = (asset) => JSON.parse(gunzipSync(readFileSync(asset)).toString('utf8'));
const metaOf = (dir) => JSON.parse(readFileSync(path.join(dir, 'catalog-meta.json'), 'utf8'));

test('the catalogue: one row per shown entry in the agreed shape, the sum and number of raters, uses; gone ones left out', () => {
  const { dir, asset } = setup();
  const report = writeIndex(dir, buildIndex(dir), { asset, now: 1000 });
  const catalog = catalogOf(asset);
  assert.deepEqual([catalog.v, catalog.built], [1, 1000]);
  assert.deepEqual(catalog.entries.map((entry) => entry.id), ['csv-cleanup', 'pdf']);
  const [shared, pdf] = catalog.entries;
  assert.deepEqual(Object.keys(pdf), ['id', 'kind', 'name', 'description', 'license', 'author', 'repo', 'path', 'commit', 'hash', 'files', 'ghStars', 'stars', 'votes', 'uses', 'flags', 'updated']);
  assert.deepEqual([pdf.repo, pdf.ghStars, pdf.stars, pdf.votes, pdf.uses, pdf.flags, pdf.files, pdf.updated], ['anthropics/skills', 50_000, 4, 3, 2, 'scripts', ['scripts/a.py'], '2026-12-01']);
  assert.deepEqual(Object.keys(shared), [...Object.keys(pdf), 'owner']);
  const skillMd = readFileSync(path.join(dir, 'shared/note/csv-cleanup/SKILL.md'), 'utf8');
  assert.deepEqual([shared.kind, shared.repo, shared.license, shared.author, shared.path, shared.commit, shared.hash, shared.files, shared.owner, shared.updated, shared.stars, shared.votes],
    ['note', '', 'CC0-1.0', '', 'shared/note/csv-cleanup', '', textHash(skillMd), ['a.md'], OWNER, '2026-12-03', 30, 6]);
  assert.match(report, /^library index: 2 entries – 1 from GitHub, 1 shared by teams; 2 rated$/m);
});

test('the gz and its meta: the meta names the gz by sha256 and size; the catalogue never lies in the checkout', () => {
  const { dir, asset } = setup();
  writeIndex(dir, buildIndex(dir), { asset, now: 1000 });
  const gz = readFileSync(asset);
  assert.deepEqual(metaOf(dir), { v: 1, built: 1000, sha256: sha256(gz), bytes: gz.length, count: 2 });
  assert.equal(readFileSync(path.join(dir, 'catalog-meta.json'), 'utf8'), `${JSON.stringify(metaOf(dir))}\n`, 'one small line');
  assert.equal(existsSync(path.join(dir, 'catalog.json')), false);
  assert.equal(existsSync(path.join(dir, 'catalog.json.gz')), false);
  assert.throws(() => main(['--index', dir, '--asset', path.join(dir, 'catalog.json.gz')]), /--asset must lie outside the checkout/);
  assert.throws(() => main(['--index', dir]), /usage/);
});

test('`built` moves only when the entries changed: the same entries give the same gz and meta – no commit, no upload', () => {
  const { dir, asset } = setup();
  writeIndex(dir, buildIndex(dir), { asset, now: 1000 });
  const [gz, meta] = [readFileSync(asset), metaOf(dir)];
  writeIndex(dir, buildIndex(dir), { asset, now: 5000 });
  assert.deepEqual([readFileSync(asset).equals(gz), metaOf(dir)], [true, meta], 'same entries: same bytes, same meta');
  writeShared(dir, { kind: 'note', id: 'csv-cleanup', name: 'csv-cleanup', description: 'Cleans a CSV file.', body: 'Now I also fix the dates.', files: {}, owner: OWNER, updated: SHARED_AT + 86_400_000 });
  writeIndex(dir, buildIndex(dir), { asset, now: 6000 });
  const changed = metaOf(dir);
  assert.deepEqual([changed.built, changed.sha256 === meta.sha256, changed.sha256 === sha256(readFileSync(asset))], [6000, false, true]);
  assert.deepEqual([catalogOf(asset).entries[0].files, catalogOf(asset).entries[0].updated], [[], '2026-12-04']);
});

test('the hide rule: three raters below two hide a stranger\'s entry, named in signals.json; a better average brings it back; trusted never hidden', () => {
  const { dir, asset } = setup();
  const first = writeIndex(dir, buildIndex(dir), { asset, now: 1000 });
  assert.deepEqual(readSignals(dir).hidden, { helper: '3 raters, average 1.7' });
  assert.match(first, /\nhidden: helper – 3 raters, average 1\.7/);
  assert.equal(catalogOf(asset).entries.find((entry) => entry.id === 'pdf').votes, 3, 'pdf averages 1.3 but is of a curated source');
  const signals = readSignals(dir);
  signals.ratings.helper.k900000000000001 = { stars: 5, note: '', ts: 9 };
  signals.ratings.helper.k900000000000002 = { stars: 5, note: '', ts: 9 };
  writeSignals(dir, signals);
  const second = writeIndex(dir, buildIndex(dir), { asset, now: 2000 });
  assert.match(second, /\nshown again: helper/);
  assert.deepEqual(readSignals(dir).hidden, {});
  assert.deepEqual(catalogOf(asset).entries.map((entry) => [entry.id, entry.stars, entry.votes]).find(([id]) => id === 'helper'), ['helper', 15, 5]);
});

test('notes/: the newest five notes of each rated, shown entry – none for a hidden or gone one', () => {
  const { dir, asset } = setup();
  writeIndex(dir, buildIndex(dir), { asset, now: 1000 });
  const notes = (id) => JSON.parse(readFileSync(path.join(dir, 'notes', `${id}.json`), 'utf8'));
  assert.deepEqual(notes('csv-cleanup').map((note) => note.note), ['note 6', 'note 5', 'note 4', 'note 3', 'note 2']);
  assert.deepEqual(notes('csv-cleanup')[0], { stars: 5, note: 'note 6', day: '2026-12-06' });
  assert.deepEqual(notes('pdf').map((note) => note.note), ['bad']);
  assert.equal(existsSync(path.join(dir, 'notes/helper.json')), false);
  assert.equal(existsSync(path.join(dir, 'notes/lost.json')), false);
});

test('the bound: at most MAX_ENTRIES (20,000), best first – shared and curated, list, tag, then the rest by stars; rated before unrated in a group; ties by id', () => {
  assert.equal(MAX_ENTRIES, 20_000);
  const dir = tmp();
  mkdirSync(path.join(dir, 'state'), { recursive: true });
  const record = (tier, stars, ids) => ({ stars, license: 'MIT', head: 'c', pushed: 0, tier, state: 'ok', checked: 0, entries: ids.map((id) => row(id, { hash: sha256(id) })) });
  writeFileSync(path.join(dir, 'state/repos.json'), JSON.stringify({ repos: {
    'big/open': record('open', 900, ['o-a']), 'mid/open': record('open', 50, ['o-c', 'o-b']), 'tiny/open': record('open', 3, ['o-d']),
    'some/tag': record('tag', 1, ['t-small']), 'link/big': record('list', 5000, ['l-big']), 'link/small': record('list', 1, ['l-rated']),
    'acme/curated': record('curated', 10, ['c-one']),
  } }));
  writeShared(dir, { kind: 'skill', id: 's-shared', name: 's-shared', description: 'Shared by a team.', body: 'A text of a team, long enough.', files: {}, owner: OWNER, updated: 1 });
  writeSignals(dir, { cursor: {}, days: {}, hidden: {}, uses: {}, ratings: { 'l-rated': ratings([[4, 'fine', 1]]), 'o-d': ratings([[5, 'good', 1]]) } });
  const order = [];
  for (let n = 1; n <= 9; n++) order.push(buildIndex(dir, { maxEntries: n }).entries.map((entry) => entry.id).find((id) => !order.includes(id)));
  assert.deepEqual(order, ['c-one', 's-shared', 'l-rated', 'l-big', 't-small', 'o-d', 'o-a', 'o-b', 'o-c']);
  const cut = buildIndex(dir, { maxEntries: 5 });
  assert.deepEqual([cut.counts.entries, cut.counts.cut, [...cut.notes.keys()]], [5, 4, ['l-rated']], 'a note only for an entry in the catalogue');
  const asset = path.join(tmp(), 'catalog.json.gz');
  assert.match(writeIndex(dir, cut, { asset, now: 1 }), /^library index: 5 entries – 4 from GitHub, 1 shared by teams; 1 rated; 4 more left out \(at most 5\)$/m);
  assert.equal(existsSync(path.join(dir, 'notes/o-d.json')), false);
  assert.equal(buildIndex(dir).counts.cut, 0, 'nine entries are far below the bound');
});

test('what was taken out stays out: by its id when its text changed, by its hash when a copy has another id; a broken list stops the build', () => {
  const { dir, asset } = setup();
  const file = path.join(dir, 'state/repos.json');
  const index = JSON.parse(readFileSync(file, 'utf8'));
  const [bad, other] = ['a'.repeat(64), 'b'.repeat(64)];
  index.repos['someone/tools'].entries = [row('bad', { hash: other }), row('fine', { hash: 'd'.repeat(64) })]; // a new commit: another text, the same id
  index.repos['copy/tools'] = { ...index.repos['someone/tools'], entries: [row('bad--copy', { hash: bad })] }; // the taken-out text, another repository
  writeFileSync(file, JSON.stringify(index));
  writeFileSync(path.join(dir, 'state/taken-out.json'), takenOutText({ entries: { bad: { at: '2027-01-04T10:00:00.000Z', hash: bad }, 'csv-cleanup': { at: '2027-01-04T10:00:00.000Z' } }, shares: {} }));
  const report = writeIndex(dir, buildIndex(dir), { asset, now: 1000 });
  assert.deepEqual(catalogOf(asset).entries.map((entry) => entry.id), ['fine', 'pdf']);
  assert.match(report, /^library index: 2 entries .*; 3 taken out$/m);
  assert.equal(existsSync(path.join(dir, 'notes/csv-cleanup.json')), false);
  // read as empty, a list nobody can read would bring everything back
  for (const text of ['[]', '{"entries":{}}', '{']) {
    writeFileSync(path.join(dir, 'state/taken-out.json'), text);
    assert.throws(() => buildIndex(dir));
  }
});
