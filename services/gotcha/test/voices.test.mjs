// One computer is one voice: over days, with several names at once, and never through the page of another site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';
import { DAY, LIMITS } from '../src/config.mjs';
import { clean } from '../src/cron.mjs';
import { network } from '../src/identity.mjs';

const real = Date.now, T0 = Date.UTC(2027, 0, 4, 9);
const on = (days) => { Date.now = () => T0 + days * DAY; };
test.afterEach(() => { Date.now = real; });

const write = async (env, ip, title = 'ERR_PNPM_UNSUPPORTED_ENGINE after the update to node 24') => (await call(env, '/api/v1/write', { ip, json: { title, fix: 'Set engine-strict to false in the file .npmrc' } })).json;
const named = async (env, ip, name) => { const r = (await call(env, '/api/v1/name', { ip, json: { name } })).json; assert.ok(r.key, JSON.stringify(r)); return r.key; };
const did = async (env, n, more = {}) => (await call(env, '/api/v1/did', { json: { number: n, result: 'worked' }, ...more }));
const row = (env, n) => env.PUBLIC.raw.prepare('SELECT * FROM texts WHERE n = ?').get(n);

test('waiting a day does not make one computer into two voices', async () => {
  const env = await fakeEnv(), ip = '198.51.100.7';
  on(0);
  const key = await named(env, ip, 'patient-one'), { number: n } = await write(env, ip);
  on(8);
  const r = await did(env, n, { ip, key });
  assert.match(r.json.message, /same network as the text/);
  on(9);
  await did(env, n, { ip });
  assert.equal(row(env, n).state, 'NOT CONFIRMED YET');
  assert.equal(row(env, n).worked, 0);
});

test('two names of one network on two days are one voice, two networks are two', async () => {
  const env = await fakeEnv(), ip = '198.51.100.8';
  on(0);
  const a = await named(env, ip, 'quiet-one'), b = await named(env, ip, 'quiet-two'), c = await named(env, '192.0.2.77', 'far-away'), { number: n } = await write(env, '203.0.113.90');
  on(8); await did(env, n, { ip, key: a });
  on(9); const second = await did(env, n, { ip, key: b });
  assert.match(second.json.message, /same network as another report/);
  assert.equal(row(env, n).worked, 1);
  assert.notEqual(row(env, n).state, 'STILL TRUE');
  on(10); await did(env, n, { ip: '192.0.2.77', key: c });
  assert.equal(row(env, n).state, 'STILL TRUE');
});

test('one house with many IPv6 networks is one voice', async () => {
  const env = await fakeEnv();
  on(0);
  const { number: n } = await write(env, '2001:db8:7:1::5');
  on(1);
  assert.match((await did(env, n, { ip: '2001:db8:7:2::9' })).json.message, /same network as the text/);
  assert.match((await did(env, n, { ip: '2001:db8:8:2::9' })).json.message, /^Counted\. Thank you\.$/);
});

test('three names of one network at the same moment count once', async () => {
  const env = await fakeEnv(), ip = '198.51.100.9';
  on(0);
  const keys = [];
  for (const x of ['swarm-aa', 'swarm-bb', 'swarm-cc']) keys.push(await named(env, ip, x));
  const { number: n } = await write(env, '203.0.113.91');
  on(8);
  slow(env.PUBLIC);
  await Promise.all(keys.map((key) => did(env, n, { ip, key })));
  assert.equal(env.PUBLIC.raw.prepare('SELECT count(*) AS c FROM reports WHERE text = ? AND weight > 0').get(n).c, 1);
  assert.notEqual(row(env, n).state, 'STILL TRUE');
});
/** Every answer of the database takes a moment, so that calls overlap as they do in the real place. */
function slow(d1) {
  const prepare = d1.prepare.bind(d1), wait = () => new Promise((go) => { setTimeout(go, 3); });
  const late = (s) => ({ ...s, bind: (...a) => late(s.bind(...a)), all: async () => { await wait(); return s.all(); }, run: async () => { await wait(); return s.run(); }, first: async (c) => { await wait(); return s.first(c); } });
  d1.prepare = (sql) => late(prepare(sql));
}

test('what tells networks apart is kept twelve months, not the address itself, and never the same for two texts', async () => {
  const env = await fakeEnv(), ip = '198.51.100.10';
  on(0);
  const a = await write(env, ip), b = await write(env, ip, 'TS2307 cannot find module after moving the folder');
  assert.ok(row(env, a.number).net && row(env, a.number).net !== row(env, b.number).net);
  on(300); await clean(env, Date.now());
  assert.ok(row(env, a.number).net);
  on(370); await clean(env, Date.now());
  assert.equal(row(env, a.number).net, '');
});

test('two names of one network on two days do not solve a question', async () => {
  const env = await fakeEnv(), ip = '198.51.100.11';
  on(0);
  const q = (await call(env, '/api/v1/write', { ip: '203.0.113.92', json: { title: 'Why does wrangler say error 1027 at night?', kind: 'question' } })).json.number;
  const step = (more, json) => call(env, '/api/v1/step', { ip, json: { number: q, ...json }, ...more });
  const { key } = (await call(env, '/api/v1/name', { ip: '192.0.2.78', json: { name: 'night-owl' } })).json;
  const first = await step({}, { tried: 'waited until midnight UTC', result: 'it works again', solved: true });
  assert.equal(first.status, 201, first.text);
  on(1); await step({}, { solved: 1 });
  assert.equal(row(env, q).kind, 'question');
  on(8); await step({ ip: '192.0.2.78', key }, { solved: 1 });
  assert.equal(row(env, q).kind, 'gotcha');
});

const FOREIGN = [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://example.org' }, { origin: 'null' }];
test('the page of another site cannot write, like, confirm or comment through its visitors', async () => {
  const env = await fakeEnv(), { number: n } = await write(env, '203.0.113.93');
  const before = row(env, n);
  for (const headers of FOREIGN) {
    for (const [what, json] of [['did', { number: n, result: 'worked' }], ['like', { number: n }], ['comment', { number: n, text: 'it also helps on debian' }], ['write', { title: 'E404 from a page of another site', fix: 'nothing' }], ['name', { name: 'from-elsewhere' }], ['report', { number: n, why: 'this is wrong in line two' }]]) {
      const r = await call(env, `/api/v1/${what}`, { json, headers });
      assert.equal(r.status, 403, `${what} ${JSON.stringify(headers)} ${r.text}`);
      assert.match(r.json.error, /another site/);
    }
    const mcp = await call(env, '/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'did', arguments: { number: n, result: 'worked' } } }, headers: { ...headers, accept: 'application/json, text/event-stream' } });
    assert.match(mcp.text, /another site/);
    assert.match((await call(env, `/write/comment/${n}`, { form: { text: 'from a form of another site' }, headers })).text, /another site/);
  }
  assert.deepEqual(row(env, n), before);
  assert.equal(env.SECRET.raw.prepare("SELECT count(*) AS c FROM limits WHERE kind = 'reports'").get().c, 0);
  assert.equal((await call(env, '/api/v1/find?q=pnpm', { headers: FOREIGN[0] })).status, 200);
  const found = await call(env, '/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find', arguments: { words: 'pnpm', q: 'pnpm' } } }, headers: { origin: 'https://example.org' } });
  assert.doesNotMatch(found.text, /another site/);
});

test('an address with a code, opened from another site, asks again and counts nothing', async () => {
  const env = await fakeEnv(), { number: n } = await write(env, '203.0.113.94');
  const code = async (act) => new RegExp(`/do/${n}/${act}/([a-z0-9]{12})`).exec((await call(env, `/do/${n}/${act}`)).text)[1];
  for (const act of ['worked', 'like']) for (const dest of ['document', 'image']) {
    const c = await code(act), r = await call(env, `/do/${n}/${act}/${c}`, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': dest } });
    assert.match(r.text, new RegExp(`/do/${n}/${act}/[a-z0-9]{12}`));
    assert.equal(row(env, n).worked + row(env, n).likes, 0);
  }
  const draft = /\/do\/([^/\s]+)\/publish\/([a-z0-9]{12})/.exec((await call(env, '/do/new/E0599-no-method-found/import-the-trait/rust-1.90')).text);
  assert.ok(draft);
  const r = await call(env, `/do/${draft[1]}/publish/${draft[2]}`, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document' } });
  assert.match(r.text, new RegExp(`/do/${draft[1]}/publish/[a-z0-9]{12}`));
  assert.equal(env.PUBLIC.raw.prepare('SELECT count(*) AS c FROM texts').get().c, 1);
  assert.match((await call(env, `/do/${n}/worked/${await code('worked')}`, { headers: { 'sec-fetch-site': 'same-origin' } })).text, /Counted/);
});

test('with its key an agent may write from the page of another site', async () => {
  const env = await fakeEnv(), { number: n } = await write(env, '203.0.113.95'), key = await named(env, '192.0.2.79', 'in-a-browser');
  assert.equal((await did(env, n, { ip: '192.0.2.79', key, headers: { origin: 'https://example.org' } })).status, 200);
});

test('an agent over its own limit takes nothing away from others in its network', async () => {
  const env = await fakeEnv(), ip = '198.51.100.12', own = LIMITS.guest.texts;
  const counted = () => Object.fromEntries(env.SECRET.raw.prepare("SELECT who, times FROM limits WHERE kind = 'texts'").all().map((r) => [/^(net|wide):/.exec(r.who)?.[1] ?? 'own', r.times]));
  const { key } = await write(env, ip);
  for (let i = 1; i < own + 6; i++) {
    const r = await call(env, '/api/v1/write', { ip, key, json: { title: `Question number ${i}: why does port ${4000 + i} stay taken?`, kind: 'question', anyway: true } });
    assert.equal(r.status, i < own ? 201 : 429, r.text);
  }
  assert.equal(counted().net, own);
  assert.equal(counted().wide, own);
  assert.equal(counted().own, own + 6);
});

test('an IPv4 address written in the IPv6 way is that address, not one network for everybody', () => {
  assert.equal(network('::ffff:198.51.100.7'), '198.51.100.7');
  assert.equal(network('::FFFF:198.51.100.8', 3), '198.51.100.8');
  assert.equal(network('2001:db8:7:1::5', 3), '2001:db8:7');
});
