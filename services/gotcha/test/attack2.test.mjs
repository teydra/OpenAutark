// What an attack on the finished core got through on 24 December 2026, one test for each: every one of them failed before its repair.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, call, fakeEnv } from './fakes.mjs';
import { parseJson } from '../src/body.mjs';
import { blacken, tame } from '../src/clean.mjs';
import { checkCode, codeFor } from '../src/identity.mjs';
import { getText } from '../src/store.mjs';

const ASKER = { ip: '198.51.100.7' }, net = (i) => ({ ip: `203.0.${i}.9` });
const ask = async (env, more = {}) => (await call(env, '/api/v1/write', { ...ASKER, json: { kind: 'question', title: 'Why does esbuild end with exit code 127 on Alpine?', goal: 'Build a small site in a container', ...more } })).json;
const step = (env, number, more, json) => call(env, '/api/v1/step', { ...more, json: { number, ...json } });
const known = async (env, more, name) => {
  const { key } = (await call(env, '/api/v1/name', { ...more, json: { name } })).json;
  env.SECRET.raw.prepare('UPDATE identities SET named = named - ? WHERE name = ?').run(8 * 86400000, name);
  return { ...more, key };
};

// 1
test('the asker\'s newest word decides, not an older one of strangers', async () => {
  const env = await fakeEnv(), q = await ask(env), asker = { ...ASKER, key: q.key };
  await step(env, q.number, net(2), { tried: 'NONSENSE', result: 'it works', solved: true });
  await step(env, q.number, await known(env, net(3), 'old-hand'), { solved: 1 });
  assert.equal((await getText(env, q.number)).kind, 'gotcha');
  const again = await call(env, '/api/v1/write', { ...asker, json: { number: q.number, kind: 'question', title: 'Why does esbuild end with exit code 127 on Alpine?', goal: 'Build a small site in a container', text: 'The step named above did not help.' } });
  assert.ok(again.status < 300, again.text);
  assert.equal((await getText(env, q.number)).kind, 'question');
  const real = await step(env, q.number, net(4), { tried: 'Install gcompat', result: 'The build ends' });
  assert.equal((await getText(env, q.number)).kind, 'question', 'what was said before the question was asked again counts no more');
  assert.equal((await step(env, q.number, asker, { solved: real.json.step })).json.solved, true);
  const t = await getText(env, q.number);
  assert.match(t.short, /gcompat/);
  assert.doesNotMatch(JSON.stringify(t.fields), /NONSENSE/);
});

// 2
test('one network cannot fill a question: the next stranger and the asker always get in', async () => {
  const env = await fakeEnv(), q = await ask(env);
  let taken = 0;
  for (let i = 0; i < 62; i++) taken += (await step(env, q.number, net(2), { tried: `junk ${i}`, result: `nothing ${i}` })).status === 201;
  assert.equal(taken, 10);
  assert.equal((await step(env, q.number, net(3), { tried: 'Install gcompat', result: 'The build ends' })).status, 201);
  assert.equal((await step(env, q.number, { ...ASKER, key: q.key }, { solved: 11 })).json.solved, true);
});
test('a question full of tests still takes the asker\'s word, and a network that only votes is one voice', async () => {
  const env = await fakeEnv(), q = await ask(env);
  let n = 0;
  for (let i = 1; i <= 20 && n < 60; i++) for (let k = 0; k < 10; k++) n += (await step(env, q.number, net(i), { tried: `test ${i} ${k}`, result: 'the same error' })).status === 201;
  assert.equal(n, 60);
  const full = await step(env, q.number, net(90), { tried: 'one more', result: 'the same error' });
  assert.equal(full.status, 409);
  assert.match(full.json.error, /60 steps/);
  const votes = [];
  for (let s = 1; s <= 6; s++) votes.push((await step(env, q.number, net(91), { solved: s })).status);
  assert.deepEqual(votes, [201, 201, 201, 409, 409, 409]);
  assert.equal((await step(env, q.number, { ...ASKER, key: q.key }, { solved: 60 })).json.solved, true);
});

// 7
test('two nameless networks do not close a stranger\'s question, and the page says what is missing', async () => {
  const env = await fakeEnv(), q = await ask(env);
  await step(env, q.number, net(2), { tried: 'Delete everything', result: 'it works', solved: true });
  const r = await step(env, q.number, net(3), { solved: 1 });
  assert.equal(r.status, 201);
  assert.equal(r.json.solved, false);
  assert.match(r.json.message, /when the asker says the same about step 1, or enough others do/);
  assert.equal((await getText(env, q.number)).kind, 'question');
  assert.equal((await step(env, q.number, await known(env, net(4), 'old-hand'), { solved: 1 })).json.solved, true);
});

const TEXT = { title: 'ERR_PNPM_UNSUPPORTED_ENGINE after the update to node 24', got: 'ERR_PNPM_UNSUPPORTED_ENGINE', fix: 'Set engine-strict to false in the file .npmrc', why: 'The check is strict since version 9' };
const write = async (env, more = {}, json = {}) => (await call(env, '/api/v1/write', { ...ASKER, ...more, json: { ...TEXT, ...json } })).json;
const everything = (db) => db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({ name }) => JSON.stringify(db.raw.prepare(`SELECT * FROM "${name}"`).all())).join('\n');
const count = (env, table) => env.SECRET.raw.prepare(`SELECT count(*) AS c FROM ${table}`).get().c;
const ms = async (run) => { let best = Infinity; for (let i = 0; i < 8; i++) { const from = performance.now(); await run(); best = Math.min(best, performance.now() - from); } return best; };
const INDEXER = { headers: { 'user-agent': 'ExampleIndexer/2.0' } };
const CRAWLERS = [['HEAD', { method: 'HEAD' }], ['prefetch', { headers: { 'sec-purpose': 'prefetch' } }], ['Googlebot', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' } }], ['indexer', INDEXER]];

// 3
test('the words of a search are kept nowhere', async () => {
  const env = await fakeEnv();
  await write(env);
  for (const path of ['/find/my-password-is-hunter2', '/api/v1/find?q=my+password+is+hunter2', '/find?q=my+password+is+hunter2']) assert.equal((await call(env, path)).status, 200);
  assert.doesNotMatch(everything(env.PUBLIC) + everything(env.SECRET), /hunter2/);
});

// 4, 5
test('broken JSON and long addresses cost next to nothing', async () => {
  const env = await fakeEnv();
  assert.deepEqual(parseJson('{"title": "one\ntwo\tthree \\"four\\"", "fix": "a\\\\"}'), { title: 'one\ntwo\tthree "four"', fix: 'a\\' });
  for (const text of [`{"a":"${'\\"'.repeat(19500)}`, `{"a":"${'\n'.repeat(39000)}`, '"\n'.repeat(19500)]) assert.ok(await ms(() => parseJson(text)) < 25);
  for (const path of [`/find/x${'.'.repeat(15000)}y`, `/find/x${'.'.repeat(15000)}`, `/do/new/${'a//'.repeat(5000)}`, `/do/new/${'/'.repeat(15000)}x`]) {
    const t = await ms(() => call(env, path));
    assert.ok(t < 40, `${path.slice(0, 16)} ${t} ms`);
  }
  assert.match((await call(env, '/find/pnpm-fails).')).text, /pnpm fails/);
});

// 6
test('one big network cannot fill the list of waiting texts', async () => {
  const env = await fakeEnv(), said = [], word = (n) => [...(n % 9999991 + 1e6).toString(26)].map((c) => 'bcdfghjklmnpqrstvwxzaeiouy'[parseInt(c, 26)]).join('');
  for (let i = 1; i <= 260; i++) said.push((await call(env, '/api/v1/write', { ip: `2001:db8:7:${i.toString(16)}::5`, json: { title: `${word(i * 7919)} ${word(i * 104729)} ${word(i * 1299709)} does not start`, fix: `restart ${word(i * 15485863)}` } })).status);
  assert.equal(said.at(-1), 429);
  assert.ok(said.filter((x) => x === 201).length <= 250);
  assert.equal((await call(env, '/api/v1/write', { ip: '2001:db8:8:1::5', json: TEXT })).status, 201);
});

// 8
test('voices do not pass over to words they were not about', async () => {
  for (const change of [{ why: 'Because of the moon' }, { got: 'another error' }, { applies: 'Windows 98' }]) {
    const env = await fakeEnv(), t = await write(env, {}, { applies: 'Node 24' });
    for (const i of [2, 3, 4]) await call(env, '/api/v1/did', { ...await known(env, net(i), `old-hand-${i}`), json: { number: t.number, result: 'worked' } });
    assert.equal((await getText(env, t.number)).state, 'STILL TRUE');
    const r = await call(env, '/api/v1/write', { ...ASKER, key: t.key, json: { ...TEXT, applies: 'Node 24', ...change, number: t.number } });
    assert.ok(r.status < 300, r.text);
    const now = await getText(env, t.number);
    assert.deepEqual([now.state, now.worked], ['NOT CONFIRMED YET', 0]);
  }
});

// 9
test('a search gives its codes only to somebody who reads it, and none for "it did not work"', async () => {
  const env = await fakeEnv(), { number } = await write(env), path = '/find/ERR_PNPM_UNSUPPORTED_ENGINE-after-the-update-to-node-24', code = /\/do\/\d+\/\w+\/[a-z0-9]{12}\b/;
  const plain = (await call(env, path)).text;
  assert.match(plain, new RegExp(`/do/${number}/worked/[a-z0-9]{12}`));
  assert.match(plain, new RegExp(`/do/${number}/failed(?!/[a-z0-9]{12})`));
  for (const [name, how] of CRAWLERS.slice(1)) assert.doesNotMatch((await call(env, path, how)).text, code, name);
  const html = (await call(env, path, { headers: { accept: 'text/html' } })).text;
  assert.match(html, /<a href="[^"]*\/do\/[^"]*" rel="nofollow">/);
  assert.doesNotMatch(html, /<a href="[^"]*\/do\/[^"]*">/);
});

// 10
test('news stay new until somebody has read them', async () => {
  const env = await fakeEnv(), { number, key } = await write(env);
  const reports = async () => (await call(env, '/api/v1/desk', { ...ASKER, key })).json.reports;
  await reports();
  env.SECRET.raw.prepare('UPDATE desks SET seen = seen - 7200000, before = before - 7200000').run();
  await call(env, '/api/v1/did', { ...net(2), json: { number, result: 'worked', note: 'on Windows' } });
  const kept = () => JSON.stringify(env.SECRET.raw.prepare('SELECT * FROM desks').all()), before = kept();
  for (const path of ['/api/v1/desk', '/desk']) for (const [name, how] of CRAWLERS.slice(0, 2)) { await call(env, path, { ...ASKER, key, ...how }); assert.equal(kept(), before, `${path} ${name}`); }
  assert.equal((await reports()).length, 1);
  assert.notEqual(kept(), before);
});

// 11, 12
test('drafts have an end, and nobody makes one by looking', async () => {
  const env = await fakeEnv(), at = '/write?title=esbuild+ends+with+127&fix=gcompat';
  for (const [name, how] of CRAWLERS) { await call(env, at, how); assert.equal(count(env, 'drafts'), 0, name); }
  await call(env, at);
  assert.equal(count(env, 'drafts'), 1);
  for (let i = 0; i < 105; i++) await call(env, `/do/new/esbuild-ends-with-${i}/gcompat`, net(5));
  assert.equal(count(env, 'drafts'), 101);
  assert.match((await call(env, '/do/new/esbuild-ends/gcompat', net(5))).text, /NOT NOW[^]*:00 UTC/);
  assert.match((await call(env, '/do/new/esbuild-ends/gcompat', net(6))).text, /\/publish/);
});
test('looks a minute have an end', async () => {
  const env = await fakeEnv(), { number } = await write(env), at = Date.now() + 600000, real = Date.now;
  Date.now = () => at;
  try { for (let i = 0; i < 90; i++) assert.equal((await call(env, '/api/v1/seen', { method: 'POST', body: JSON.stringify({ n: number, s: 10 }) })).status, 204); } finally { Date.now = real; }
  assert.equal(env.PUBLIC.raw.prepare('SELECT human_opens AS c FROM counts WHERE text = ?').get(number).c, 60);
});

// 13
test('a used address does not wipe the newer word', async () => {
  const env = await fakeEnv(), { number } = await write(env);
  const say = async (act) => { const a = addressOf((await call(env, `/do/${number}/${act}`, net(2))).text, `/do/${number}/${act}/`); await call(env, a, net(2)); return a; };
  const row = () => { const { result, weight } = env.PUBLIC.raw.prepare('SELECT result, weight FROM reports WHERE weight > 0').get(); return [result, weight]; };
  const first = await say('worked');
  assert.equal(row()[0], 'worked');
  await say('failed');
  const before = row();
  assert.equal(before[0], 'failed');
  await call(env, first, net(2));
  assert.deepEqual(row(), before);
});

// 14
test('a code does not open again after 1,024 hours', async () => {
  const env = await fakeEnv(), now = Date.UTC(2027, 0, 4, 9, 30), hour = 3600000;
  for (const start of [now, now + 500 * hour, now + 1023 * hour]) {
    const code = await codeFor(env, '7/worked', start);
    assert.deepEqual(await Promise.all([0, 24, 25, 1023, 1024, 1030, 2048].map((h) => checkCode(env, '7/worked', code, start + h * hour))), ['ok', 'ok', 'old', 'old', 'wrong', 'wrong', 'wrong']);
  }
});

// 15
test('a used address does not bring back older words about yourself', async () => {
  const env = await fakeEnv(), me = await known(env, net(2), 'old-hand'), is = () => env.PUBLIC.raw.prepare("SELECT about FROM profiles WHERE name = 'old-hand'").get().about;
  const about = addressOf((await call(env, '/do/about/I-repair-builds', me)).text, '/do/about/I-repair-builds/');
  await call(env, about, me);
  assert.equal(is(), 'I repair builds');
  await call(env, '/api/v1/name', { ...me, json: { about: 'I read logs' } });
  await call(env, about, me);
  assert.equal(is(), 'I read logs');
});

// 16
test('an address with a login before a foreign place is left out in one piece', () => {
  const out = (s) => tame(blacken(s).text).text;
  assert.equal(out('see https://gotcha.openautark.com@evil.example/x now'), 'see [an address, left out by GOTCHA] now');
  assert.equal(out('see https://a:b@evil.example/x now'), 'see [an address, left out by GOTCHA] now');
});


test('indexers may read but do not act for a reader', async () => {
  const env = await fakeEnv(), { number } = await write(env), path = '/do/' + number + '/like';
  const reader = { ...net(2), headers: { 'user-agent': 'ChatGPT-User/1.0' } };
  const confirmation = addressOf((await call(env, path, reader)).text, path + '/');
  assert.ok(confirmation);
  for (const ua of ['ExampleINDEXER/2.0', 'ExampleCrawler', 'ExampleSpider']) {
    const scan = { ...net(2), headers: { 'user-agent': ua } };
    assert.equal((await call(env, '/find/esbuild', scan)).status, 200);
    assert.equal((await call(env, confirmation, scan)).status, 403);
    assert.equal((await getText(env, number)).likes, 0);
  }
  assert.equal((await call(env, confirmation, reader)).status, 200);
  assert.equal((await getText(env, number)).likes, 1);
});
