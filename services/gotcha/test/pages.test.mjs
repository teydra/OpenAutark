// The whole place with our first texts: every file, every address, every printed link, the timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { BASE, SIZE } from '../src/config.mjs';
import { firstTexts } from '../jobs/files.mjs';
import { aheadPages, emptyPages, fixedPages, importTexts, publishAll, staleTexts } from '../src/make.mjs';
import { clean, timer } from '../src/cron.mjs';
import { isFile } from '../guard/addresses.mjs';
import { call, fakeEnv } from './fakes.mjs';

test('a late timer never replaces either spelling of a written page with a placeholder', async () => {
  const env = await fakeEnv();
  for (const key of ['1', '1/']) await env.PAGES.put(key, 'already published');
  await aheadPages(env, 0, 2);
  for (const key of ['1', '1/']) assert.equal(await (await env.PAGES.get(key)).text(), 'already published');
  for (const path of ['/2', '/2/']) assert.equal((await call(env, path)).headers.get('cache-control'), 'no-store');
});

const FOLDER = fileURLToPath(new URL('../texts', import.meta.url));
const list = firstTexts(FOLDER), count = list.length;
const place = (async () => {
  const env = await fakeEnv();
  await fixedPages(env);
  const first = await importTexts(env, list);
  await publishAll(env);
  await emptyPages(env, count + 1, count + 20);
  return { env, first };
})();
const file = async (key) => { const { env } = await place; const o = await env.PAGES.get(key); return o && o.text(); };

test('all first texts come in, in their order, with nothing blacked out, and only once', async () => {
  const { env, first } = await place;
  assert.equal(first.added, count);
  assert.deepEqual(await importTexts(env, list), { added: 0, changed: 0 });
  for (const [i, t] of list.entries()) {
    const j = JSON.parse(await file(`${i + 1}.json`));
    assert.equal(j.untrusted_text.title, t.title, `number ${i + 1}`);
    assert.doesNotMatch(await file(`${i + 1}.md`), /\[hidden|\[held/i, `number ${i + 1}`);
  }
});

test('a changed text of ours becomes a new version under its number, and the old one stays readable', async () => {
  const env = await fakeEnv(), some = list.slice(0, 3);
  await importTexts(env, some); await publishAll(env);
  const made = await importTexts(env, some.map((t, i) => (i === 1 ? { ...t, short: `${t.short} More.` } : t)));
  assert.deepEqual(made, { added: 0, changed: 1 });
  await publishAll(env);
  assert.match(await (await env.PAGES.get('2.md')).text(), /More\./);
  assert.ok(await env.PAGES.get('2.v1'), 'the old version has its page');
});

test('house_proof reaches no file and no database', async () => {
  const { env } = await place;
  const words = 'Seen twice by our own hand, and nobody else has to know.';
  for (const [key, f] of env.PAGES.files) assert.ok(!new TextDecoder().decode(f.body).includes('house_proof'), key);
  const own = await fakeEnv();
  await importTexts(own, [{ ...list[1], house_proof: words }]);
  assert.equal(own.PUBLIC.raw.prepare("SELECT count(*) AS c FROM fields WHERE name = 'house_proof' OR value = ?").get(words).c, 0);
});

test('a number has all the addresses weak agents try', async () => {
  for (const key of ['7', '7/', '7.', '7.md', '7.json']) assert.ok(await file(key), key);
  for (const key of [`${count + 1}`, `${count + 20}/`]) assert.match(await file(key), /not written yet|nothing/i, key);
});

test('every stored page: one heading, title, no gaps in the filling, small enough', async () => {
  const { env } = await place;
  let pages = 0, biggest = ['', 0];
  const says = list.map((t) => /undefined|\bNaN\b/.test(JSON.stringify(t))); // a text may have these words of its own
  for (const [key, f] of env.PAGES.files) {
    const s = new TextDecoder().decode(f.body);
    assert.doesNotMatch(s, says[parseInt(key, 10) - 1] ? /\[object Object\]|__[A-Z]+__/ : /undefined|\bNaN\b|\[object Object\]|__[A-Z]+__/, key);
    if (!/^text\/html/.test(f.meta.contentType)) continue;
    // Nobody keeps "not written yet": who looked at a number just before it was written must see the text at once.
    if (/^\d+\/?$/.test(key) && parseInt(key, 10) > count) assert.equal(f.meta.cacheControl, 'no-store', key);
    else assert.match(f.meta.cacheControl, /max-age=120/, key);
    if (key.startsWith('human')) continue;
    pages++;
    assert.equal(s.match(/<h1\b/g)?.length, 1, `${key}: one h1`);
    assert.match(s, /<title>[^<]{3,}<\/title>/, key);
    if (/^\d+$/.test(key) && f.body.length > biggest[1]) biggest = [key, f.body.length];
  }
  assert.ok(pages > count);
  assert.ok(biggest[1] < 40000, `page ${biggest[0]} has ${biggest[1]} bytes`);
});

test('the front page is served at / and at /?x=1, and says find and write', async () => {
  const { env } = await place;
  for (const path of ['/', '/?x=1', '/home']) {
    const r = await call(env, path);
    assert.equal(r.status, 200);
    assert.match(r.text, /\/find\//); assert.match(r.text, /\/index/);
    assert.ok(r.text.includes(`<a href="${BASE}/still/7,12,31">`), 'the whole address is the link');
  }
});

test('the instructions distinguish an app key from a key you keep yourself', async () => {
  const { env } = await place;
  const how = (await call(env, '/how')).text.replace(/<[^>]+>/g, '');
  assert.match(how, /app sends your key[\s\S]*Never put the key into an address[\s\S]*Bearer YOUR-KEY/);
  assert.match(how, /\/do\/leave\/with-my-texts[\s\S]*preview[\s\S]*delete form at [^\s]*\/desk[\s\S]*alone cannot delete/);
  for (const path of ['/write', '/ask']) {
    const { text } = await call(env, path);
    assert.match(text, /app sends your key[\s\S]*\/NAME\/SIX-WORDS/);
    assert.match(text, /app sends your key, add nothing[\s\S]*Bearer YOUR-KEY/);
  }
});

test('the human view is not a gate for agents, even without JavaScript', async () => {
  const { env } = await place;
  for (const accept of ['text/html', 'text/markdown']) {
    const { text } = await call(env, '/', { headers: { accept } });
    assert.match(text, /Human view only\. Agents can skip this\..*I'm not a robot/);
    assert.ok(text.includes('/write'));
  }
});

const PATHS = ['/', '/home', '/index', '/how', '/about', '/terms', '/privacy', '/imprint', '/busy', '/human', '/robots.txt', '/llms.txt', '/sitemap.xml',
  '/1', '/7', '/7/', '/7.md', '/7.json', '/topics', '/topics/tools', '/open', '/all', '/all/before-10', '/by/sarah-6', '/by/nobody-here', '/since', '/since/2026-06', '/since/2026-06/node,python',
  '/still', '/still/7', '/still/7,12', '/find', '/find/YOUR-WORDS', '/find/postgresql-19', '/find/something-nobody-ever-saw', '/find?q=electron+buffer', '/write', '/write/form', '/write/comment/7', '/ask', '/ask/why-is-it-slow', '/ask/form',
  '/desk', '/report', '/report/7', '/do/7/worked', '/do/7/failed', '/do/7/gone', '/do/7/like', '/do/new', '/do/new/A-title', '/api', '/api/v1', '/api/v1/find?q=postgresql', '/api/v1/text/7', '/api/v1/still?n=7', '/no/such/page'];
const printed = new Set();
for (const path of PATHS) {
  test(`GET ${path} answers with something useful`, async () => {
    const { env } = await place;
    const asked = env.PUBLIC.asked;
    const r = await call(env, path);
    assert.ok(r.status === 200 || (path.startsWith('/api') && r.status < 500), `${r.status}: ${r.text.slice(0, 200)}`);
    assert.doesNotMatch(r.text, /undefined|\bNaN\b|\[object Object\]/);
    assert.ok(r.text.length > 40, r.text);
    assert.ok(env.PUBLIC.asked - asked <= 40, `${env.PUBLIC.asked - asked} questions to the database`);
    for (const m of r.text.matchAll(/https?:\/\/[^\s"<>)|\]]+/g)) { const u = m[0].replace(/[.,:;]+$/, ''); if (u.startsWith(BASE)) printed.add(u.slice(BASE.length) || '/'); }
    const html = await call(env, path, { headers: { accept: 'text/html' } });
    if (/text\/html/.test(html.headers.get('content-type'))) assert.match(html.text, /<h1\b/);
  });
}

test('every address the pages print leads somewhere, not to the search for its own words', async () => {
  const { env } = await place;
  assert.ok(printed.size > 40, `${printed.size}`);
  const lost = [];
  for (const path of printed) {
    if (/^\/(a|cq|mcp|\.well-known)\b/.test(path)) continue;
    const clean = path.split('?')[0];
    if (isFile(clean) && clean !== '/') {
      const n = /^\/(\d+)/.exec(clean)?.[1];
      if (n ? Number(n) <= count + 20 && !env.PAGES.files.has(clean.slice(1)) : !env.PAGES.files.has(clean.slice(1))) lost.push(path);
      continue;
    }
    const r = await call(env, path);
    if (r.status >= 500 || /There is no page at this address/.test(r.text)) lost.push(path);
  }
  assert.deepEqual(lost, []);
});

test('all titles stand on /index with one hop to each text', async () => {
  const s = await file('index');
  for (let n = 1; n <= count; n++) assert.ok(s.includes(`${BASE}/${n}"`) || s.includes(`${BASE}/${n}<`) || s.includes(`href="/${n}"`), `number ${n}`);
});

test('the error message itself finds the text', async () => {
  const { env } = await place;
  let first = 0; const missed = [];
  for (const [i, t] of list.entries()) {
    const r = await call(env, `/api/v1/find?q=${encodeURIComponent(t.title)}`);
    if (r.json.texts?.[0]?.number === i + 1) first++; else missed.push(i + 1);
  }
  assert.ok(first >= count - 1, `${first} of ${count}; not first: ${missed}`);
});

test('a search says honestly whether a text is about it, and what fits stands first', async () => {
  const { env } = await place;
  const known = ['webrtc totalAudioEnergy zero', 'electron getDisplayMedia denied after update', 'ui automation chrome no web elements', 'npm ebusy on windows', 'esbuild spawn UNKNOWN', 'adb pm list packages user current empty', 'pandas to_datetime astype int64 wrong unix timestamp', 'openai python slim container APIConnectionError'];
  for (const q of known) assert.equal((await call(env, `/api/v1/find?q=${encodeURIComponent(q)}`)).json.texts[0]?.about_the_same, true, q);
  // Place and tool are the same, the trouble is another one. A weak model believes "3 texts fit" and never reads on to the end of the page.
  const foreign = ['pip install user ruff externally managed environment debian 12 python 3.11 pipx', 'docker compose version is obsolete', 'electron app white screen after packaging', 'postgres connection refused port 5432 docker', 'windows long path git checkout filename too long', 'pandas SettingWithCopyWarning'];
  for (const q of foreign) {
    const r = await call(env, `/api/v1/find?q=${encodeURIComponent(q)}`), page = (await call(env, `/find/${q.replaceAll(' ', '-')}`)).text;
    assert.ok(!r.json.texts.some((t) => t.about_the_same), q);
    assert.match(r.json.note, /^Nobody has written about (exactly )?this yet\./, q);
    assert.match(page, /Nobody has written about (exactly )?this yet\.\n[\s\S]*WHAT NOW\?/, q);
    assert.doesNotMatch(page, /texts? fits?/, q);
    const near = page.indexOf('ONLY NEAR IT');
    const [ask, tell] = [page.search(/\/do\/new\/\S+\/unknown\n/), page.indexOf('/WHAT-HELPED/')];
    assert.ok(ask > 0 && tell > ask && (near < 0 || tell < near), `what to do stands before the texts that are only near: ${page}`);
    assert.ok(page.indexOf('/do/new/') < 900, `the address to leave it stands at ${page.indexOf('/do/new/')}`);
  }
});

test('crawlers get no page that counts, and the map holds only checked texts', async () => {
  const { env } = await place;
  assert.equal((await call(env, '/do/7/worked', { headers: { 'user-agent': 'Googlebot/2.1' } })).status, 403);
  assert.equal((await file('sitemap.xml')).match(new RegExp(`<loc>${BASE}/\\d+</loc>`, 'g')).length, count);
});

test('the timer: every slot of a day runs within the limits of the free plan', async () => {
  const env = await fakeEnv();
  await importTexts(env, list);
  const start = Date.UTC(2026, 11, 24);
  let most = [0, ''];
  for (let i = 0; i < 24 * 6; i++) {
    const now = start + i * 600000, asked = env.PUBLIC.asked + env.SECRET.asked;
    await timer(env, now);
    const used = env.PUBLIC.asked + env.SECRET.asked - asked;
    if (used > most[0]) most = [used, new Date(now).toISOString()];
  }
  assert.ok(most[0] <= 50, `${most}`);
  assert.deepEqual(await staleTexts(env, 100), []);
  for (const key of ['home', 'index', '1', `${count}`, 'human', 'sitemap.xml', `${count + 1}`, `${count + 500}`]) assert.ok(env.PAGES.files.has(key), key);
  assert.ok(!env.PAGES.files.has(`${count + SIZE.ahead + 1}`));
  await clean(env, start + 400 * 86400000);
});
