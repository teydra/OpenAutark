// Installs and stars: the signature the library's shared fixture holds, what counts and what does not, the cursor, and
// how the rows are asked from Firestore (a fake fetch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { count, MAX_ROWS, numbersOf, RATINGS_A_DAY, readRows, signedBy } from '../counts.mjs';
import { sha256 } from '../file-list.mjs';
import { EMPTY_SIGNALS } from '../state.mjs';

const fixture = JSON.parse(readFileSync(new URL('../../library/test/fixtures/signal.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2027-01-02T05:00:00Z');
const ID = 'maria-k.my-day';

function person() {
  const { privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(privateKey.export({ format: 'jwk' }).x, 'base64url');
  const signed = (row) => {
    const text = `autark-library/1\n${row.t}\n${row.entry}\n${row.stars ?? 0}\n${sha256(row.note ?? '')}\n${row.ts}`;
    return { v: 1, ...row, pub: raw.toString('base64'), sig: sign(null, Buffer.from(text), privateKey).toString('base64'), at: new Date(row.ts).toISOString(), doc: `rows/${row.ts}` };
  };
  return {
    key: sha256(raw).slice(0, 16),
    use: (entry = ID, ts = NOW) => signed({ t: 'use', entry, ts }),
    rate: (stars, ts = NOW, entry = ID, note) => signed({ t: 'rate', entry, stars, ts, ...(note === undefined ? {} : { note }) }),
  };
}
const known = (id) => id === ID;
const counted = (...rows) => { const signals = EMPTY_SIGNALS(); count(signals, rows, known, NOW); return numbersOf(signals, ID); };

test('the rows Autarks write verify, a changed one does not', () => {
  assert.equal(signedBy(fixture.rate.row), fixture.key16);
  assert.equal(signedBy(fixture.use.row), fixture.key16);
  const { row } = fixture.rate;
  for (const change of [{ stars: 5 }, { entry: 'x' }, { note: 'other' }, { ts: row.ts + 1 }, { v: 2 }, { t: 'use' }, { stars: 0 }, { stars: 4.5 }, { sig: 'AAAA' }, { pub: 'AAAA' }, { pub: `${row.pub} ` }, { sig: undefined }, { note: 'x'.repeat(301) }]) {
    assert.equal(signedBy({ ...row, ...change }), undefined, JSON.stringify(change).slice(0, 40));
  }
});

test('installs are different keys; of each key the newest rating counts', () => {
  const [a, b, c] = [person(), person(), person()];
  assert.deepEqual(counted(), { installs: 0, votes: 0 });
  assert.deepEqual(counted(a.use(), a.use(ID, NOW + 1), b.use()), { installs: 2, votes: 0 });
  assert.deepEqual(counted(a.rate(1), a.rate(5, NOW + 2), a.rate(2, NOW + 1), b.rate(4), c.rate(4, NOW, ID, 'good')), { installs: 0, stars: 4.3, votes: 3 });
  assert.deepEqual(counted({ ...a.use(), entry: 'other.one' }, { ...a.rate(1), stars: 5 }, a.use('other.one'), a.use('pdf')), { installs: 0, votes: 0 });
});

test('a key has a number of ratings a day, by the time of the server', () => {
  const a = person();
  const signals = EMPTY_SIGNALS();
  const rows = Array.from({ length: RATINGS_A_DAY + 1 }, (_, n) => a.rate(n === RATINGS_A_DAY ? 1 : 5, NOW + n));
  count(signals, rows, known, NOW);
  assert.equal(numbersOf(signals, ID).stars, 5);
  // another day in its own words changes nothing, another day of the server does
  const late = a.rate(1, NOW + 9 * 86_400_000);
  count(signals, [{ ...late, at: rows[0].at }], known, NOW);
  assert.equal(numbersOf(signals, ID).stars, 5);
  count(signals, [{ ...late, at: '2027-01-03T01:00:00Z' }], known, NOW + 2 * 86_400_000);
  assert.equal(numbersOf(signals, ID).stars, 1);
  assert.deepEqual(Object.keys(signals.days), ['2027-01-03']);
});

test('the cursor moves past every row, also one that does not count', () => {
  const signals = EMPTY_SIGNALS();
  const row = { entry: 'x', at: '2027-01-02T01:00:00Z', doc: 'rows/9' };
  count(signals, [person().use(), row], known, NOW);
  assert.deepEqual(signals.cursor, { at: row.at, doc: row.doc });
  count(signals, [], known, NOW);
  assert.deepEqual(signals.cursor, { at: row.at, doc: row.doc });
});

test('rows are asked in pages, each after the last row of the one before', async () => {
  const asked = [];
  const pages = [500, 500, 3];
  const answer = async (address, { body }) => {
    const { structuredQuery: query } = JSON.parse(body);
    asked.push(query.startAt?.values);
    const size = pages[asked.length - 1];
    return new Response(JSON.stringify([...Array.from({ length: size }, (_, n) => ({ document: { name: `rows/${asked.length}-${n}`, fields: { v: { integerValue: '1' }, entry: { stringValue: ID }, at: { timestampValue: `t${asked.length}` }, note: { nullValue: null } } } })), { readTime: 'x' }]));
  };
  const rows = await readRows({ project: 'p', apiKey: 'k' }, undefined, answer);
  assert.equal(rows.length, 1003);
  assert.deepEqual(rows[0], { v: 1, entry: ID, at: 't1', note: null, doc: 'rows/1-0' });
  assert.deepEqual(asked, [undefined, [{ timestampValue: 't1' }, { referenceValue: 'rows/1-499' }], [{ timestampValue: 't2' }, { referenceValue: 'rows/2-499' }]]);
  await assert.rejects(readRows({ project: 'p', apiKey: 'k' }, undefined, async () => new Response('', { status: 503 })), /503/);
  let calls = 0;
  const endless = async () => { calls += 1; return new Response(JSON.stringify(Array.from({ length: 500 }, () => ({ document: { name: 'x', fields: { at: { timestampValue: 't' } } } })))); };
  assert.equal((await readRows({ project: 'p', apiKey: 'k' }, undefined, endless)).length, MAX_ROWS);
  assert.equal(calls, MAX_ROWS / 500);
});

test('one run takes only so many new keys for a plugin, and those it knows still change their rating', () => {
  const people = [person(), person(), person()];
  const signals = EMPTY_SIGNALS();
  const all = (id) => id === ID || id === 'other.one';
  count(signals, [...people.map((one) => one.use()), people[2].use('other.one'), ...people.map((one) => one.rate(5))], all, NOW, 2);
  assert.deepEqual([numbersOf(signals, ID), numbersOf(signals, 'other.one').installs], [{ installs: 2, stars: 5, votes: 2 }, 1], 'each plugin has its own room');
  count(signals, [people[2].use(), people[0].rate(1, NOW + 1), people[2].rate(3, NOW + 1)], all, NOW, 1);
  assert.deepEqual(numbersOf(signals, ID), { installs: 3, stars: 3, votes: 3 });
});
