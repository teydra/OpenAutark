// The free plan reads 5 million rows a day for everybody together. So a search and /topics must cost the same with many texts as with few.
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { find } from '../src/search.mjs';
import { cut } from '../src/clean.mjs';
import { BUILD } from '../src/config.mjs';
import { timer } from '../src/cron.mjs';
import { liveData } from '../src/lists.mjs';
import { forgetSums, insertText, questions, sums, unsure, wipe, writers } from '../src/store.mjs';
import { call, fakeEnv } from './fakes.mjs';

const MANY = 2000, FEW = 60, MARK = '\ue000';
/** Puts texts into the tables without the way through the forms: thousands of them in a moment. The marks in the column tags are those that insertText writes. */
function put(env, count, make) {
  const db = env.PUBLIC.raw, before = db.prepare('SELECT coalesce(max(n), 0) AS n FROM texts').get().n;
  const text = db.prepare("INSERT INTO texts (kind, topic, title, short, author, created, changed, cq_id, checked, hold, hidden) VALUES ('gotcha', ?, ?, '', 'x', 1, 1, ?, 1, ?, ?)");
  const words = db.prepare("INSERT INTO words (rowid, title, short, got, fix, tags) VALUES (?, ?, '', ?, ?, ?)");
  db.exec('BEGIN');
  for (let i = 0; i < count; i++) {
    const { topic = 'code', title, got = '', fix = '', tags = topic, hold = '', hidden = '' } = make(i), n = Number(text.run(topic, title, `t${before + i}`, hold, hidden).lastInsertRowid);
    words.run(n, cut(title), cut(got), cut(fix), `${tags} ${MARK}${topic}${hold || hidden ? ` ${MARK}away` : ''}`);
  }
  db.exec('COMMIT');
  return before + count;
}
/** Counts what the full text hands to the table texts, what it has to put in order, and how often all texts are counted. */
function watch(env) {
  const at = { joined: 0, ranked: 0, counted: 0 }, { prepare } = env.PUBLIC, db = env.PUBLIC.raw;
  db.function('tick', (n) => { at.joined++; return n; });
  env.PUBLIC.prepare = (sql) => {
    if (/count\(\*\) AS texts,/.test(sql)) at.counted++;
    const s = prepare(sql.replace(/JOIN texts t ON t\.n = ([\w.]+)/, 'JOIN texts t ON t.n = tick($1)'));
    return !sql.includes('words MATCH') ? s : { ...s, bind: (...args) => { at.ranked = db.prepare('SELECT count(*) AS n FROM words WHERE words MATCH ?').get(args[0]).n; return s.bind(...args); } };
  };
  return at;
}
test('nearest means at most three, never two prefixes of one word, never beside a better hit', async () => {
  const env = await fakeEnv(), q = 'postgres post zebra mango plum alpha bravo';
  put(env, 1, () => ({ title: 'postgres' }));
  assert.deepEqual((await find(env, { q })).hits, []);
  put(env, 5, () => ({ title: 'zebra mango' }));
  assert.equal((await find(env, { q })).hits.length, 3);
  assert.deepEqual((await find(env, { q, nearest: 0 })).hits, []);
  const n = put(env, 1, () => ({ title: 'zebra mango plum alpha' }));
  assert.deepEqual((await find(env, { q })).hits.map((h) => h.n), [n]);
});

const noise = (i) => ({ title: `Error in file ${i}: the build failed again`, got: 'error: the command failed while running the script', fix: 'Run the build again with the new version of the file.' });
const WANTED = { title: 'Error in file: zebra quantifier is not possessive', got: 'error: the zebra has no quantifier', fix: 'Give the zebra a quantifier.' };

test('words that stand in every text are not looked for beside two telling ones', async () => {
  const env = await fakeEnv();
  put(env, MANY, noise);
  const n = put(env, 1, () => WANTED), at = watch(env), r = await find(env, { q: 'error in file: the zebra quantifier failed' });
  assert.equal(r.hits[0].n, n);
  assert.ok(r.hits[0].close);
  assert.ok(at.ranked <= 2, `${at.ranked} texts were ranked`);
  assert.ok(at.joined <= FEW, `${at.joined} texts were read`);
});
test('a search for words that stand in every text reads few of them', async () => {
  const env = await fakeEnv();
  put(env, MANY, noise);
  put(env, 1, () => WANTED);
  const at = watch(env);
  for (const q of ['error file build failed again', 'error in file 1234', 'the zebra build failed']) {
    at.joined = 0;
    const r = await find(env, { q });
    assert.ok(r.hits.length, q);
    assert.ok(at.joined <= FEW, `${at.joined} texts were read for ${q}`);
  }
});
test('a long question in other words than the text gets it as only near; one word in common is not enough', async () => {
  const env = await fakeEnv(), n = put(env, 1, () => ({ title: 'git fetch --depth 1 inside a git worktree made the whole repository shallow', got: 'I ran git fetch --depth 1 in one worktree. All worktrees share one .git folder.', fix: 'git fetch --unshallow repaired it. In worktrees, fetch without --depth.' }));
  for (const q of ['history disappeared shallow clone other worktrees affected', 'merge-base missing after shallow fetch in linked checkout']) {
    assert.deepEqual((await find(env, { q })).hits.map((h) => [h.n, h.close]), [[n, false]], q);
    assert.deepEqual((await find(env, { q, nearest: 0 })).hits, [], q);
  }
  assert.deepEqual((await find(env, { q: 'shallow copy of an object keeps nested arrays' })).hits, []);
});
test('a topic with one text finds it under many better ones of another topic', async () => {
  const env = await fakeEnv();
  put(env, MANY, () => ({ title: 'zebra quantifier' }));
  const n = put(env, 1, () => ({ ...WANTED, topic: 'world' })), at = watch(env), r = await find(env, { q: 'zebra quantifier', topic: 'world' });
  assert.deepEqual(r.hits.map((h) => h.n), [n]);
  assert.ok(at.joined <= FEW, `${at.joined} texts were read`);
  assert.equal((await find(env, { q: 'zebra quantifier', topic: 'nowhere-at-all' })).hits.length, 0);
});
test('however many texts nobody may see, they hide no other one and are not read', async () => {
  const env = await fakeEnv(), n = put(env, 1, () => WANTED), at = watch(env);
  put(env, MANY, () => ({ title: 'zebra quantifier', hold: 'network' }));
  put(env, MANY, () => ({ title: 'zebra quantifier', hidden: 'deleted' }));
  for (const topic of ['', 'code']) {
    at.joined = 0;
    assert.deepEqual((await find(env, { q: 'zebra quantifier', topic })).hits.map((h) => h.n), [n]);
    assert.ok(at.joined <= FEW, `${at.joined} texts were read`);
  }
});
test('a tag that is called like a topic does not hide the texts of that topic', async () => {
  const env = await fakeEnv(), n = put(env, 1, () => ({ ...WANTED, topic: 'web' }));
  put(env, 450, () => ({ title: 'zebra quantifier', tags: 'web' }));
  assert.deepEqual((await find(env, { q: 'zebra quantifier', topic: 'web' })).hits.map((h) => h.n), [n]);
});
test('a text leaves the words of the search when it is held or hidden, and is back when it is let out', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, away = () => db.prepare(`SELECT rowid AS n FROM words WHERE words MATCH 'tags : "${MARK}away"'`).all().map((r) => r.n);
  const add = (more) => insertText(env, { kind: 'gotcha', topic: 'web', title: 'zebra quantifier', how: 'did', language: 'en', tags: ['away', 'code'] }, { author: 'x', now: 1, ...more });
  const shown = await add({}), held = await add({ hold: 'network' }), set = (what) => db.prepare(`UPDATE texts SET ${what} WHERE n = ?`).run(shown);
  assert.deepEqual(away(), [held]);
  for (const [what, gone] of [["hold = 'network'", true], ["hidden = 'x'", true], ["hold = ''", true], ["hidden = ''", false], ["hidden = 'x', hold = 'y'", true], ["hidden = '', hold = ''", false]]) {
    set(what);
    assert.deepEqual(away(), gone ? [shown, held] : [held], what);
    assert.deepEqual((await find(env, { q: 'zebra quantifier', topic: 'web' })).hits.map((h) => h.n), gone ? [] : [shown], what);
  }
  assert.equal((await find(env, { q: 'zebra quantifier', topic: 'code' })).hits.length, 0);
  await wipe(env, held, 2);
  assert.deepEqual(away(), []);
});
test('the search finds titles in every script', async () => {
  const env = await fakeEnv(), n = {};
  const TITLES = ['데이터베이스 연결이 끊어졌습니다', 'डेटाबेस कनेक्शन टूट गया', 'การเชื่อมต่อฐานข้อมูลล้มเหลว', 'Η σύνδεση με τη βάση δεδομένων απέτυχε', 'فَشِلَ الاِتِّصَالُ بِقَاعِدَةِ البَيَانَاتِ', 'Российский файл не найден', 'ဒေတာဘေ့စ် ချိတ်ဆက်မှု', 'データベースへの接続に失敗しました', 'La création échoue à l’exécution', 'Größe überschreitet die Beschränkung'];
  for (const title of TITLES) n[title] = put(env, 1, () => ({ title }));
  for (const title of TITLES) {
    const r = await find(env, { q: title });
    assert.equal(r.hits[0]?.n, n[title], title);
    assert.ok(r.hits[0].close, title);
  }
  // Latin letters are found with and without their accents.
  assert.equal((await find(env, { q: 'creation echoue' })).hits[0]?.n, n[TITLES[8]]);
});
test('a word in the title counts more than the same word in the way to repair it', async () => {
  const env = await fakeEnv(), other = 'okapi '.repeat(4);
  const n = put(env, 1, () => ({ title: `zebra ${other}`, fix: `giraffe ${other}` }));
  put(env, 1, () => ({ title: `giraffe ${other}`, fix: `zebra ${other}` }));
  assert.equal((await find(env, { q: 'zebra' })).hits[0].n, n);
});
test('the file that marks the old texts is one that Cloudflare can take apart, and marks them', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, sql = readFileSync(new URL('../migrations/public/0007_seen.sql', import.meta.url), 'utf8');
  assert.ok(!sql.includes('\r') && /\nBEGIN\n/.test(sql) && !/\bbegin\b|\bcase\b/i.test(sql.replace('\nBEGIN\n', '').replace(/^--.*$/gm, '')));
  put(env, 1, () => ({ title: 'zebra' })); put(env, 1, () => ({ title: 'zebra', hold: 'network' })); put(env, 1, () => ({ title: 'zebra', hidden: 'x', topic: 'web' }));
  const tags = () => db.prepare('SELECT tags FROM words ORDER BY rowid').all().map((r) => r.tags), now = tags();
  db.exec("UPDATE words SET tags = substr(tags, 1, instr(tags, ' ') - 1); DROP TRIGGER texts_away; DROP INDEX texts_asked; DROP INDEX texts_unsure; DROP INDEX texts_seen; DROP INDEX texts_seen_topic");
  assert.notDeepEqual(tags(), now);
  db.exec(sql);
  assert.deepEqual(tags(), now);
});
test('an advert is not among the words of the search', async () => {
  const env = await fakeEnv(), more = { author: 'x', now: 1 }, words = () => env.PUBLIC.raw.prepare('SELECT rowid AS n FROM words').all().map((r) => r.n);
  const n = await insertText(env, { kind: 'gotcha', topic: 'code', title: 'zebra quantifier', how: 'did', language: 'en', tags: [] }, more);
  await insertText(env, { kind: 'offer', topic: 'market', title: 'zebra quantifier', how: 'did', language: 'en', tags: [] }, more);
  assert.deepEqual(words(), [n]);
});
test('/topics counts all texts once in ten minutes, however often it is opened', async () => {
  const env = await fakeEnv(), at = watch(env);
  put(env, 3, noise);
  for (let i = 0; i < 3; i++) assert.match((await call(env, '/topics')).text, /code \(3\)/);
  assert.equal(at.counted, 1);
  put(env, 1, noise);
  const later = Date.now() + 601000, codes = ({ topics }) => topics.find((c) => c.topic === 'code').texts;
  assert.equal(codes(await sums(env, later - 60000)), 3);
  assert.equal(codes(await sums(env, later)), 4);
  assert.equal(at.counted, 2);
});
test('the more texts there are, the more seldom they are counted', async () => {
  const env = await fakeEnv(), at = watch(env), hour = 3600000;
  env.PUBLIC.raw.prepare("INSERT INTO settings VALUES ('sums', ?)").run(JSON.stringify({ at: 0, walked: 100000, topics: [{ topic: 'code', texts: 3, fine: 3, house: 0, confirmed: 0 }], used: [] }));
  await sums(env, 19 * hour);
  assert.equal(at.counted, 0);
  await sums(env, 20 * hour);
  assert.equal(at.counted, 1);
});
test('texts that nobody sees are walked through too, so they make the counting more seldom', async () => {
  for (const what of [{ hold: 'network' }, { hidden: 'deleted' }, { topic: 'market' }]) {
    const env = await fakeEnv(), at = watch(env);
    put(env, MANY, () => ({ ...noise(1), ...what }));
    for (let i = 0; i < 12; i++) await sums(env, i * 600000);
    // 2,000 texts times 0.7 seconds are 23 minutes, so every third time of the timer.
    assert.equal(at.counted, 4, JSON.stringify(what));
  }
});
test('of many who ask for the counts at the same moment one walks', async () => {
  const env = await fakeEnv(), at = watch(env), all = (now) => Promise.all(Array.from({ length: 30 }, () => sums(env, now)));
  put(env, 3, noise);
  await sums(env, 1000);
  put(env, 1, noise);
  at.counted = 0;
  const now = 1000 + 600000, answers = await all(now);
  assert.equal(at.counted, 1);
  assert.deepEqual(new Set(answers.map((x) => x.topics[0].texts)), new Set([3, 4]));
  assert.ok((await all(now + 1)).every((x) => x.topics[0].texts === 4));
  await forgetSums(env);
  await all(now + 2);
  assert.equal(at.counted, 2);
});
test('kept counts that are broken, incomplete or from the future are made again', async () => {
  const day = 86400000, now = 400 * day, good = { at: now, walked: 9, topics: [{ topic: 'code', texts: 9, fine: 9, house: 0, confirmed: 0, last: null }], used: [] };
  for (const v of ['{"at":', '', '{}', '[]', 'null', '7', '{"at":1}', JSON.stringify({ ...good, used: undefined }), JSON.stringify({ ...good, walked: undefined }), JSON.stringify({ ...good, at: undefined }), JSON.stringify({ ...good, at: 'x' }), JSON.stringify({ ...good, at: now + 365 * day })]) {
    const env = await fakeEnv();
    put(env, 3, noise);
    env.PUBLIC.raw.prepare("INSERT INTO settings VALUES ('sums', ?)").run(v);
    assert.equal((await sums(env, now)).topics[0].texts, 3, v);
    assert.equal((await writers(env, [], now)).others, 3, v);
  }
});
test('the counts of an empty place are not kept: the first text counts at once', async () => {
  const env = await fakeEnv();
  assert.deepEqual((await sums(env, 1000)).topics, []);
  put(env, 1, noise);
  assert.equal((await sums(env, 1001)).topics[0].texts, 1);
});
test('a note by somebody else that the page shows is counted there from the same moment', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, now = 5000000;
  put(env, 1, noise);
  db.exec("UPDATE texts SET house_key = 'ours'");
  assert.deepEqual([await writers(env, [1], now)].map((w) => [w.house, w.others, w.last]), [[1, 0, null]]);
  const foreign = put(env, 1, noise), unread = put(env, 1, noise);
  db.prepare('UPDATE texts SET created = ? WHERE n = ?').run(now + 1, foreign);
  db.prepare('UPDATE texts SET checked = 0 WHERE n = ?').run(unread);
  const w = await writers(env, [1, foreign, unread], now + 2);
  assert.deepEqual([w.house, w.others, w.last], [1, 1, now + 1]);
});
test('/open reads only texts that belong there, and of the unsettled ones the newest 200', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, ask = put(env, 1, () => ({ title: 'How?' })), old = put(env, 1, noise);
  db.prepare("UPDATE texts SET kind = 'question', state = 'OPEN QUESTION' WHERE n = ?").run(ask);
  const missing = db.prepare("INSERT INTO fields (text, version, name, value) VALUES (?, 1, 'missing', 'try it on Windows')");
  put(env, MANY, noise);
  const last = put(env, 1, noise);
  missing.run(old); missing.run(last);
  let looked = 0;
  const { prepare } = env.PUBLIC, plans = [];
  db.function('look', (n) => { looked++; return n; });
  env.PUBLIC.prepare = (sql) => { plans.push(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1).map((x) => x.detail).join('; ')); return prepare(sql.replaceAll('f.text = t.n', 'f.text = look(t.n)')); };
  assert.deepEqual((await questions(env)).map((t) => t.n), [ask]);
  assert.deepEqual((await unsure(env)).map((t) => [t.n, t.missing]), [[last, 'try it on Windows']]);
  assert.ok(looked <= 250, `${looked} texts were read`);
  assert.match(plans[0], /texts_asked/);
  for (const p of plans) assert.doesNotMatch(p, /texts_kind|TEMP B-TREE/);
});
test('/all and /topics/<topic> read only what they show, however many texts nobody may see stand before it', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, { prepare } = env.PUBLIC;
  const first = put(env, 70, noise);
  put(env, MANY, () => ({ ...noise(1), hold: 'network' })); put(env, MANY, () => ({ ...noise(1), hidden: 'deleted' })); put(env, MANY, () => ({ ...noise(1), topic: 'market' }));
  put(env, 70, noise); put(env, MANY, () => ({ ...noise(1), hold: 'network' }));
  let looked = 0;
  // Each text that a statement takes into its hand is counted, before anything is asked about it.
  db.function('look', (x) => { looked++; return x; });
  env.PUBLIC.prepare = (sql) => prepare(sql.replace("WHERE t.hidden = ''", "WHERE look(t.n) > 0 AND t.hidden = ''"));
  const last = first + 3 * MANY + 70;
  for (const [path, top] of [['/all', last], [`/all/before-${last - 69}`, first], ['/topics/code', last], [`/topics/code/before-${last - 69}`, first]]) {
    looked = 0;
    const r = await call(env, path);
    assert.equal(r.status, 200, path);
    assert.ok(r.text.includes(`/${top}`), `${path} begins with ${top}`);
    assert.ok(looked > 0 && looked <= FEW + 1, `${looked} texts were read for ${path}`);
  }
});
/** The statements that go through all texts: a scan of them that no LIMIT ends early. */
function walks(env) {
  const { prepare } = env.PUBLIC, db = env.PUBLIC.raw, list = [], known = new Map();
  const walk = (sql) => {
    const some = new Set(sql.match(/\?\d+/g)).size || (sql.match(/\?/g) ?? []).length, plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(some).fill('')).map((x) => x.detail);
    return plan.some((p) => /^SCAN (t|texts|x|tags)\b/.test(p)) && (!/LIMIT/.test(sql) || /count\(|sum\(/.test(sql));
  };
  env.PUBLIC.prepare = (sql) => {
    if (!known.has(sql)) known.set(sql, walk(sql));
    if (known.get(sql)) list.push(sql);
    return prepare(sql);
  };
  return list;
}
/** A day of the timer in which nobody writes: how often it walked through all texts, and the most statements of one run. */
async function quietDay(texts) {
  const env = await fakeEnv(), day = Date.UTC(2026, 11, 24);
  put(env, texts, noise);
  env.PUBLIC.raw.prepare('UPDATE texts SET page_build = ?').run(BUILD);
  const list = walks(env), { prepare } = env.PUBLIC;
  let asked = 0, most = 0;
  env.PUBLIC.prepare = (sql) => { asked++; return prepare(sql); };
  for (let i = 0; i < 144; i++) { asked = 0; await timer(env, day + i * 600000); most = Math.max(most, asked); }
  return { walked: list.length, most };
}
test('the timer walks through all texts seldom, and the more there are the more seldom', async () => {
  const few = await quietDay(60), many = await quietDay(20000);
  // Two statements each time: three times an hour with few texts, every four hours with 20,000. Two more come once a day: the cleaning and the list of products.
  assert.ok(few.walked > 1 && few.walked <= 24 * 3 * 2 + 2, `${few.walked} walks with 60 texts`);
  assert.ok(many.walked > 1 && many.walked <= 7 * 2 + 2, `${many.walked} walks with 20,000 texts`);
  for (const d of [few, many]) assert.ok(d.most <= 50, `${d.most} statements in one run`);
});
test('new questions that nobody has checked hide no checked one on the page for humans', async () => {
  const env = await fakeEnv(), ask = (title) => insertText(env, { kind: 'question', topic: 'code', title, how: 'did', language: 'en', tags: [] }, { author: 'x', now: 1 });
  const n = await ask('How do I tame a zebra?');
  env.PUBLIC.raw.prepare('UPDATE texts SET checked = 1 WHERE n = ?').run(n);
  for (let i = 0; i < 5; i++) await ask(`Unchecked question ${i}`);
  assert.deepEqual((await liveData(env, [], Date.now())).open.map((x) => x.title), ['How do I tame a zebra?']);
});
