// The intake on a temp checkout of library-index, no network (DESIGN-2 04.12.2026 section 4): the shared signature fixture,
// what counts and what does not (signature, key size, unknown entry), replays and the newest signed ts, the daily limits,
// who owns a name, key patterns and hidden characters, the cursor and the Firestore reads (a fake fetch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formatReport, intake, keyOf, LIMITS, main, readCollection, shareText, signalText, verifyRow } from '../intake.mjs';
import { readShared, readSignals, sha256, shareMark, takenOutText, textHash } from '../index-store.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/signal.json', import.meta.url), 'utf8'));
const roots = [];
const tmp = () => { const dir = mkdtempSync(path.join(tmpdir(), 'intake-test-')); roots.push(dir); return dir; };
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

const DAY = Date.UTC(2026, 11, 4, 9, 0, 0);
const iso = (ms) => new Date(ms).toISOString();

function keyPair() {
  const { privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(privateKey.export({ format: 'jwk' }).x, 'base64url');
  return { privateKey, pub: raw.toString('base64'), key16: sha256(raw).slice(0, 16) };
}
let docs = 0;
const docName = (collection) => `projects/p/databases/(default)/documents/${collection}/row${String(++docs).padStart(16, '0')}`;
function signedRow(key, row, textOf, collection) {
  const full = { ...row, pub: key.pub };
  return { ...full, sig: sign(null, Buffer.from(textOf(full), 'utf8'), key.privateKey).toString('base64'), at: iso(row.ts), doc: docName(collection) };
}
const rate = (key, entry, stars, ts, note) => signedRow(key, { v: 1, t: 'rate', entry, stars, ...(note === undefined ? {} : { note }), ts }, signalText, 'libsig');
const use = (key, entry, ts) => signedRow(key, { v: 1, t: 'use', entry, ts }, signalText, 'libsig');
const BODY = '# CSV cleanup\n\nI read the file and keep one header row.';
const share = (key, ts, over = {}) => signedRow(key, { v: 1, kind: 'skill', name: 'csv-cleanup', description: 'Cleans a CSV file.', body: BODY, ...over, ts }, shareText, 'libshare');

/** A checkout that knows the crawled entries `ids` (of one repository). */
function checkout(ids = ['pdf']) {
  const dir = tmp();
  mkdirSync(path.join(dir, 'state'), { recursive: true });
  const entries = ids.map((id) => ({ id, kind: 'skill', name: id, description: 'A crawled skill.', license: 'MIT', author: 'acme', path: `skills/${id}`, commit: 'c1', hash: 'f'.repeat(64), files: [], flags: '', updated: 1 }));
  writeFileSync(path.join(dir, 'state/repos.json'), JSON.stringify({ repos: { 'acme/skills': { stars: 10, license: 'MIT', head: 'c1', pushed: 0, tier: 'curated', state: 'ok', checked: 0, entries } } }));
  return dir;
}

test('the shared fixture: its texts are the texts intake signs, and each of its rows verifies', () => {
  assert.equal(signalText(fixture.rate.row), fixture.rate.text);
  assert.equal(signalText(fixture.use.row), fixture.use.text);
  assert.equal(shareText(fixture.share.row), fixture.share.text);
  assert.equal(keyOf(fixture.pub).key16, fixture.key16);
  for (const item of [fixture.rate, fixture.use]) assert.equal(verifyRow(item.row, signalText(item.row)), fixture.key16);
  assert.equal(verifyRow(fixture.share.row, shareText(fixture.share.row)), fixture.key16);
  // the file entries are signed sorted by path, whatever order the row holds them in
  assert.equal(shareText({ ...fixture.share.row, files: Object.fromEntries(Object.entries(fixture.share.row.files).reverse()) }), fixture.share.text);
});

test('a valid rating counts; a changed field, a wrong key size or signature, or an unknown entry does not', () => {
  const dir = checkout();
  const a = keyPair();
  const good = rate(a, 'pdf', 4, DAY, 'Worked well.');
  const forged = { ...rate(a, 'pdf', 4, DAY + 1), stars: 5 };
  const shortKey = { ...rate(a, 'pdf', 4, DAY + 2), pub: Buffer.alloc(31, 1).toString('base64') };
  const shortSig = { ...rate(a, 'pdf', 4, DAY + 3), sig: Buffer.alloc(32, 1).toString('base64') };
  const unknown = rate(a, 'nothing-here', 4, DAY + 4);
  const report = intake(dir, { libsig: [good, forged, shortKey, shortSig, unknown] }, { now: DAY });
  assert.deepEqual([report.ratings, report.skipped.signature, report.skipped.unknown], [1, 3, 1]);
  assert.deepEqual(readSignals(dir).ratings, { pdf: { [a.key16]: { stars: 4, note: 'Worked well.', ts: DAY } } });
  assert.doesNotMatch(formatReport(report), /Worked well/, 'the report never prints a text');
  // a rating without a note (the app leaves the field out) signs sha256('') and counts
  const bare = rate(a, 'pdf', 3, DAY + 10);
  assert.equal('note' in bare, false);
  assert.match(signalText(bare), new RegExp(`\\n3\\n${sha256('')}\\n${DAY + 10}$`));
  assert.equal(intake(dir, { libsig: [bare] }, { now: DAY }).ratings, 1);
  assert.deepEqual(readSignals(dir).ratings.pdf[a.key16], { stars: 3, note: '', ts: DAY + 10 });
});

test('a replay changes nothing and the newest signed ts wins, in whatever order rows come', () => {
  const dir = checkout();
  const a = keyPair();
  const newer = rate(a, 'pdf', 5, DAY + 2_000);
  const older = rate(a, 'pdf', 1, DAY + 1_000);
  const replay = { ...newer, doc: docName('libsig') }; // the same signed row written again under another id
  const first = intake(dir, { libsig: [newer, older, replay] }, { now: DAY });
  assert.deepEqual([first.ratings, first.skipped.stale], [1, 2]);
  const before = readSignals(dir).ratings;
  const again = intake(dir, { libsig: [{ ...replay, doc: docName('libsig') }] }, { now: DAY });
  assert.deepEqual([again.ratings, again.skipped.stale], [0, 1]);
  assert.deepEqual(readSignals(dir).ratings, before);
  assert.deepEqual(before.pdf[a.key16].stars, 5);
  // a later rating of mine replaces my last
  intake(dir, { libsig: [rate(a, 'pdf', 3, DAY + 3_000)] }, { now: DAY });
  assert.equal(readSignals(dir).ratings.pdf[a.key16].stars, 3);
});

test('uses: one per key and entry', () => {
  const dir = checkout();
  const [a, b] = [keyPair(), keyPair()];
  const report = intake(dir, { libsig: [use(a, 'pdf', DAY), use(a, 'pdf', DAY + 1), use(b, 'pdf', DAY + 2)] }, { now: DAY });
  assert.equal(report.uses, 2);
  assert.deepEqual(readSignals(dir).uses.pdf, [a.key16, b.key16].sort());
});

test('daily limits: one key counts 30 ratings and 20 shares a UTC day; the rest is not counted; the next day counts again', () => {
  const dir = checkout();
  const a = keyPair();
  const ratings = Array.from({ length: LIMITS.rate + 1 }, (_, i) => rate(a, 'pdf', 1 + (i % 5), DAY + i * 1000));
  const report = intake(dir, { libsig: ratings }, { now: DAY });
  assert.deepEqual([report.ratings, report.skipped.limit], [LIMITS.rate, 1]);
  assert.equal(readSignals(dir).ratings.pdf[a.key16].ts, DAY + (LIMITS.rate - 1) * 1000, 'the 31st was not counted');
  const shares = Array.from({ length: LIMITS.share + 1 }, (_, i) => share(a, DAY + i, { name: `entry-${i}` }));
  const shared = intake(dir, { libshare: shares }, { now: DAY });
  assert.deepEqual([shared.shared, shared.skipped.limit], [LIMITS.share, 1]);
  assert.equal(existsSync(path.join(dir, 'shared/skill', `entry-${LIMITS.share}`)), false);
  const tomorrow = DAY + 86_400_000;
  const next = intake(dir, { libsig: [rate(a, 'pdf', 2, tomorrow)] }, { now: tomorrow });
  assert.equal(next.ratings, 1);
  // only today's and yesterday's counts are kept
  intake(dir, { libsig: [] }, { now: tomorrow + 2 * 86_400_000 });
  assert.deepEqual(readSignals(dir).days, {});
});

test('names: the first key owns a name, a second key gets <name>--<key8>, only the owner updates; a crawled id is held too', () => {
  const dir = checkout(['pdf']);
  const [a, b] = [keyPair(), keyPair()];
  intake(dir, { libshare: [share(a, DAY, { body: `${BODY} A.` }), share(b, DAY + 1, { body: `${BODY} B.` })] }, { now: DAY });
  const owners = () => Object.fromEntries(readShared(dir).map((entry) => [entry.id, entry.owner]));
  assert.deepEqual(owners(), { 'csv-cleanup': a.key16, [`csv-cleanup--${b.key16.slice(0, 8)}`]: b.key16 });
  const body = (id) => readFileSync(path.join(dir, 'shared/skill', id, 'SKILL.md'), 'utf8');
  const report = intake(dir, { libshare: [share(b, DAY + 2, { body: `${BODY} B2.` }), share(a, DAY + 3, { body: `${BODY} A2.` }), share(a, DAY - 5, { body: `${BODY} old.` })] }, { now: DAY });
  assert.deepEqual([report.updated, report.skipped.stale], [2, 1]);
  assert.match(body('csv-cleanup'), /A2\./);
  assert.match(body(`csv-cleanup--${b.key16.slice(0, 8)}`), /B2\./);
  assert.match(formatReport(report), /updated: skill csv-cleanup/);
  intake(dir, { libshare: [share(a, DAY + 4, { name: 'pdf' })] }, { now: DAY });
  assert.ok(existsSync(path.join(dir, 'shared/skill', `pdf--${a.key16.slice(0, 8)}`, 'SKILL.md')), 'pdf is a crawled id');
  // a shared entry is known at once: it can be rated in the same batch
  const both = intake(dir, { libshare: [share(b, DAY + 5, { name: 'fresh-one' })], libsig: [rate(a, 'fresh-one', 4, DAY + 6)] }, { now: DAY });
  assert.deepEqual([both.shared, both.ratings], [1, 1]);
});

test('a share or a note with something like a key is not taken and is named; hidden characters go; files and flags', () => {
  const dir = checkout();
  const a = keyPair();
  const leaked = share(a, DAY, { name: 'leaky', body: `${BODY}\nuse ghp_${'a'.repeat(36)} here` });
  const hidden = share(a, DAY + 1, {
    name: 'tidy', description: 'Cleans​ a CSV\nfile.', body: `${BODY}‮`,
    files: { 'scripts/run.sh': 'echo hi\r\n', 'notes.md': 'a⁠b' },
  });
  const noteKey = rate(a, 'pdf', 2, DAY + 2, `my key AKIA${'A'.repeat(16)}`);
  const report = intake(dir, { libshare: [leaked, hidden], libsig: [noteKey] }, { now: DAY });
  assert.deepEqual([report.shared, report.skipped.keys, report.ratings], [1, 2, 0]);
  const text = formatReport(report);
  assert.match(text, /not shared: skill leaky of key [0-9a-f]{16} holds something like a GitHub token/);
  assert.match(text, /its note holds something like an AWS access key/);
  assert.doesNotMatch(text, /ghp_|AKIA/, 'never the value itself');
  assert.equal(existsSync(path.join(dir, 'shared/skill/leaky')), false);
  const [entry] = readShared(dir);
  const skillMd = readFileSync(path.join(dir, 'shared/skill/tidy/SKILL.md'), 'utf8');
  assert.deepEqual([entry.id, entry.name, entry.description, entry.owner, entry.updated, entry.flags, entry.files], ['tidy', 'tidy', 'Cleans a CSV file.', a.key16, DAY + 1, 'invisible scripts', ['notes.md', 'scripts/run.sh']]);
  assert.doesNotMatch(skillMd + readFileSync(path.join(dir, 'shared/skill/tidy/notes.md'), 'utf8'), /[​‮⁠]/);
  assert.equal(readFileSync(path.join(dir, 'shared/skill/tidy/scripts/run.sh'), 'utf8'), 'echo hi\n');
  assert.equal(entry.hash, textHash(skillMd));
  assert.match(skillMd, /^---\nname: tidy\ndescription: "Cleans a CSV file\."\nlicense: CC0-1\.0\nowner: [0-9a-f]{16}\nupdated: \d+\nflags: invisible scripts\n---\n# CSV cleanup/);
});

test('the cursor moves to each collection\'s last row; readCollection pages after it and stops at a short page', async () => {
  const dir = checkout();
  const a = keyPair();
  const rows = [rate(a, 'pdf', 4, DAY), rate(a, 'pdf', 5, DAY + 1)];
  intake(dir, { libsig: rows }, { now: DAY });
  assert.deepEqual(readSignals(dir).cursor, { libsig: { at: rows[1].at, doc: rows[1].doc } });

  const asked = [];
  const document = (i) => ({ document: { name: `projects/p/databases/(default)/documents/libshare/d${String(i).padStart(16, '0')}`, fields: {
    v: { integerValue: '1' }, kind: { stringValue: 'skill' }, ts: { integerValue: String(DAY + i) }, files: { mapValue: { fields: { 'a.md': { stringValue: 'x' } } } }, at: { timestampValue: iso(DAY + i) },
  } } });
  const pages = [Array.from({ length: 20 }, (_, i) => document(i)), [document(20), document(21)]];
  const fetchImpl = async (url, init) => { asked.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => pages.shift() ?? [{ readTime: 'x' }] }; };
  const read = await readCollection({ project: 'demo-autark', apiKey: 'k'.repeat(39), fetchImpl }, 'libshare', { at: iso(DAY - 1), doc: 'projects/p/databases/(default)/documents/libshare/before' });
  assert.equal(read.length, 22);
  assert.deepEqual([read[0].v, read[0].ts, read[0].files, read[0].at], [1, DAY, { 'a.md': 'x' }, iso(DAY)]);
  assert.equal(asked.length, 2);
  assert.match(asked[0].url, /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/demo-autark\/databases\/\(default\)\/documents:runQuery\?key=k+$/);
  assert.deepEqual(asked[0].body.structuredQuery.startAt, { values: [{ timestampValue: iso(DAY - 1) }, { referenceValue: 'projects/p/databases/(default)/documents/libshare/before' }], before: false });
  assert.deepEqual(asked[1].body.structuredQuery.startAt.values, [{ timestampValue: iso(DAY + 19) }, { referenceValue: read[19].doc }]);
  assert.equal(asked[0].body.structuredQuery.limit, 20);
});

test('main: reads both collections with the receiver\'s project and key and applies the fixture rows', async () => {
  const dir = checkout(['pdf']);
  const receiver = path.join(dir, 'receiver.json');
  writeFileSync(receiver, JSON.stringify({ project: 'demo-autark', apiKey: 'k'.repeat(39), publicKey: 'x' }));
  const toValue = (value) => (typeof value === 'number' ? { integerValue: String(value) } : typeof value === 'string' ? { stringValue: value }
    : { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toValue(item)])) } });
  const asDoc = (collection, row, i) => ({ document: { name: `projects/demo-autark/databases/(default)/documents/${collection}/fixture${String(i).padStart(10, '0')}`,
    fields: { ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, toValue(value)])), at: { timestampValue: iso(row.ts) } } } });
  const answers = { libsig: [asDoc('libsig', fixture.rate.row, 1), asDoc('libsig', fixture.use.row, 2)], libshare: [asDoc('libshare', fixture.share.row, 3)] };
  const log = console.log;
  console.log = () => {};
  try {
    await main(['--index', dir, '--receiver', receiver], async (url, init) => ({ ok: true, json: async () => answers[JSON.parse(init.body).structuredQuery.from[0].collectionId] }));
  } finally {
    console.log = log;
  }
  const signals = readSignals(dir);
  assert.deepEqual(signals.ratings.pdf[fixture.key16], { stars: 4, note: fixture.rate.row.note, ts: fixture.rate.row.ts });
  assert.deepEqual(signals.uses.pdf, [fixture.key16]);
  assert.deepEqual(readShared(dir).map((entry) => [entry.id, entry.owner, entry.files]), [['csv-cleanup', fixture.key16, ['checklist.txt', 'templates/report.md']]]);
  assert.equal(signals.cursor.libshare.doc, answers.libshare[0].document.name);
});

test('what was taken out does not come back: not from the same key under that name; another key\'s share gets another id', () => {
  const dir = checkout();
  const [a, b] = [keyPair(), keyPair()];
  writeFileSync(path.join(dir, 'state/taken-out.json'), takenOutText({ entries: { 'csv-cleanup': { at: iso(DAY) } }, shares: { [shareMark(a.key16, 'csv-cleanup')]: { at: iso(DAY) } } }));
  const report = intake(dir, { libshare: [share(a, DAY), share(a, DAY + 1, { name: 'dates' }), share(b, DAY + 2)] }, { now: DAY });
  assert.equal(report.skipped['taken out'], 1);
  assert.deepEqual(readShared(dir).map((entry) => entry.id).sort(), [`csv-cleanup--${b.key16.slice(0, 8)}`, 'dates']);
});
