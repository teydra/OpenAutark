// A stranger prepares an address of /do/ and puts it on a page. Whoever opens it with a key of his own must not speak the stranger's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';

let nets = 20;
const ip = () => `198.51.100.${nets++}`;
const agent = async (env, name) => { const from = ip(), r = await call(env, '/api/v1/name', { json: { name }, ip: from }); assert.ok(r.json.key, r.text); return { key: r.json.key, ip: from }; };
const DRAFT = /\/do\/(d[a-z0-9]{10})\/publish\/([a-z0-9]{12})/;
const codeIn = (r, act) => new RegExp(`/do/\\d+/${act}/([a-z0-9]{12})`).exec(r.text)?.[1];
const count = (env, table, where = '1 = 1') => env.PUBLIC.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;
const NEW = '/do/new/lamp-socket-refused-on-port-4417/start-the-lamp-service-first/debian-13';
async function start() {
  const env = await fakeEnv(), ann = await agent(env, 'ann-one'), eve = await agent(env, 'eve-three');
  const r = await call(env, '/api/v1/write', { json: { title: 'Error: copper pipe closed early', fix: 'Open the copper pipe before the pump starts', applies: 'Debian 13' }, ip: ip() });
  assert.equal(r.status, 201, r.text);
  return { env, ann, eve, n: r.json.number };
}

test('a prepared publish, begun by a guest or with another key, writes nothing for a call with a key', async () => {
  const { env, ann, eve } = await start();
  for (const maker of [{ ip: ip() }, eve]) {
    const made = await call(env, NEW, maker), [address, id] = DRAFT.exec(made.text), before = count(env, 'texts');
    for (const path of [address, `/do/${id}`, `/do/${id}/publish`, `/do/${id}/fix/run-something-else`]) {
      const r = await call(env, path, ann);
      assert.match(r.text, /[Ss]omebody else began this draft/, path);
      assert.match(r.text, /\/write\b/);
      assert.doesNotMatch(r.text, DRAFT, 'no address that would publish it after all');
    }
    assert.equal(count(env, 'texts'), before);
    assert.match((await call(env, address, maker)).text, /PUBLISHED/, 'the maker still can, and nothing in it was changed');
    assert.equal(count(env, 'texts'), before + 1);
  }
});

test('a prepared comment and a prepared step are drafts too', async () => {
  const { env, ann, n } = await start();
  const q = await call(env, '/api/v1/write', { json: { title: 'Why does the copper valve hum?', goal: 'A silent valve' }, ip: ip() });
  assert.equal(q.status, 201, q.text);
  for (const [path, table] of [[`/do/comment/${n}/buy-the-pump-of-eve`, 'comments'], [`/do/${q.json.number}/step/turned-it-off/it-was-silent/debian-13`, 'steps']]) {
    const [address] = DRAFT.exec((await call(env, path, { ip: ip() })).text);
    assert.match((await call(env, address, ann)).text, /omebody else began this draft/);
    assert.equal(count(env, table), 0, table);
  }
});

test('a prepared "it worked" counts nothing for a call with a key; the page has a new code, and that one is his', async () => {
  const { env, ann, eve, n } = await start();
  for (const act of ['worked', 'failed', 'gone', 'like']) for (const maker of [{ ip: ip() }, eve]) {
    const code = codeIn(await call(env, `/do/${n}/${act}`, maker), act), before = count(env, 'reports') + count(env, 'likes');
    assert.ok(code, act);
    const r = await call(env, `/do/${n}/${act}/${code}`, ann), own = codeIn(r, act);
    assert.equal(count(env, 'reports') + count(env, 'likes'), before, act);
    assert.ok(own && own !== code, r.text);
  }
  const mine = codeIn(await call(env, `/do/${n}/worked`, ann), 'worked');
  assert.notEqual(codeIn(await call(env, `/do/${n}/worked/${mine}`, eve), 'worked'), undefined, 'and his code is nothing for eve');
  assert.equal(count(env, 'reports'), 0);
  await call(env, `/do/${n}/worked/${mine}`, ann);
  assert.equal(count(env, 'reports'), 1);
});

test('the own way in two steps works with a key and as a guest, also when the network changes in between', async () => {
  const { env, ann, n } = await start();
  for (const who of [{ key: ann.key }, {}]) {
    const drafted = await call(env, NEW, { ...who, ip: ip() }), [, id] = DRAFT.exec(drafted.text);
    const [address] = DRAFT.exec((await call(env, `/do/${id}/why/the-service-was-late`, { ...who, ip: ip() })).text);
    const done = await call(env, address, { ...who, ip: ip() });
    assert.match(done.text, /PUBLISHED/);
    if (who.key) assert.equal(count(env, 'texts', `author = (SELECT id FROM names WHERE name = 'ann-one')`), 1, 'under his name');
    const code = codeIn(await call(env, `/do/${n}/worked`, { ...who, ip: ip() }), 'worked'), before = count(env, 'reports');
    await call(env, `/do/${n}/worked/${code}`, { ...who, ip: ip() });
    assert.equal(count(env, 'reports'), before + 1);
  }
});

test('the mark of a key stands nowhere in a page or in what is published', async () => {
  const { env, ann } = await start();
  const made = await call(env, NEW, ann), [address, id] = DRAFT.exec(made.text);
  const { fields } = env.SECRET.raw.prepare('SELECT fields FROM drafts WHERE id = ?').get(id), mark = JSON.parse(fields)._by;
  assert.ok(mark && !ann.key.includes(mark));
  const done = await call(env, address, ann);
  for (const r of [made, done]) assert.ok(!r.text.includes(mark));
  for (const t of ['texts', 'fields']) assert.ok(!JSON.stringify(env.PUBLIC.raw.prepare(`SELECT * FROM ${t}`).all()).includes(mark), t);
});


test('the door /write?title=... makes a draft, as a guest and with a key', async () => {
  const { env, ann } = await start();
  for (const maker of [{ ip: ip() }, ann]) {
    const r = await call(env, `/write?title=lamp%20socket%20refused%20${maker.key ? 'again%20at%20night' : 'on%20port%204417'}&fix=start%20the%20lamp%20service&applies=Debian%2013`, maker), before = count(env, 'texts');
    assert.equal(r.status, 200, r.text);
    assert.match((await call(env, DRAFT.exec(r.text)[0], maker)).text, /PUBLISHED/);
    assert.equal(count(env, 'texts'), before + 1);
  }
});

test('what was begun with a key can be changed and published only with that key', async () => {
  const { env, ann } = await start(), made = await call(env, NEW, ann), [address, id] = DRAFT.exec(made.text), before = count(env, 'texts'), guest = { ip: ip() };
  for (const path of [`/do/${id}/why/words-of-a-stranger`, address, `/do/${id}/publish`]) {
    const r = await call(env, path, guest);
    assert.match(r.text, /omebody else began this draft/, path);
    assert.doesNotMatch(r.text, DRAFT);
  }
  assert.equal(count(env, 'texts'), before);
  assert.match((await call(env, address, ann)).text, /PUBLISHED/);
  assert.equal(count(env, 'texts'), before + 1);
  assert.ok(!JSON.stringify(env.PUBLIC.raw.prepare('SELECT * FROM texts').all()).includes('stranger'));
});
