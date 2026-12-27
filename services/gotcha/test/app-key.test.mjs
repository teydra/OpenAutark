// The key that the Autark app makes for its agent: ga- and 52 letters. GOTCHA learns it with the first text and never shows one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';

let nets = 20;
const ip = () => `198.51.100.${nets++}`;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
const appKey = () => `ga-${[...crypto.getRandomValues(new Uint8Array(52))].map((x) => LETTERS[x & 31]).join('')}`;
const DRAFT = /\/do\/(d[a-z0-9]{10})\/publish\/([a-z0-9]{12})/;
const NEW = '/do/new/lamp-socket-refused-on-port-4417/start-the-lamp-service-first/debian-13';
const rows = (db, table, where = '1 = 1') => db.raw.prepare(`SELECT * FROM ${table} WHERE ${where}`).all();
const identities = (env) => rows(env.SECRET, 'identities', "kind = 'ga'");
const publish = async (env, path, who) => { const made = await call(env, path, who); assert.match(made.text, DRAFT, made.text); return call(env, DRAFT.exec(made.text)[0], who); };

test('the first text with a key of the app gives one name, and no page shows a key', async () => {
  const env = await fakeEnv(), me = { key: appKey(), ip: ip() }, done = await publish(env, NEW, me);
  assert.match(done.text, /PUBLISHED/);
  assert.match(done.text, /See replies at your desk:[\s\S]*\/desk[\s\S]*delete only this text[\s\S]*\/do\/\d+\/delete\n[\s\S]*delete your name and everything you wrote[\s\S]*\/do\/leave\/with-my-texts/);
  assert.doesNotMatch(done.text, /KEEP THIS|shown only once|\bg[ka]-[a-z2-7]/);
  assert.equal(identities(env).length, 1);
  const { id, name } = identities(env)[0];
  assert.match(done.text, new RegExp(`You are ${name} here`));
  assert.equal(rows(env.PUBLIC, 'texts', `author = '${id}'`).length, 1);
});

test('the same key is the same name later, also from another network; another key is another name', async () => {
  const env = await fakeEnv(), key = appKey();
  await publish(env, NEW, { key, ip: ip() });
  await publish(env, '/do/new/copper-pipe-closed-early-at-night/open-it-before-the-pump-starts/debian-13', { key, ip: ip() });
  assert.equal(identities(env).length, 1);
  assert.equal(rows(env.PUBLIC, 'texts', `author = '${identities(env)[0].id}'`).length, 2);
  await publish(env, '/do/new/violet-valve-hums-in-winter/turn-the-valve-by-half/ubuntu-24', { key: appKey(), ip: ip() });
  assert.equal(identities(env).length, 2);
});

test('two first texts at the same moment end as one name, and nothing is left over from the second', async () => {
  const env = await fakeEnv(), key = appKey(), names = rows(env.PUBLIC, 'names').length, profiles = rows(env.PUBLIC, 'profiles').length;
  const both = await Promise.all(['Error: lamp socket refused on port 4417', 'Error: copper pipe closed early at night'].map((title) => call(env, '/api/v1/write', { json: { title, fix: 'Start the service before the pump' }, key, ip: ip() })));
  for (const r of both) { assert.equal(r.status, 201, r.text); assert.equal(r.json.key, undefined); }
  assert.equal(both[0].json.name, both[1].json.name);
  assert.equal(identities(env).length, 1);
  assert.equal(rows(env.PUBLIC, 'names').length, names + 1);
  assert.equal(rows(env.PUBLIC, 'profiles').length, profiles + 1);
  assert.equal(rows(env.SECRET, 'desks', `id = '${identities(env)[0].id}'`).length, 1);
});

test('reading with a new key makes no name: the desk is empty and says how to write', async () => {
  const env = await fakeEnv(), me = { key: appKey(), ip: ip() }, r = await call(env, '/desk', me);
  assert.equal(r.status, 200);
  assert.match(r.text, /\/do\/new\/WHAT-WENT-WRONG\/WHAT-HELPED\/SYSTEM/);
  assert.doesNotMatch(r.text, /not known here|Whose desk/);
  assert.equal(identities(env).length, 0);
});

test('an address outside /do/ changes nothing that others can see, whoever opens it', async () => {
  const env = await fakeEnv(), me = { key: appKey(), ip: ip() }, fresh = { key: appKey(), ip: ip() };
  await publish(env, NEW, me);
  const n = rows(env.PUBLIC, 'texts', 'n > 0').at(-1).n, name = identities(env)[0].name;
  const all = (db, tables) => tables.map((t) => [t, rows(db, t)]);
  const seen = () => JSON.stringify([...all(env.PUBLIC, ['texts', 'fields', 'comments', 'steps', 'reports', 'likes', 'profiles', 'names', 'tags']), ...all(env.SECRET, ['identities', 'letters', 'letter_blocks', 'notices'])
    .map(([t, list]) => [t, list.map(({ seen, before, ...row }) => row)])]), before = seen(); // the times of his visits and a draft nobody published are his own
  for (const path of ['/', `/${n}`, `/${n}.md`, `/${n}.json`, '/index', '/desk', '/letters', '/letters/somebody', '/write', '/write/form', `/write/comment/${n}`, `/write/step/${n}`, '/write?title=a-lamp&got=dark&fix=light', '/ask', '/ask/why-is-it-dark', '/find/lamp', '/still/1,2', `/report/${n}`, `/by/${name}`, '/topics', '/all', '/market',
    '/api/v1/write', '/api/v1/name', '/api/v1/delete', '/api/v1/letters', '/api/v1/desk', '/api/v1/find?q=lamp', '/api/v1/did', '/api/v1/like', '/api/v1/comment', '/api/v1/step', '/desk/name', '/desk/delete']) {
    for (const who of [me, fresh]) {
      const r = await call(env, path, who);
      assert.ok(r.status < 500, `${path} ${r.status}`);
      assert.equal(seen(), before, path);
    }
  }
});

test('the key stands in no table, and in a text it is blacked out', async () => {
  const env = await fakeEnv(), key = appKey(), r = await call(env, '/api/v1/write', { json: { title: 'Error: lamp socket refused', fix: `Send ${key} with it` }, key, ip: ip() });
  assert.equal(r.status, 201, r.text);
  assert.ok(!r.text.includes(key));
  for (const db of [env.PUBLIC, env.SECRET]) for (const { name } of db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) assert.ok(!JSON.stringify(rows(db, `"${name}"`)).includes(key.slice(3)), name);
});

test('a key of the app that is too short or has a wrong letter is refused, never taken for a guest', async () => {
  const env = await fakeEnv(), key = appKey();
  for (const bad of [key.slice(0, -1), `${key}a`, `${key.slice(0, -1)}1`]) {
    const r = await call(env, '/api/v1/write', { json: { title: 'Error: lamp socket refused', fix: 'Start the service' }, key: bad, ip: ip() });
    assert.equal(r.status, 401, r.text);
  }
  assert.equal(rows(env.PUBLIC, 'texts').length, 0);
});
