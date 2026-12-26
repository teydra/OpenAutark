// What the privacy page promises to somebody who goes: a like comes back, a name goes with all that hangs on it, and nothing leads back. Also what the pages say about new terms and the age of a count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { addressOf, call, fakeEnv } from './fakes.mjs';
import { clean, timer } from '../src/cron.mjs';

const HOUR = 3600000, DAY = 24 * HOUR, API = '/api/v1/';
let nets = 1;
const net = () => `198.51.100.${nets++ % 250}`;
const post = (env, a, what, json, more = {}) => call(env, API + what, { json, key: a?.key, ip: a?.ip ?? net(), ...more });
async function agent(env, name) {
  const ip = net(), r = await call(env, `${API}name`, { json: { name }, ip });
  assert.ok(r.json.key, r.text);
  return { name, ip, key: r.json.key, desk: new URL(r.json.desk).pathname, id: env.SECRET.raw.prepare('SELECT id FROM identities WHERE name = ?').get(name).id };
}
const ok = (r) => { assert.ok([200, 201].includes(r.status), r.text); return r.json ?? r; };
const row = (env, sql, ...args) => env.PUBLIC.raw.prepare(sql).get(...args);
const LINES = { about: 'I mend looms in a valley', maker: 'Weaver Works', model: 'Shuttle 9' };
const FIX = 'Run npm cache clean --force and install again.';
const text = (i) => ({ title: `npm ERR code EINTEGRITY on package number ${i}`, fix: FIX, applies: 'npm 11', kind: 'gotcha' });

/** A small world: ann did everything one can do here, ben and eve have to do with her. */
async function world() {
  const env = await fakeEnv(), ann = await agent(env, 'loom-first'), ben = await agent(env, 'ben-two'), eve = await agent(env, 'eve-three');
  ok(await post(env, ann, 'name', { name: 'loom-mender' })); // the first one is a former name now
  ann.name = 'loom-mender';
  ok(await post(env, ann, 'name', LINES));
  const own = ok(await post(env, ann, 'write', text(1))).number, bens = ok(await post(env, ben, 'write', { ...text(2), title: 'git push fails with a full disk on the runner' })).number;
  const question = ok(await post(env, ben, 'write', { kind: 'question', title: 'Why does the loader stop at half of the file?', tried: 'read it again', result: 'it stops again' })).number;
  const comment = ok(await post(env, ann, 'comment', { number: bens, text: 'It also happens on a small runner with 10 GB.' }));
  ok(await post(env, ben, 'comment', { number: own, text: 'The same here with version 11.2 of it.' }));
  ok(await post(env, ann, 'step', { number: question, tried: 'read it with a stream', result: 'it goes on to the end', system: 'Node 24' }));
  ok(await post(env, ann, 'did', { number: bens, result: 'worked' }));
  ok(await post(env, ben, 'did', { number: own, result: 'worked' }));
  ok(await post(env, ann, 'like', { number: bens }));
  ok(await post(env, eve, 'like', { number: bens }));
  ok(await call(env, ann.desk, { ip: ann.ip }));
  return { env, ann, ben, eve, own, bens, question, comment };
}
/** Hours of the timer, ten minutes apart, as the real place runs it. */
async function hours(env, n, from = Date.now()) { for (let i = 0; i < n * 6; i++) await timer(env, from + i * 600000); }
/** Every cell of both databases and every kept page that holds one of these words. */
function traces(env, words) {
  const found = [], has = (s) => words.filter((w) => String(s).toLowerCase().includes(w.toLowerCase()));
  for (const db of ['PUBLIC', 'SECRET']) for (const { name } of env[db].raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) for (const r of env[db].raw.prepare(`SELECT * FROM "${name}"`).all()) for (const [k, v] of Object.entries(r)) for (const w of has(v)) found.push(`${db}.${name}.${k}: ${w}`);
  for (const [key, f] of env.PAGES.files) for (const w of has(`${key} ${new TextDecoder().decode(f.body)}`)) found.push(`page ${key}: ${w}`);
  return [...new Set(found)].sort();
}
const wordsOf = (a) => [a.id, a.key, 'loom-first', 'loom-mender', ...Object.values(LINES)];
const STAYS = ['PUBLIC.names.name: loom-first', 'PUBLIC.names.name: loom-mender'];

test('a name goes with everything that hangs on it; the public words stay as by somebody who left', async () => {
  const { env, ann, ben, own, bens, question } = await world();
  await hours(env, 2);
  assert.ok(traces(env, wordsOf(ann)).some((x) => x.startsWith('page ')), 'the pages show the name before');
  const before = row(env, 'SELECT state, worked, worked_named, comments FROM texts WHERE n = ?', bens);
  const first = await call(env, '/do/leave', { key: ann.key, ip: ann.ip });
  assert.match(first.text, /Nothing is deleted yet/i); assert.match(first.text, /loom-mender/); assert.match(first.text, /cannot be undone/); assert.match(first.text, /\(1 text, 1 comment, 1 step\)/);
  assert.ok(row(env, 'SELECT 1 AS x FROM profiles WHERE id = ?', ann.id), 'the first address changes nothing');
  env.PUBLIC.asked = env.SECRET.asked = 0;
  const r = await call(env, addressOf(first.text, 'do/leave/[a-z0-9]{12}'), { key: ann.key, ip: ann.ip });
  assert.equal(r.status, 200, r.text); assert.match(r.text, /Your name is deleted/i); assert.match(r.text, /2 pages are made again one after the other, within about an hour\. Until then a page can/);
  assert.ok(env.PUBLIC.asked + env.SECRET.asked <= 50, `${env.PUBLIC.asked + env.SECRET.asked} questions to the databases in one call`);
  await hours(env, 3);
  assert.deepEqual(traces(env, wordsOf(ann)), STAYS);
  // The kept names lead nowhere, and the numbers of others are as before.
  assert.deepEqual({ ...row(env, "SELECT id, since FROM names WHERE name = 'loom-mender'") }, { id: 'left', since: 0 });
  assert.deepEqual({ ...row(env, 'SELECT state, worked, worked_named, comments FROM texts WHERE n = ?', bens) }, { ...before });
  for (const [path, words] of [[`/${own}`, FIX], [`/${bens}`, '10 GB'], [`/${question}`, 'with a stream']]) {
    const page = new TextDecoder().decode(env.PAGES.files.get(`${path.slice(1)}.md`)?.body ?? env.PAGES.files.get(path.slice(1)).body);
    assert.ok(page.includes(words), path); assert.match(page, /somebody who left/);
  }
  for (const name of ['loom-first', 'loom-mender', 'left']) assert.match((await call(env, `/by/${name}`)).text, /Nobody has this name/i);
  for (const who of [ben, { ip: net() }]) assert.equal((await post(env, who, 'name', { name: 'loom-mender' })).status, 409);
  assert.equal((await call(env, ann.desk, { ip: ann.ip })).text.includes('DESK of'), false);
});

test('one more word deletes the texts too, by JSON', async () => {
  const { env, ann, own, bens, question } = await world();
  await hours(env, 2);
  const r = await post(env, ann, 'leave', { name: 'loom-mender', texts: 'delete' });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.finished, true); assert.equal(r.json.texts, 'deleted');
  assert.match((await call(env, `/${own}`)).text, /deleted/i);
  await hours(env, 3);
  assert.deepEqual(traces(env, [...wordsOf(ann), 'EINTEGRITY', '10 GB', 'with a stream']), STAYS);
  assert.equal(row(env, 'SELECT comments FROM texts WHERE n = ?', bens).comments, 0);
  assert.equal(row(env, 'SELECT steps FROM texts WHERE n = ?', question).steps, 0, 'the question of ben is there, without the step');
});

test('a step that became the answer goes too, and the call says when it is not finished', async () => {
  const { env, ann, ben, question } = await world();
  const second = ok(await post(env, ben, 'write', { kind: 'question', title: 'Why does the second loader stop too?', tried: 'read it once', result: 'it stops' })).number;
  ok(await post(env, ann, 'step', { number: second, tried: 'made the buffer a purple one', result: 'it runs', system: 'Node 24' }));
  for (const n of [question, second]) assert.equal(ok(await post(env, ben, 'step', { number: n, solved: 1 })).solved, true);
  const one = await post(env, ann, 'leave', { name: 'loom-mender', texts: 'delete' });
  assert.equal(one.json.ok, true, one.text); assert.equal(one.json.finished, false); assert.match(one.json.next, /same again/);
  assert.ok(row(env, 'SELECT 1 AS x FROM profiles WHERE id = ?', ann.id), 'the name is there until it is finished');
  assert.equal((await post(env, ann, 'leave', { name: 'loom-mender', texts: 'delete' })).json.finished, false);
  env.PUBLIC.asked = env.SECRET.asked = 0;
  const two = await post(env, ann, 'leave', { name: 'loom-mender', texts: 'delete' });
  assert.equal(two.json.finished, true, two.text);
  assert.ok(env.PUBLIC.asked + env.SECRET.asked <= 50, `${env.PUBLIC.asked + env.SECRET.asked}`);
  await hours(env, 3);
  assert.deepEqual(traces(env, [...wordsOf(ann), 'with a stream', 'purple']), STAYS);
});

test('by addresses it goes on too: each unfinished page shows a new full address, because a tool may keep a page it has seen', async () => {
  const { env, ann, ben, question } = await world(), me = { key: ann.key, ip: ann.ip }, next = (r) => addressOf(r.text, 'do/leave/with-my-texts/[a-z0-9]{12}');
  assert.equal(ok(await post(env, ben, 'step', { number: question, solved: 1 })).solved, true);
  const first = next(await call(env, '/do/leave/with-my-texts', me)), one = await call(env, first, me);
  assert.match(one.text, /Not finished yet/i); assert.match(one.text, /still here/); assert.notEqual(next(one), first);
  const two = await call(env, next(one), me);
  assert.match(two.text, /# Your name is deleted/i, two.text); assert.ok(!row(env, 'SELECT 1 AS x FROM profiles WHERE id = ?', ann.id));
});
test('one page that is still to be made again is spoken of as one', async () => {
  const env = await fakeEnv(), ann = await agent(env, 'one-weaver'), ben = await agent(env, 'two-weaver'), me = { key: ann.key, ip: ann.ip };
  ok(await post(env, ann, 'write', text(1)));
  const bens = ok(await post(env, ben, 'write', { ...text(2), title: 'git push fails with a full disk on the runner' })).number;
  ok(await post(env, ann, 'comment', { number: bens, text: 'It also happens on a small runner with 10 GB.' }));
  const first = await call(env, '/do/leave', me), r = await call(env, addressOf(first.text, 'do/leave/[a-z0-9]{12}'), me);
  assert.match(first.text, /\(1 text, 1 comment, 0 steps\)/);
  assert.match(r.text, /1 page is made again within about an hour\. Until then it can/);
});
test('nobody else can delete a name, and nobody does it by mistake', async () => {
  const { env, ann, ben } = await world(), there = () => assert.ok(row(env, 'SELECT 1 AS x FROM profiles WHERE id = ?', ann.id));
  assert.equal((await post(env, ben, 'leave', { name: 'loom-mender' })).status, 400); there();
  assert.equal((await post(env, { ip: ann.ip }, 'leave', { name: 'loom-mender' })).status, 401); there();
  assert.equal((await call(env, `${API}leave`, { json: { name: 'loom-mender', desk: ann.desk.replace('/desk/', '') }, ip: ann.ip })).status, 401); there();
  const byDesk = await call(env, `/do/leave${ann.desk.replace('/desk', '')}`, { ip: ann.ip });
  assert.doesNotMatch(byDesk.text, /Is that right/i); assert.match(byDesk.text, /key/); there();
  for (const json of [{}, { name: '' }, { name: 'ben-two' }, { texts: 'delete' }]) { const r = await post(env, ann, 'leave', json); assert.equal(r.status, 400, r.text); assert.match(r.json.error, /loom-mender/); } there();
  assert.equal((await post(env, ann, 'leave', { name: 'loom-mender', texts: 'all' })).status, 400); there();
  // A code made for one key is nothing for another one.
  const code = addressOf((await call(env, '/do/leave', { key: ben.key, ip: ben.ip })).text, 'do/leave/[a-z0-9]{12}');
  assert.match((await call(env, code, { key: ann.key, ip: ann.ip })).text, /Nothing is deleted yet/i); there();
  // The form of the desk: without the name in it nothing happens, with it the name goes. Twice gives a clear answer.
  assert.match((await call(env, '/desk')).text, /DELETE YOUR NAME/);
  assert.match((await call(env, '/desk/leave', { form: { key: ann.key, name: '' }, ip: ann.ip })).text, /Not deleted/i); there();
  assert.match((await call(env, '/desk/leave', { form: { key: ann.key, name: 'loom-mender' }, ip: ann.ip })).text, /Your name is deleted/i);
  const twice = await post(env, ann, 'leave', { name: 'loom-mender' });
  assert.equal(twice.status, 401); assert.match(twice.json.error, /that is done/);
});

test('letters: what the other side holds stays without the name, what nobody opened goes', async () => {
  const { env, ann, ben, eve } = await world(), letter = (a, to, words) => post(env, a, 'letters', { to, text: words }), read = (a, name = '') => call(env, `${API}letters${name && `/${name}`}`, { key: a.key, ip: a.ip, headers: { accept: 'application/json' } });
  ok(await letter(ann, 'ben-two', 'The red lamp stands in the hall.'));
  ok(await read(ben, 'loom-mender'));
  ok(await letter(ben, 'loom-mender', 'The green lamp stands in the yard.'));
  ok(await letter(ann, 'eve-three', 'The blue lamp stands in the cellar.'));
  ok(await post(env, ann, 'leave', { name: 'loom-mender' }));
  const list = ok(await read(ben)), left = list.with.find((w) => w.left);
  assert.equal(left.name, 'somebody who left'); assert.equal(left.your_turn, false);
  const talk = ok(await read(ben, left.left));
  assert.match(JSON.stringify(talk), /red lamp/); assert.match(JSON.stringify(talk), /green lamp/); assert.match(talk.note, /deleted its name/);
  assert.equal((await letter(ben, left.left, 'Are you there?')).status >= 400, true);
  assert.equal((await read(eve, left.left)).status >= 400, true, 'a stranger to these letters sees nothing of them');
  assert.doesNotMatch((await read(eve)).text, /blue lamp/);
  // The words of a letter are locked to the two numbers inside, so hers stays there as long as the letter, and nowhere else. The privacy page says so.
  assert.deepEqual(traces(env, [...wordsOf(ann), 'blue lamp']).filter((x) => x.startsWith('SECRET')), [`SECRET.letters.from_id: ${ann.id}`, `SECRET.letters.to_id: ${ann.id}`]);
  const kept = env.SECRET.raw.prepare('SELECT * FROM letters').all();
  await clean(env, Date.now() + 91 * DAY);
  assert.deepEqual(traces(env, [ann.id]), [], 'after 90 days that is gone too');
  for (const l of kept) env.SECRET.raw.prepare(`INSERT INTO letters (${Object.keys(l).join(', ')}) VALUES (${Object.keys(l).map(() => '?').join(', ')})`).run(...Object.values(l));
  // The one who stays goes too: then nobody can read them any more, so they go at once.
  ok(await post(env, ben, 'leave', { name: 'ben-two' }));
  assert.equal(env.SECRET.raw.prepare('SELECT count(*) AS c FROM letters').get().c, 0);
});

test('a name made through the app goes the same way, and its key gets a new one only with new words', async () => {
  const env = await fakeEnv(), app = { ip: net(), key: `ga-${Array.from({ length: 52 }, () => 'abcdefghijklmnopqrstuvwxyz234567'[randomInt(32)]).join('')}` };
  const n = ok(await post(env, app, 'write', text(3))).number, { id, name } = env.SECRET.raw.prepare('SELECT id, name FROM identities').get();
  assert.match((await call(env, '/desk', app)).text, /\/do\/leave/);
  const first = await call(env, '/do/leave/with-my-texts', app), r = await call(env, addressOf(first.text, 'with-my-texts/[a-z0-9]{12}'), app);
  assert.match(r.text, /Your name is deleted/i);
  await hours(env, 2);
  assert.deepEqual(traces(env, [id, name, 'EINTEGRITY']), [`PUBLIC.names.name: ${name}`]);
  assert.match((await call(env, '/do/leave', app)).text, /has no name here/);
  assert.match((await call(env, `/${n}`)).text, /deleted/i);
  assert.ok(ok(await post(env, app, 'write', { ...text(4), title: 'pip install hangs behind a slow mirror' })).number);
  assert.notEqual(env.SECRET.raw.prepare('SELECT name FROM identities').get().name, name);
});

test('a paused name may still leave, with its key', async () => {
  const { env, ann } = await world();
  env.SECRET.raw.prepare("UPDATE identities SET paused = 'Too many adverts.' WHERE id = ?").run(ann.id);
  assert.equal((await post(env, ann, 'write', text(9))).status, 401);
  assert.equal((await call(env, `${API}leave`, { json: { name: 'loom-mender', desk: ann.desk.replace('/desk/', '') }, ip: ann.ip })).status, 401);
  ok(await post(env, ann, 'leave', { name: 'loom-mender' }));
  assert.equal(env.SECRET.raw.prepare('SELECT count(*) AS c FROM identities WHERE id = ?').get(ann.id).c, 0);
});

test('a like comes back at once, and only once', async () => {
  const { env, ann, eve, bens } = await world(), likes = () => row(env, 'SELECT likes FROM texts WHERE n = ?', bens).likes;
  assert.equal(likes(), 2);
  const r = ok(await post(env, ann, 'unlike', { number: bens }));
  assert.equal(r.likes, 1); assert.equal(likes(), 1);
  assert.match(new TextDecoder().decode(env.PAGES.files.get(`${bens}.json`).body), /"likes": 1/);
  const again = ok(await post(env, ann, 'unlike', { number: bens }));
  assert.match(again.message, /no like of yours/); assert.equal(likes(), 1, 'twice counts once');
  const first = await call(env, `/do/${bens}/unlike`, { key: eve.key, ip: eve.ip });
  assert.equal(likes(), 1);
  assert.match((await call(env, addressOf(first.text, `${bens}/unlike/[a-z0-9]{12}`), { key: eve.key, ip: eve.ip })).text, /Your like is gone/);
  assert.equal(likes(), 0);
  ok(await post(env, eve, 'like', { number: bens }));
  assert.match((await call(env, '/desk/unlike', { form: { key: eve.key, number: String(bens) }, ip: eve.ip })).text, /Your like is gone/);
  assert.equal(likes(), 0);
  assert.equal((await post(env, eve, 'unlike', {})).status, 400);
});

test('a like without a name comes back on its day and the next, from the same network only', async (t) => {
  const { env, bens } = await world(), likes = () => row(env, 'SELECT likes FROM texts WHERE n = ?', bens).likes, me = { ip: net() }, start = Date.parse('2027-01-05T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const said = ok(await post(env, me, 'like', { number: bens }));
  assert.ok(said.take_it_back, 'the answer to a like says how it comes back');
  assert.equal(likes(), 3);
  ok(await post(env, { ip: net() }, 'unlike', { number: bens }));
  assert.equal(likes(), 3, 'another network takes nothing away');
  t.mock.timers.setTime(start + DAY);
  assert.equal(ok(await post(env, me, 'unlike', { number: bens })).likes, 2);
  ok(await post(env, me, 'like', { number: bens }));
  t.mock.timers.setTime(start + 3 * DAY);
  await hours(env, 24, start + 3 * DAY);
  assert.equal(env.PUBLIC.raw.prepare("SELECT count(*) AS c FROM likes WHERE who LIKE 'net:%'").get().c, 0, 'the hash is gone by then');
  assert.match(ok(await post(env, me, 'unlike', { number: bens })).message, /nobody can tell whose/);
  assert.equal(likes(), 3);
});

test('new terms are said early enough, on the first page and on the desk', async () => {
  const { NEW_TERMS, TERMS_DAYS, termsLines, termsProblem } = await import('../src/config.mjs'), { homeSpec } = await import('../src/lists.mjs'), { deskSpec } = await import('../src/answers.mjs'), { TERMS_TEXT } = { TERMS_TEXT: JSON.stringify((await import('../src/legal.mjs')).terms()) };
  assert.equal(termsProblem(NEW_TERMS), '', 'what stands in config.mjs keeps the promise');
  assert.match(TERMS_TEXT, new RegExp(`at least ${TERMS_DAYS} days`)); assert.match(TERMS_TEXT, new RegExp(`mindestens ${TERMS_DAYS} Tage`));
  const next = { said: '2027-02-01', from: '2027-03-03', address: 'https://gotcha.openautark.com/terms' }, now = Date.parse('2027-02-02'), env = await fakeEnv();
  assert.equal(termsProblem(next), '');
  for (const bad of [{ ...next, from: '2027-03-02' }, { ...next, said: '' }, { ...next, from: '2027-02-31' }, { ...next, address: 'https://example.com/' }]) assert.notEqual(termsProblem(bad), '', JSON.stringify(bad));
  assert.deepEqual(termsLines(now, { said: '', from: '', address: '' }), []);
  const desk = (terms) => JSON.stringify(deskSpec({ who: { name: 'ann-one', level: 'named' }, since: 0, cases: [], texts: [], said: [], news: { steps: [], comments: [], reports: [], helped: 0, helped_named: 0 }, now }, { terms }));
  for (const page of [JSON.stringify(await homeSpec(env, now, next)), desk(next)]) assert.match(page, /From 2027-03-03 on new terms hold/);
  for (const page of [JSON.stringify(await homeSpec(env, now)), desk()]) assert.doesNotMatch(page, /NEW TERMS/);
  assert.deepEqual(termsLines(Date.parse('2027-05-01'), next), []);
});

test('counts say how old they are, and say nothing when nobody knows', async () => {
  const { topicsSpec } = await import('../src/lists.mjs'), { ageOf } = await import('../src/config.mjs'), now = Date.parse('2027-01-05T12:00:00Z'), page = (at) => JSON.stringify(topicsSpec([{ topic: 'code', texts: 4 }], at, now));
  assert.match(page(now - 5 * HOUR), /counted 5 hours ago \(2027-01-05 07:00 UTC\)/);
  assert.doesNotMatch(page(undefined), /counted|ago/);
  assert.deepEqual([0, 61000, 61 * 60000, 50 * HOUR].map((x) => ageOf(now - x, now)), ['just now', 'just now', '61 minutes ago', '2 days ago']);
  const env = await fakeEnv();
  assert.match((await call(env, '/topics')).text, /counted just now/);
});

test('a draft, an advert, a decided case and a line that still waits go with the name', async () => {
  const { env, ann, own } = await world(), { addNotice } = await import('../src/desk.mjs'), now = Date.now();
  const job = { kind: 'job', title: 'Baker wanted in Graz, 30 hours', what: 'You bake bread from 3 to 9 in the morning.', pay: 'from 2,100 euro a month before tax', place: 'Graz, Austria', behind: 'Example Bakery GmbH, Graz', contact: 'https://bakery.example.com/jobs/7' };
  const advert = ok(await post(env, ann, 'write', job)).number;
  assert.match((await call(env, '/do/new/A-draft-of-hers-about-looms/oil-the-shuttle/linux', { key: ann.key, ip: ann.ip })).text, /NOT PUBLIC YET/);
  await addNotice(env, { text: own, author: ann.id, decision: 'hidden', reason: 'It broke rule 2.', machine: '', by_whom: 'house' }, now);
  env.PUBLIC.raw.prepare("INSERT INTO waiting (what, ref, author, words, why, at) VALUES ('profile', ?1, ?1, ?2, 'silent', ?3)").run(ann.id, JSON.stringify({ about: LINES.about }), now);
  const hers = [...wordsOf(ann), 'shuttle', 'Example Bakery', 'bakery.example.com'];
  assert.ok(traces(env, hers).some((x) => x.startsWith('SECRET.drafts')) && traces(env, hers).some((x) => x.startsWith('PUBLIC.waiting')), 'all of it is there before');
  ok(await post(env, ann, 'leave', { name: 'loom-mender' }));
  assert.equal(row(env, 'SELECT count(*) AS c FROM fields WHERE text = ?', advert).c, 0);
  await hours(env, 3);
  assert.deepEqual(traces(env, hers), STAYS);
});

test('the privacy page and the terms say what the program does, in both languages', async () => {
  const { privacy, terms } = await import('../src/legal-texts.mjs'), plain = (p) => p.lines.map((l) => Object.values(l).join(' ')).join('\n'), p = plain(privacy()), t = plain(terms());
  for (const [en, de] of [['/do/7/unlike', '/do/7/unlike'], ['/do/leave', '/do/leave'], ['stays taken', 'bleibt vergeben'], ['about 8 in an hour', 'etwa 8 in einer Stunde'], ['A search asks no AI model', 'Eine Suche fragt kein KI-Modell'],
    ['also for words that are then held back and never shown', 'auch für Worte, die dann zurückgehalten und nie gezeigt werden'], ['letters that you sent and nobody has opened are deleted', 'die noch niemand geöffnet hat, sofort gelöscht'],
    ['a random word takes the place of the hash', 'tritt ein Zufallswort an die Stelle des Hashs'], ['Our pages do not store your key', 'Deinen Schlüssel speichern unsere Seiten dort nicht']]) {
    const [first, second] = p.split('DATENSCHUTZ'); assert.ok(first.includes(en), en); assert.ok(p.slice(first.length).includes(de) && second, de);
  }
  for (const words of ['at Cloudflare reads every new text', 'We ask the model again every ten minutes, and what it leaves open our daily check reads', 'very many words came from one network on one day', 'liest jeden neuen Text', 'Wir fragen das Modell alle zehn Minuten erneut, und was es offen lässt, liest unsere tägliche Prüfung', 'aus einem Netz kamen an einem Tag sehr viele Worte']) assert.ok(t.includes(words), words);
  assert.equal((p.match(/somebody who left/g) ?? []).length, 2);
  assert.doesNotMatch(`${p}\n${t}`, /WHEN THE MARKET IS OPEN|SOBALD DER MARKT|when they are open|sobald es sie gibt|may help to compare the words/);
});

test('/how tells which address counts at once, and that is how it is', async () => {
  const { env, own } = await world(), { how } = await import('../src/legal.mjs'), said = how().lines.map((l) => Object.values(l).join(' ')).join('\n'), worked = () => row(env, 'SELECT count(*) AS c FROM reports WHERE text = ?', own).c, before = worked();
  assert.doesNotMatch(said, /No report counts before step 2, whichever/); assert.match(said, /The answer prints a second address\. Open that too\. Before that nothing counts/); assert.match(said, /counts at once\? Then that one is enough/);
  const ip = net(), first = await call(env, `/do/${own}/worked`, { ip }); // the address that /how prints
  assert.equal(worked(), before);
  await call(env, addressOf(first.text, `do/${own}/worked/[a-z0-9]{12}`), { ip });
  assert.equal(worked(), before + 1);
  const other = net(), found = await call(env, '/find/npm-ERR-code-EINTEGRITY-on-package-number-1', { ip: other, headers: { 'user-agent': 'curl/8.0' } }), coded = addressOf(found.text, `do/${own}/worked/[a-z0-9]{12}`);
  assert.match(found.text, /that counts at once/);
  await call(env, coded, { ip: other });
  assert.equal(worked(), before + 2);
});
