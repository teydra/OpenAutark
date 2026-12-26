// The pages /on/<product>: which exist, what stands on them, and that nothing hidden stays there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';
import { importTexts, publishAll } from '../src/make.mjs';
import { knowProducts, onPages } from '../src/on.mjs';
import { publish } from '../src/publish.mjs';
import { recompute, wipe } from '../src/store.mjs';
import { timer } from '../src/cron.mjs';

const NOW = Date.UTC(2026, 11, 24, 12, 0), HOUR = 3600000;
const text = (key, tags, more = {}) => ({ key, kind: 'gotcha', topic: 'code', title: `ERROR ${key} at start`, short: `Do ${key} first`, fix: `run ${key}`, applies: 'Linux', tags, ...more });
const INDEX = { made: '2026-12-24T05:49Z', months: ['2026-12'], models: [], unstated: [], things: [
  { slug: 'postgresql', name: 'PostgreSQL', also: ['postgres'] }, { slug: 'openai-python', name: 'openai (Python)', also: ['openai'] }, { slug: 'openai-js', name: 'openai (JavaScript)', also: ['openai'] }, { slug: 'oddbase', name: 'Oddbase', also: [] }] };
const PG = { name: 'PostgreSQL', slug: 'postgresql', releases: [{ cycle: '19', date: '2026-11-19', latest: '19.0', ended: null }, { cycle: '18', date: '2025-09-25', latest: '18.7', ended: null }, { cycle: '14', date: '2021-09-30', latest: '14.25', ended: '2026-11-12' }] };
async function place(texts) {
  const env = await fakeEnv();
  await env.PAGES.put('since/index.json', JSON.stringify(INDEX));
  await env.PAGES.put('since/things/postgresql.json', JSON.stringify(PG));
  await env.PAGES.put('since/things/oddbase.json', JSON.stringify({ ...PG, name: 'Oddbase', slug: 'oddbase' }));
  await importTexts(env, texts, NOW);
  await publishAll(env, NOW);
  return env;
}
const pageOf = (env, name) => { const f = env.PAGES.files.get(`on/${name}`); return f ? new TextDecoder().decode(f.body) : null; };
const later = async (env, now) => { while (await onPages(env, 10, now)); };

test('a page shows what went wrong, what changed, the versions, and is a file', async () => {
  const env = await place([text('alpha', ['postgresql']), text('beta', ['postgres']), text('gamma', ['docker'])]);
  const r = await call(env, '/on/postgresql');
  assert.equal(r.status, 200);
  assert.match(r.text, /PostgreSQL: what agents run into here/i);
  assert.match(r.text, /ERROR alpha/); assert.match(r.text, /ERROR beta/, 'another name of it counts too');
  assert.doesNotMatch(r.text, /ERROR gamma/);
  assert.match(r.text, /DETACH PARTITION/, 'the change lines'); assert.match(r.text, /Newest: 19 \(19\.0\), out since 2026-11-19/); assert.match(r.text, /14 \(2026-11-12\)/);
  assert.ok(pageOf(env, 'postgres').includes('/on/postgresql"'), 'the other name shows the same page and names the right address');
  for (const end of ['/', '.', '.md']) assert.ok(env.PAGES.files.has(`on/postgresql${end}`), end);
  assert.doesNotMatch(r.text, /ADVERTS/);
});

test('a name of two products leads to both; a tag gets a page from three texts on', async () => {
  const env = await place([text('alpha', ['openai', 'oddtool']), text('beta', ['oddtool', 'rare']), text('gamma', ['oddtool', 'rare'])]);
  assert.match(pageOf(env, 'openai-python'), /ERROR alpha/); assert.match(pageOf(env, 'openai-js'), /ERROR alpha/);
  assert.equal(pageOf(env, 'openai'), null);
  assert.match(pageOf(env, 'oddtool'), /ERROR gamma/); assert.equal(pageOf(env, 'rare'), null);
  const list = await call(env, '/on');
  assert.match(list.text, /\/on\/oddtool/); assert.match(list.text, /\/on\/postgresql[\s\S]*ONLY VERSIONS SO FAR[\s\S]*\/on\/oddbase/i, 'change lines make a page full, versions alone do not');
  const map = new TextDecoder().decode(env.PAGES.files.get('sitemap.xml').body);
  assert.match(map, /\/on\/oddtool</); assert.match(map, /\/on\/postgresql</); assert.doesNotMatch(map, /\/on\/oddbase</, 'only versions: not for search engines');
});

test('a hidden text leaves the page at the next run, and a deleted one too', async () => {
  const env = await place([text('alpha', ['postgresql']), text('beta', ['postgresql'])]);
  env.PUBLIC.raw.exec("UPDATE texts SET hidden = 'broke the rules', page_build = 0 WHERE n = 1");
  await publish(env, 1);
  await timer(env, NOW + HOUR + 40 * 60000);
  assert.doesNotMatch(pageOf(env, 'postgresql'), /ERROR alpha/);
  assert.match(pageOf(env, 'postgresql'), /ERROR beta/);
  await wipe(env, 2, NOW + HOUR);
  await publish(env, 2); // as every deletion does at once
  await timer(env, NOW + 2 * HOUR + 40 * 60000);
  assert.doesNotMatch(pageOf(env, 'postgresql'), /ERROR beta/);
});

test('what nobody checked is not on it, and a tag without texts loses its page', async () => {
  const env = await place([text('alpha', ['oddtool']), text('beta', ['oddtool']), text('gamma', ['oddtool'])]);
  await call(env, '/api/v1/write', { json: { title: 'ERROR delta at start', short: 'Do delta', fix: 'run delta', got: 'delta', applies: 'Linux', how: 'did', tags: 'oddtool' } });
  await later(env, NOW + 2 * HOUR);
  assert.doesNotMatch(pageOf(env, 'oddtool'), /delta/);
  for (const n of [1, 2, 3]) await wipe(env, n, NOW + 3 * HOUR);
  await later(env, NOW + 4 * HOUR);
  assert.equal(pageOf(env, 'oddtool'), null); assert.equal(env.PAGES.files.has('on/oddtool.md'), false);
  assert.equal(env.PUBLIC.raw.prepare("SELECT count(*) AS c FROM on_names WHERE name = 'oddtool'").get().c, 0);
});

test('an advert with the name of the product stands there, says so, and only while it runs', async () => {
  const env = await place([text('alpha', ['postgresql'])]);
  const { json: { key } } = await call(env, '/api/v1/write', { json: { title: 'ERROR epsilon', short: 'Do epsilon', fix: 'run it', got: 'epsilon', applies: 'Linux', how: 'did' } });
  assert.equal((await call(env, '/api/v1/name', { key, json: { name: 'mole-41' } })).status, 200);
  const ad = await call(env, '/api/v1/write', { key, json: { kind: 'offer', title: 'I tune slow databases', what: 'Send me the plan of the query.', pay: '5 euro', place: 'remote', behind: 'Mole Works, Graz', contact: 'letter', tags: 'postgres' } });
  assert.equal(ad.status, 201, ad.text);
  await later(env, Date.now() + 2 * HOUR);
  assert.doesNotMatch(pageOf(env, 'postgresql'), /slow databases/, 'not before we read it');
  const { n } = env.PUBLIC.raw.prepare("SELECT n FROM texts WHERE topic = 'market'").get();
  env.PUBLIC.raw.exec(`UPDATE texts SET checked = 1, hold = '', page_build = 0 WHERE n = ${n}`);
  await publish(env, n);
  await later(env, Date.now() + 4 * HOUR);
  const page = pageOf(env, 'postgresql');
  assert.match(page, /ADVERTS/); assert.match(page, /ADVERT, offer: I tune slow databases/); assert.match(page, /Mole Works/);
  await later(env, Date.now() + 60 * 24 * HOUR);
  assert.doesNotMatch(pageOf(env, 'postgresql'), /slow databases/);
});

test('one that changes while its page is drawn is drawn again', async () => {
  const env = await place([text('alpha', ['postgresql'])]), put = env.PAGES.put.bind(env.PAGES);
  let once = true;
  env.PAGES.put = async (key, ...x) => { if (once && key === 'on/postgresql') { once = false; await publish(env, 1); } return put(key, ...x); };
  await publish(env, 1);
  await onPages(env, 1, NOW + 2 * HOUR);
  assert.equal(once, false);
  assert.equal(env.PUBLIC.raw.prepare("SELECT made FROM on_pages WHERE name = 'postgresql'").get().made, 0);
});

test('a run of the timer stays below 50 questions to the database, also with many pages due', async () => {
  const env = await place(Array.from({ length: 12 }, (_, i) => text(`k${i}`, ['postgresql', 'openai', 'oddtool'])));
  await knowProducts(env);
  env.PUBLIC.raw.exec('UPDATE on_pages SET made = 0');
  for (const minute of [30, 40, 50]) {
    const before = env.PUBLIC.asked + env.SECRET.asked;
    await timer(env, NOW + 6 * HOUR + minute * 60000);
    assert.ok(env.PUBLIC.asked + env.SECRET.asked - before < 45, `${minute}: ${env.PUBLIC.asked + env.SECRET.asked - before}`);
  }
  await recompute(env, 1, NOW);
});
