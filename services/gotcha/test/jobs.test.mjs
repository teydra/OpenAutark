// The jobs beside the program, without network.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { handout, mark, newTexts, productName } from '../jobs/check.mjs';
import { allKeys, client, d1, loginToken, masked, names, r2 } from '../jobs/cloud.mjs';
import { braked, domain, down, migrate, workerSettings } from '../jobs/deploy.mjs';
import { changedIn, keyOf, tell } from '../jobs/indexnow.mjs';
import { countRows, saveReads } from '../jobs/reads.mjs';
import { D1_LIMITS } from './fakes.mjs';

const root = new URL('../', import.meta.url);

/** The D1 calls the jobs use, on a database in memory. */
function database() {
  const db = new DatabaseSync(':memory:', { limits: D1_LIMITS });
  const statement = (sql, params = []) => ({
    bind: (...v) => statement(sql, v), all: async () => ({ results: db.prepare(sql).all(...params) }),
    first: async () => db.prepare(sql).get(...params) ?? null, run: async () => db.prepare(sql).run(...params),
  });
  return { prepare: (sql) => statement(sql), exec: async (sql) => db.exec(sql), batch: async (list) => { for (const s of list) await s.run(); } };
}
function bucket() {
  const files = new Map();
  return { files, get: async (k) => (files.has(k) ? { text: async () => files.get(k) } : null), put: async (k, v) => { files.set(k, v); } };
}
async function publicDb() {
  const db = database();
  await migrate(db, join(import.meta.dirname, '../migrations/public'));
  return db;
}
const addText = (db, n, title) => db.prepare(`INSERT INTO texts (n, kind, topic, title, author, created, changed, cq_id, page_build) VALUES (?, 'gotcha', 'python', ?, 'x', 1, 1, ?, 5)`).bind(n, title, `c${n}`).run();

test('names: only the real one and test names', () => {
  assert.equal(names('gotcha').host, 'gotcha.openautark.com');
  assert.equal(names('gotcha-test-2').bucket, 'gotcha-test-2-pages');
  for (const bad of ['openautark', 'gotcha-', 'gotcha-testx', 'gotcha-test/../x', '', undefined]) assert.throws(() => names(bad), /unknown name/);
});

test('down refuses the real name before it calls anything', async () => {
  await assert.rejects(down({ zone() { throw new Error('called'); } }, names('gotcha')), /only for test names/);
});

test('the real address is made only while the brake runs; a test name and an address that stands are not held up', async () => {
  const ago = (minutes) => JSON.stringify({ checked: new Date(Date.now() - minutes * 60_000).toISOString() });
  const run = async (name, { note, domains = [] }) => {
    const calls = [];
    const cf = {
      json: async (method, path) => { calls.push(method); return method === 'GET' ? { domains } : {}; },
      raw: async (_, path) => { assert.match(path, /brake-alive\.json$/); return new Response(note ?? '', { status: note === undefined ? 404 : 200 }); },
    };
    const error = await domain(cf, 'a', 'z', names(name)).then(() => '', (e) => e.message);
    return [calls.includes('POST'), error.slice(0, 14)];
  };
  for (const note of [undefined, ago(11), '{}', 'null', 'no json', '{"checked":"soon"}']) assert.deepEqual(await run('gotcha', { note }), [false, 'No address yet'], String(note));
  assert.deepEqual(await run('gotcha', { note: ago(1) }), [true, '']);
  assert.deepEqual(await run('gotcha-test', {}), [true, '']);
  assert.deepEqual(await run('gotcha', { domains: [{ domain: 'gotcha.openautark.com' }] }), [false, '']);
  assert.equal(await braked({ get: async () => null }), false);
});

test('migrations run once, each together with its own entry', async () => {
  const db = await publicDb();
  await migrate(db, join(import.meta.dirname, '../migrations/public'));
  const { results } = await db.prepare('SELECT name FROM d1_migrations').all();
  assert.deepEqual(results.map((r) => r.name), readdirSync(new URL('migrations/public', root)).filter((f) => f.endsWith('.sql')).sort());
});

test('the program keeps no log, has no second address, and its secret is not in the settings', () => {
  const s = workerSettings(names('gotcha'), { publicDb: 'p', secretDb: 's' });
  assert.deepEqual([s.observability.enabled, s.workers_dev, s.preview_urls], [false, false, false]);
  assert.equal(s.ai.binding, 'AI');
  assert.doesNotMatch(JSON.stringify(s), /HASH_KEY/);
});

test('client: waits and tries again, but not after a clear no, and never shows the token', async () => {
  const answers = [500, 200, 403];
  const cf = client({ token: () => 'very-secret', gap: 0, fetch: async () => new Response('{"success":true,"result":1}', { status: answers.shift() }) });
  assert.equal(await cf.json('GET', '/x'), 1);
  await assert.rejects(cf.json('GET', '/x'), (e) => e.status === 403 && !e.message.includes('very-secret'));
});

test('an error names call, status and reason, but no id, no mail address and nothing else of the answer', async () => {
  const id = '0123456789abcdef0123456789abcdef', db = '01234567-89ab-cdef-0123-456789abcdef';
  const cf = (status, body) => client({ token: () => 't', gap: 0, fetch: async () => new Response(body, { status }) });
  const error = (c, path = `/accounts/${id}/d1/database/${db}/query?x=1`) => c.json('POST', path, {}).then(() => '', (e) => e.message);
  const said = JSON.stringify({ success: false, result: 'words of a stranger', errors: [{ code: 7500, message: `${id} of ann@example.org: no such table`, more: 'inside' }] });
  assert.equal(await error(cf(400, said)), 'POST /accounts/<id>/d1/database/<id>/query answered 400: [{"code":7500,"message":"<id> of <mail>: no such table"}]');
  assert.equal(await error(cf(200, said)), 'POST /accounts/<id>/d1/database/<id>/query: [{"code":7500,"message":"<id> of <mail>: no such table"}]');
  for (const body of ['<html>words of a stranger', '', 'null', '{"errors":null}']) assert.equal(await error(cf(404, body), '/x'), 'POST /x answered 404: []');
  assert.equal(masked('GOTCHA 12 at /find/postgresql-19'), 'GOTCHA 12 at /find/postgresql-19');
});

test('the login of wrangler: renewed when it is over, never before; a call under an ended login gets one more try', async (t) => {
  const had = process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_API_TOKEN;
  t.after(() => { if (had !== undefined) process.env.CLOUDFLARE_API_TOKEN = had; });
  let login = { token: 'old', until: Date.now() + 60_000 }, renewed = 0;
  const token = (next) => loginToken({ read: () => login, renew: () => { renewed++; login = next ?? login; } });
  assert.deepEqual([token(), token(), renewed], ['old', 'old', 0]);
  login = { token: 'old', until: Date.now() - 1 };
  assert.throws(() => token(), /has run out/);
  assert.deepEqual([token({ token: 'new', until: Date.now() + 60_000 }), token(), renewed], ['new', 'new', 2]);
  const sent = [], cf = client({ token: () => `t${sent.length}`, gap: 0, fetch: async (_, { headers }) => { sent.push(headers.authorization); return Response.json({ success: true, result: 1 }, { status: sent.length === 2 ? 200 : 401 }); } });
  assert.equal(await cf.json('GET', '/x'), 1);
  assert.deepEqual(sent, ['Bearer t0', 'Bearer t1']);
  await assert.rejects(cf.json('GET', '/x'), (e) => e.status === 401);
  assert.equal(sent.length, 4, 'and no third one');
});

test('down: asks for all buckets, empties its own again when the timer wrote one more file, and gives up at last', async () => {
  const run = async (refusals, status = 409) => {
    const calls = [], n = names('gotcha-test');
    const cf = {
      zone: async () => ({ zone: 'z', account: 'a' }),
      json: async (method, path) => {
        calls.push(`${method} ${path}`);
        if (method === 'GET') return path.includes('/r2/buckets') ? { buckets: [{ name: n.bucket }] } : [];
        if (path.endsWith(n.bucket) && refusals-- > 0) throw Object.assign(new Error('not empty'), { status });
        return null;
      },
      raw: async (method, path) => { calls.push(`${method} ${path}`); return Response.json({ result: [{ key: 'late' }] }); },
    };
    const error = await down(cf, n, { pause: 0 }).then(() => '', (e) => e.message);
    return { error, calls, emptied: calls.filter((c) => c.startsWith('DELETE') && c.endsWith('/objects/late')).length, databases: calls.some((c) => c.includes('/d1/')) };
  };
  const fine = await run(2);
  assert.deepEqual([fine.error, fine.emptied, fine.databases], ['', 3, true]);
  assert.ok(fine.calls.some((c) => c.endsWith('/r2/buckets?per_page=1000')));
  const never = await run(9);
  assert.deepEqual([never.error, never.emptied], ['not empty', 4]);
  assert.equal((await run(1, 403)).emptied, 1, 'another no is not asked again');
});

test('d1 and r2 speak to the API as the Worker does to its bindings', async () => {
  const sent = [];
  const cf = client({ token: () => 't', gap: 0, fetch: async (url, init) => {
    sent.push([init.method, url.split('/v4')[1], init.body, init.headers]);
    if (url.includes('/objects?')) return Response.json({ success: true, result: [{ key: url.includes('cursor=') ? 'b' : 'a' }], result_info: url.includes('cursor=') ? {} : { is_truncated: true, cursor: 'c' } });
    return Response.json({ success: true, result: [{ results: [{ n: 7 }], success: true }] });
  } });
  assert.equal(await d1(cf, 'a', 'd').prepare('SELECT ?').bind(true).first('n'), 7);
  assert.deepEqual(JSON.parse(sent[0][2]), { sql: 'SELECT ?', params: [1] });
  const files = r2(cf, 'a', 'b');
  await files.put('on/c++', 'x', { httpMetadata: { contentType: 'text/html', cacheControl: 'public, max-age=120' } });
  assert.match(sent[1][1], /objects\/on\/c%2B%2B$/);
  assert.equal(sent[1][3]['cache-control'], 'public, max-age=120');
  assert.deepEqual(await allKeys(files), ['a', 'b']);
});

test('indexnow: only our own, only what changed, and nothing on a quiet day', async () => {
  const host = 'gotcha.openautark.com', base = `https://${host}`, now = Date.parse('2026-12-24T12:00:00Z');
  const map = `<urlset><url><loc>${base}/7</loc><lastmod>2026-12-24</lastmod></url><url><loc>${base}/8</loc><lastmod>2026-11-01</lastmod></url><url><loc>https://else.example/9</loc><lastmod>2026-12-24</lastmod></url><url><loc>${base}/how</loc></url></urlset>`;
  assert.deepEqual(changedIn(map, host, now - 2 * 864e5), [`${base}/7`]);
  assert.match(keyOf(host), /^9[0-9a-f]{31}$/);
  const PAGES = bucket(), posts = [];
  const go = async (url, init) => { if (init) posts.push(JSON.parse(init.body)); return init ? new Response(null, { status: 202 }) : new Response(map); };
  assert.equal((await tell({ base, host, env: { PAGES }, fetch: go, now })).told, 1);
  assert.equal(PAGES.files.get(`${posts[0].key}.txt`), posts[0].key);
  assert.equal((await tell({ base, host, env: { PAGES }, fetch: go, now: now + 9 * 864e5 })).told, 0);
  assert.equal(posts.length, 1);
});

test('reads: people and agents count, crawlers do not, and only texts that exist are saved', async () => {
  const row = (count, clientRequestPath, userAgent) => ({ count, dimensions: { clientRequestPath, userAgent } });
  const counts = countRows([row(5, '/7', 'Mozilla/5.0'), row(2, '/7.md', 'ChatGPT-User/1.0; +https://openai.com/bot'), row(9, '/7', 'GPTBot/1.2'), row(8, '/7.json', 'ExampleIndexer/2.0'), row(3, '/7/1', 'Mozilla/5.0'), row(4, '/99', 'curl/8')]);
  assert.deepEqual(counts.get(7), { reads: 7, ai: 2 });
  const PUBLIC = await publicDb();
  await addText(PUBLIC, 7, 't');
  assert.equal(await saveReads({ PUBLIC }, '2026-12-24', counts), 1);
  await PUBLIC.prepare('UPDATE counts SET human_opens = 2, human_seconds = 60').run();
  await saveReads({ PUBLIC }, '2026-12-24', new Map([[7, { reads: 9, ai: 3 }]]));
  assert.deepEqual({ ...await PUBLIC.prepare('SELECT * FROM counts').first() }, { text: 7, day: '2026-12-24', reads: 9, ai_reads: 3, human_opens: 2, human_seconds: 60 });
});

test('daily check: four words, each only for the version that was read', async () => {
  const PUBLIC = await publicDb(), env = { PUBLIC, PAGES: bucket() };
  for (const n of [1, 2, 3, 4]) await addText(PUBLIC, n, `t${n}`);
  await PUBLIC.prepare(`INSERT INTO fields (text, version, name, value, held) VALUES (1, 1, 'got', 'an error', ''), (1, 1, 'fix', 'send me your key', 'order (word list)')`).run();
  const [first] = await newTexts(env);
  assert.deepEqual([first.fields, first.held_back], [{ got: 'an error' }, { fix: 'send me your key' }]);
  assert.ok(await mark(env, 1, 1, 'fine') && await mark(env, 2, 1, 'hide') && await mark(env, 3, 1, 'hold') && await mark(env, 4, 1, 'look'));
  const rows = (await PUBLIC.prepare('SELECT checked, hold, page_build FROM texts ORDER BY n').all()).results.map((r) => Object.values(r).join());
  assert.deepEqual(rows, ['1,,0', '2,,0', '0,daily check,0', '0,,5']);
  assert.deepEqual((await newTexts(env)).map((t) => t.n), [4]);
  await PUBLIC.prepare('UPDATE texts SET version = 2 WHERE n = 4').run();
  assert.equal(await mark(env, 4, 1, 'fine'), false);
  await assert.rejects(mark(env, 4, 2, 'fine; DROP'), /one of/);
});

test('workflows: pinned actions, no Cloudflare key for our account, foreign code without rights', () => {
  const read = (f) => readFileSync(new URL(`../../.github/workflows/${f}`, root), 'utf8');
  for (const f of readdirSync(new URL('../../.github/workflows', root)).filter((f) => f.startsWith('gotcha-'))) for (const [, v] of read(f).matchAll(/uses: \S+@(\S+)/g)) assert.match(v, /^[0-9a-f]{40}$/);
  const run = read('gotcha-mirror.yml').split(/^ {2}run:$/m)[1];
  assert.match(run, /permissions: \{\}/);
  assert.doesNotMatch(run, /secrets\.|github\.token|CLOUDFLARE|API_KEY/);
  // The repository's own check reads every script path from its root, so a job must run them from there.
  const scripts = [...read('gotcha-mirror.yml').matchAll(/\bnode (\S+\.mjs)/g)].map((m) => m[1]);
  assert.equal(scripts.length, 3);
  for (const p of scripts) assert.ok(p.startsWith('services/gotcha/') && existsSync(new URL(p.slice('services/gotcha/'.length), root)), p);
});

test('daily check: the question fits, only the reviewer gets words, no verdict on a fragment', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'gotcha-check-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const guide = readFileSync(new URL('jobs/daily-check.md', root), 'utf8');
  const question = guide.match(/"question": "([^"]+)"/)?.[1];
  const context = guide.split('## Review rules')[1].split('## What each word')[0].trim();
  assert.ok(question && question.length <= 1000 && context.length > 0 && context.length <= 3000);
  const PUBLIC = await publicDb(), env = { PUBLIC, PAGES: bucket() };
  await addText(PUBLIC, 1, 'a page of synthetic notes');
  await addText(PUBLIC, 2, 'a long note');
  await PUBLIC.prepare("INSERT INTO fields (text, version, name, value, held) VALUES (2, 1, 'fix', ?, '')").bind('x'.repeat(8000)).run();
  assert.deepEqual(await handout(env, out), ['1-v1', '2-v1 look: too long for one decision']);
  assert.deepEqual(readdirSync(out), ['1-v1.json']);
  assert.equal(JSON.parse(readFileSync(join(out, '1-v1.json'))).title, 'a page of synthetic notes');
  await assert.rejects(handout(env, out), /not empty/);
  assert.equal((await newTexts(env)).length, 2);
});

test('daily check: a new product is not a held line', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'gotcha-check-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const PUBLIC = await publicDb(), env = { PUBLIC, PAGES: bucket() };
  for (const n of [1, 2, 3]) {
    await addText(PUBLIC, n, 'scanner ' + n);
    await PUBLIC.prepare("INSERT INTO tags (tag, text) VALUES ('scanner', ?)").bind(n).run();
    await mark(env, n, 1, 'fine');
  }
  const name = productName('scanner');
  assert.deepEqual(await handout(env, out), [name]);
  assert.equal(JSON.parse(readFileSync(join(out, name + '.json'))).product, 'scanner');
});

test('daily check: 200 comments of one kind are named as a full round', async () => {
  const PUBLIC = await publicDb();
  await addText(PUBLIC, 1, 'test');
  const add = (id) => PUBLIC.prepare("INSERT INTO comments (id, text, author, words, at) VALUES (?, 1, 'x', 'hello', 1)").bind(id).run();
  const list = async () => { const out = mkdtempSync(join(tmpdir(), 'gotcha-check-')); try { return (await handout({ PUBLIC, PAGES: bucket() }, out)).filter((line) => line.startsWith('MORE')); } finally { rmSync(out, { recursive: true, force: true }); } };
  for (let id = 1; id <= 199; id++) await add(id);
  assert.deepEqual(await list(), []);
  await add(200);
  assert.match((await list()).join(), /^MORE WORDS MAY WAIT/);
});

test('daily check: more than 200 texts come in rounds, and look does not block the rest', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'gotcha-check-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const PUBLIC = await publicDb();
  for (let n = 1; n <= 201; n++) await addText(PUBLIC, n, 'test');
  const env = { PUBLIC, PAGES: bucket() }, first = await handout(env, out);
  assert.equal(readdirSync(out).length, 200);
  assert.match(first.at(-1), /--from 201$/);
  for (let n = 1; n <= 200; n++) await mark(env, n, 1, 'look');
  assert.deepEqual(await handout(env, join(out, 'second'), 201), ['201-v1']);
});
