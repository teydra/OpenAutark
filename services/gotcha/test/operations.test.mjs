// What a bad day must not do: a fast flood, a deaf statistics service, a note that forgets its end,
// a database that rests, a second `up` over a place that lives. No network, no real clock.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { guardByLogin, run } from '../guard/by-login.mjs';
import { decide, LIMITS } from '../guard/decide.mjs';
import { busyRule } from '../guard/rule-texts.mjs';
import { look } from '../guard/worker.mjs';
import { client, names } from '../jobs/cloud.mjs';
import { firstTexts } from '../jobs/files.mjs';
import { BUILD } from '../src/config.mjs';
import { timer } from '../src/cron.mjs';
import { broken, busy, how, llmsTxt } from '../src/legal.mjs';
import { fineCounts, homeSpec, indexSpec } from '../src/lists.mjs';
import { importTexts, publishAll } from '../src/make.mjs';
import { freshen, wipe } from '../src/store.mjs';
import { call, fakeEnv } from './fakes.mjs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const n = names('gotcha-test');
const at = (time) => new Date(`2026-12-24T${time}Z`);
const MIDNIGHT = '2026-12-25T00:00:00.000Z';

/** Two routes, a bucket and a clock that only moves when somebody sleeps. `calls(minutes)`: how many were made by then. */
function place(calls = () => 0) {
  const me = { routes: ['/*', '/'].map((p, i) => ({ id: `r${i}`, pattern: n.host + p, script: n.worker })), files: new Map(), looks: 0, ms: 0 };
  me.clock = () => me.ms;
  me.sleep = async (ms) => { me.ms += ms; };
  me.zone = async () => ({ zone: 'z', account: 'a' });
  me.rowLooks = 0;
  me.graphql = async (query, v) => {
    if (query.includes('d1AnalyticsAdaptiveGroups')) {
      me.rowLooks++;
      return { viewer: { accounts: [{ rows: [{ sum: { rowsRead: 1200, rowsWritten: 40 } }] }] } };
    }
    me.looks++;
    const reading = calls(me.ms / 60_000);
    if (reading instanceof Error) throw reading;
    // The timer can wake partway through a minute. Analytics still counts whole requests.
    const now = Math.floor(reading), before = Math.floor(calls(me.ms / 60_000 - 1));
    return { viewer: { accounts: [{ day: [{ dimensions: { scriptName: v.script }, sum: { requests: now } }, { dimensions: { scriptName: 'x' }, sum: { requests: 1 } }], minutes: [{ sum: { requests: now - before } }] }] } };
  };
  me.raw = async (method, path, { body } = {}) => {
    const key = path.split('/objects/')[1];
    if (method === 'PUT') me.files.set(key, body);
    return me.files.has(key) ? new Response(me.files.get(key)) : new Response('', { status: 404 });
  };
  me.json = async (method, path, body) => {
    if (method === 'GET') return structuredClone(me.routes);
    const route = me.routes.find((r) => path.endsWith(r.id));
    delete route.script;
    return Object.assign(route, body);
  };
  me.note = () => JSON.parse(me.files.get('a/brake.json') ?? 'null');
  me.closed = () => me.routes.every((r) => !r.script);
  return me;
}

test('the brake: a quiet day costs one look, a day near the limit is looked at about every minute, and a run ends before the next', async () => {
  const quiet = place((m) => 400 + 20 * m);
  await run(quiet, n.name, quiet);
  assert.deepEqual([quiet.looks, quiet.rowLooks], [1, 1]);
  const near = place((m) => 27_000 + 300 * m);
  assert.equal((await run(near, n.name, near)).open, true);
  assert.deepEqual([near.looks, near.rowLooks], [5, 5]);
  assert.ok(near.ms <= 225_000, `the last look starts after ${near.ms / 1000} s`);
});

test('the brake: a flood that the first look only sees coming is closed in the same run', async () => {
  const cf = place((m) => 6_000 * (m + 2)); // 100 a second, begun two minutes before
  const done = await run(cf, n.name, cf);
  assert.deepEqual([done.open, done.changed, cf.closed()], [false, true, true]);
  assert.ok(6_000 * (cf.ms / 60_000 + 2) < 40_000);
});

test('the brake: three looks in a row that cannot count close it, also within one run', async () => {
  const cf = place((m) => (m < 0.5 ? 27_000 + 300 * m : new Error('statistics: gone')));
  const done = await run(cf, n.name, cf);
  assert.deepEqual([done.blind, done.changed, cf.closed(), cf.looks], [true, true, true, 4]);
});

test('the brake: when the last look of a run cannot count, the run has failed, so that the next one goes on counting', async () => {
  const cf = place((m) => (m < 3 ? 27_000 + 300 * m : new Error('statistics: gone')));
  await assert.rejects(run(cf, n.name, cf), /gone/);
  assert.ok(!cf.closed());
});

test('the brake: the limits of its timer fit into each other, and into the 5 minutes', () => {
  const shell = Number(/timeout -k 3 (\d+)/.exec(read('guard/timer.ps1'))[1]), python = Number(/^LIMIT = (\d+)/m.exec(read('guard/timer.py'))[1]);
  assert.ok(275 < shell && shell + 3 < python && python < 300, `${shell} ${python}`);
  assert.match(read('guard/timer.ps1'), /ExecutionTimeLimit \(New-TimeSpan -Minutes 5\)/);
});

test('statistics that answer 429 end within a minute, and the third run that cannot count closes the place', async (t) => {
  const waits = [], attempts = [];
  t.mock.method(globalThis, 'setTimeout', (go, ms = 0) => { waits.push(ms); queueMicrotask(go); return 0; });
  const cf = place(), real = client({ token: () => 'x', gap: 0, fetch: async (_, { body }) => {
    attempts.push(JSON.parse(body).query.includes('d1AnalyticsAdaptiveGroups') ? 'rows' : 'calls');
    return new Response('slow down', { status: 429 });
  } });
  cf.graphql = real.graphql;
  const done = await guardByLogin(cf, n.name, { failures: 2 });
  assert.deepEqual([done.blind, cf.closed()], [true, true]);
  // Both sources start before either retries. Each can spend 20 s per answer plus one short wait.
  assert.deepEqual(attempts.slice(0, 2).sort(), ['calls', 'rows']);
  assert.deepEqual(attempts.slice(2).sort(), ['calls', 'rows']);
  assert.deepEqual(waits, [15_000, 15_000]);
});

test('statistics that never answer are given up after 20 seconds', async (t) => {
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return undefined; });
  t.mock.method(globalThis, 'setTimeout', (go) => { queueMicrotask(go); return 0; });
  await assert.rejects(client({ token: () => 'x', gap: 0, fetch: async () => { throw new Error('no answer'); } }).graphql('q', {}), /no answer/);
  assert.deepEqual(limits, [20_000, 20_000]);
});

test('the note of the brake gets its end when a surge becomes a full day, in both stages', async () => {
  const cf = place();
  const one = (calls, speed, now) => guardByLogin(cf, n.name, { pretend: { calls, total: calls, speed, now } });
  await one(25_000, 11_000, at('10:00:00'));
  assert.equal(cf.note().until, null);
  assert.equal((await one(36_000, 11_000, at('10:05:00'))).changed, false);
  assert.deepEqual(cf.note(), { open: false, since: at('10:00:00').toISOString(), until: MIDNIGHT });
  await assert.rejects(one(5_000, 0, at('10:20:00')), /fewer calls than before/);
  assert.ok(cf.closed());

  const files = new Map(), { phase, rule } = busyRule({ name: n.worker, host: n.host });
  const set = { id: 'set', rules: [{ id: 'mine', ...rule }] };
  const env = { SCRIPT: n.worker, HOST: n.host, ZONE: 'z', PAGES: { put: async (k, v) => files.set(k, v), get: async (k) => (files.has(k) ? new Response(files.get(k)) : null) } };
  const zone = { json: async (method, path, body) => (method === 'PATCH' ? Object.assign(set.rules[0], body) : path.includes(phase) ? set : null) };
  const two = (calls, speed, now) => look(env, { cf: zone, now, numbers: { calls, total: calls, speed, now } });
  await two(25_000, 11_000, at('10:00:00'));
  await two(36_000, 11_000, at('10:01:00'));
  assert.equal(JSON.parse(files.get('a/brake.json')).until, MIDNIGHT);
  await assert.rejects(two(5_000, 0, at('10:20:00')), /fewer calls than before/);
});

test('the brake: a few calls are no surge, however full the day of all programs is', async () => {
  for (const total of [59_995, 65_000, 69_999]) assert.equal(decide({ calls: 300, total, speed: 60, now: at('14:00:00') }).open, true, `${total}`);
  assert.equal(decide({ calls: 9_000, total: 58_000, speed: LIMITS.surge, now: at('14:00:00') }).open, false);
  // Below the surge speed the limit of the day comes in time: nothing slower gets far between two looks.
  assert.ok(LIMITS.accountClose + LIMITS.surge * LIMITS.ahead < 75_000);
});

// ---- what a second `up` must not bring back ----
const file = (env, key) => { const f = env.PAGES.files.get(key); return f ? new TextDecoder().decode(f.body) : ''; };
const ours = () => firstTexts(fileURLToPath(new URL('../texts', import.meta.url)));

test('deleted texts: one of our first texts that was deleted stays deleted, and its number shows nothing of it', async () => {
  const env = await fakeEnv(), texts = ours(), db = env.PUBLIC.raw;
  await importTexts(env, texts);
  await publishAll(env);
  const { title, house_key: key } = db.prepare('SELECT title, house_key FROM texts WHERE n = 9').get();
  await wipe(env, 9, Date.now());
  await publishAll(env);
  for (let round = 0; round < 2; round++) assert.deepEqual(await importTexts(env, texts), { added: 0, changed: 0 });
  // Also when the file in the repository was corrected meanwhile.
  assert.deepEqual(await importTexts(env, texts.map((x) => (x.title === title ? { ...x, applies: `${x.applies ?? ''} and newer` } : x))), { added: 0, changed: 0 });
  assert.equal(db.prepare('SELECT hidden FROM texts WHERE n = 9').get().hidden, 'deleted');
  for (const [name] of env.PAGES.files) {
    if (!/^(9(\.|\/|$)|home|index|sitemap|a\/)/.test(name)) continue;
    for (const words of [title, key]) assert.ok(!file(env, name).includes(words), `${name} still shows "${words}"`);
  }
  assert.match(file(env, '9.md'), /GOTCHA 9 was deleted/);
});

test('releases: `up` never puts older data over newer data in the bucket', async () => {
  const { sinceIsNewer } = await import('../jobs/deploy.mjs');
  const bucket = (made) => ({ get: async (key) => (made && key === 'since/index.json' ? { json: async () => ({ made }) } : null) });
  const mine = '2026-12-24T06:29Z';
  assert.equal(await sinceIsNewer(bucket(''), mine), true, 'an empty bucket gets it');
  assert.equal(await sinceIsNewer(bucket('2026-12-01T06:29Z'), mine), true);
  assert.equal(await sinceIsNewer(bucket('2027-01-20T06:29Z'), mine), false);
  assert.equal(await sinceIsNewer(bucket(mine), mine), true, 'the same data: a file that is missing still comes');
  assert.equal(await sinceIsNewer({ get: async () => ({ json: async () => { throw new SyntaxError('half a file'); } }) }, mine), true, 'a broken file is replaced');
  assert.match(read('jobs/deploy.mjs'), /if \(await sinceIsNewer\(/);
});

test('the weekly mirror has no schedule while its list of models is missing', () => {
  const yml = read('../../.github/workflows/gotcha-mirror.yml'), there = existsSync(new URL('../jobs/mirror-models.json', import.meta.url));
  assert.match(yml, /^ {2}workflow_dispatch:$/m);
  if (!there) assert.doesNotMatch(yml, /^\s*(schedule:|- cron:)/m);
});

// ---- the timer: what changed goes before what is only old ----
test('pages: a changed page waits for hours at most, although a hundred old ones are due every day', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, start = Date.UTC(2027, 0, 11);
  await importTexts(env, ours(), start);
  const add = db.prepare("INSERT INTO texts (n, kind, topic, title, author, created, changed, cq_id, checked) VALUES (?, 'gotcha', 'code', ?, 'house', 1, 1, ?, 1)");
  for (let i = 1000; i < 1200; i++) add.run(i, `text ${i}`, `cq${i}`);
  db.prepare('UPDATE texts SET page_build = ?').run(BUILD);
  const count = db.prepare('INSERT INTO counts (text, day, human_opens, human_seconds) VALUES (?, ?, 5, 5)');
  for (let i = 1100; i < 1200; i++) count.run(i, '2027-01-10');
  db.prepare('UPDATE texts SET page_build = 0 WHERE n BETWEEN 1000 AND 1029 OR n = 1150').run();
  await freshen(env, '2027-01-10').run();
  const waiting = () => db.prepare('SELECT count(*) AS c FROM texts WHERE page_build = 0').get().c;
  assert.equal(waiting(), 31, 'only old is not the same as changed');
  let runs = 0;
  while (waiting() && runs < 100) await timer(env, start + 600_000 * runs++);
  assert.ok(runs <= 24, `the changed pages were done after ${runs} runs`);
  while (db.prepare('SELECT count(*) AS c FROM texts WHERE page_build <> ?').get(BUILD).c && runs < 200) await timer(env, start + 600_000 * runs++);
  assert.ok(runs <= 144, `everything was done after ${runs} runs`);
});

test('pages: looking for old pages reads the index, not every text', async () => {
  const env = await fakeEnv(), asked = [], prepare = env.PUBLIC.prepare.bind(env.PUBLIC);
  env.PUBLIC.prepare = (sql) => { asked.push(sql); return prepare(sql); };
  await timer(env, Date.UTC(2026, 11, 24, 12, 40));
  const queries = new Set(asked.filter((sql) => /SELECT n FROM texts WHERE page_build/.test(sql)));
  assert.equal(queries.size, 2);
  for (const sql of queries) assert.doesNotMatch(env.PUBLIC.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(sql.includes('?1') ? [5] : [])).map((r) => r.detail).join(), /SCAN texts/, sql);
});

test('pages: one that fails every time holds nobody up', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, start = Date.UTC(2027, 0, 11), put = env.PAGES.put;
  await importTexts(env, ours(), start);
  db.prepare('UPDATE texts SET page_build = CASE WHEN n > 30 THEN 0 ELSE ? END').run(BUILD);
  const last = db.prepare('SELECT max(n) AS n FROM texts').get().n;
  env.PAGES.put = async (key, ...more) => { if (new RegExp(`^${last}(\\D|$)`).test(key)) throw new Error('the bucket does not want it'); return put.call(env.PAGES, key, ...more); };
  for (let i = 0; i < 36; i++) await timer(env, start + 600_000 * i).catch(() => {});
  assert.deepEqual(db.prepare('SELECT n FROM texts WHERE page_build = 0').all().map((r) => r.n), [last]);
});

// ---- sentences that must be true ----
const LIMIT_WORDS = ["D1_ERROR: Your account has exceeded D1's free tier daily row read limit", 'D1_ERROR: Your account has reached its daily D1 Free tier row write limit', "D1_ERROR: Your account has exceeded D1's free tier daily limit"];
const breaks = (env, text) => { env.PUBLIC.prepare = () => { throw new Error(text); }; env.PUBLIC.batch = async () => { throw new Error(text); }; };

test('the database rests until midnight: the answer says when, and asks nobody to call every minute', async () => {
  for (const text of LIMIT_WORDS) {
    const env = await fakeEnv({ TELL_ERRORS: false });
    breaks(env, text);
    for (const path of ['/find/qqzx-nobody-wrote-this', '/api/v1/find?q=qqzx']) {
      const r = await call(env, path), wait = Number(new Headers(r.headers).get('retry-after'));
      assert.equal(r.status, 503, path);
      assert.ok(wait > 0 && wait <= 86_400, `retry-after ${wait}`);
      assert.match(r.text, /00:00 UTC/);
      assert.doesNotMatch(r.text, /in a minute/);
      assert.match(r.text, /https:\/\/[^\s"<]+\/index/);
    }
  }
  const env = await fakeEnv({ TELL_ERRORS: false });
  breaks(env, 'D1_ERROR: D1 DB is overloaded. Requests queued for too long.');
  const r = await call(env, '/find/qqzx-nobody-wrote-this');
  assert.equal(r.status, 500);
  assert.match(r.text, /in a minute/);
});
test('a tool of an MCP client hears the same: midnight, and how long to wait', async () => {
  const env = await fakeEnv({ TELL_ERRORS: false }), ask = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'find', arguments: { words: 'qqzx' } } };
  breaks(env, LIMIT_WORDS[0]);
  const r = await call(env, '/mcp', { json: ask });
  assert.equal(r.status, 503, r.text);
  assert.equal(r.json.id, 7);
  assert.match(r.json.error.message, /00:00 UTC/);
  assert.ok(Number(new Headers(r.headers).get('retry-after')) > 0);
});
test('the wait ends at midnight UTC', () => {
  const error = new Error(LIMIT_WORDS[0]);
  assert.equal(broken(error, Date.UTC(2026, 11, 24, 23, 59, 0)).headers['retry-after'], '60');
  assert.equal(broken(new Error('query failed', { cause: error }), Date.UTC(2026, 11, 24, 12)).headers['retry-after'], '43200');
  assert.equal(broken(undefined, 0).status, 500);
});

test('pages say only what is so: the index holds what we checked, and no wait is named that one stage does not have', async () => {
  const env = await fakeEnv(), now = Date.now();
  await importTexts(env, ours(), now);
  const plain = (spec) => [spec.title, spec.description, ...spec.lines.map((l) => [l.h, l.h2, l.p, l.li, l.go, l.url].filter(Boolean).join(' '))].join('\n');
  const texts = [plain(await homeSpec(env, now)), plain(await indexSpec(env, await fineCounts(env), now)), plain(how()), plain(busy()), llmsTxt()];
  for (const t of texts) assert.doesNotMatch(t, /every text is in it|index: all texts|INDEX: all|every text, (if|for)|wait 10 seconds/i);
  assert.match(texts[0], /every text that we have checked/);
  assert.match(texts[1], /not checked yet[^\n]*\/all/);
  for (const name of ['README.md', 'guard/README.md']) assert.doesNotMatch(read(name), /open only while its brake/);
  assert.match(read('guard/README.md'), /What stage 1 does not catch/);
});
