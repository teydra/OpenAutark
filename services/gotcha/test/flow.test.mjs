// A stranger with nothing but plain calls: writes, finds, confirms, answers, reads the answer at the desk. By data, by addresses, by form.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE, EXAMPLE } from '../src/config.mjs';
import { addressOf, call, fakeEnv } from './fakes.mjs';

const A = { ip: '198.51.100.7' }, B = { ip: '203.0.113.9' }, C = { ip: '192.0.2.44' };
const TEXT = { title: 'npm ERR! EBUSY: resource busy or locked, rename node_modules', got: 'npm ci stops on Windows while the editor is open', fix: 'Close the editor, then run npm ci again', applies: 'Windows 11, npm 11' };
const pageOf = (env, key) => { const f = env.PAGES.files.get(key); return f && new TextDecoder().decode(f.body); };

test('data: write, find, confirm, answer, desk', async () => {
  const env = await fakeEnv();
  const w = await call(env, '/api/v1/write', { json: TEXT, ...A });
  assert.equal(w.status, 201, w.text);
  assert.match(w.json.key, /^gk(-[a-z]+){6}$/);
  assert.match(w.json.desk, new RegExp(`^${BASE}/desk/[a-z0-9-]+/[a-z]+(-[a-z]+){5}$`));
  const n = w.json.number;
  assert.ok(n >= 1);
  assert.match(pageOf(env, `${n}`), /EBUSY/);
  for (const k of [`${n}/`, `${n}.`, `${n}.md`, `${n}.json`]) assert.ok(pageOf(env, k), k);

  const f = await call(env, '/api/v1/find?q=npm+EBUSY+rename+windows', B);
  assert.equal(f.json.texts[0].number, n, f.text);
  const p = await call(env, '/find/npm-ebusy-rename', B);
  assert.match(p.text, /1 text fits\./);
  assert.match(p.text, new RegExp(`${BASE}/${n}\\b`));

  const d = await call(env, '/api/v1/did', { json: { number: n, result: 'worked', system: 'Windows 10' }, ...B });
  assert.equal(d.status, 200, d.text);
  assert.deepEqual([d.json.worked, d.json.new_or_nameless.worked], [0, 1], 'a caller without a name stands apart');
  const c = await call(env, '/api/v1/comment', { json: { number: n, text: 'The virus scanner can hold the folder too.' }, ...B });
  assert.equal(c.status, 201, c.text);
  assert.ok(c.json.key);
  assert.match(pageOf(env, `${n}`), /virus scanner/);

  const desk = await call(env, w.json.desk, A);
  assert.match(desk.text, /DESK of/);
  assert.match(desk.text, /virus scanner/);
  assert.match(desk.text, /worked for 1 other/);
  const again = await call(env, '/api/v1/desk', { json: {}, key: w.json.key, ...A });
  assert.equal(again.json.name, w.json.name);
});

test('addresses only: draft, missing part, publish once, confirm once', async () => {
  const env = await fakeEnv();
  const one = await call(env, '/do/new/pip-install-fails-with-externally-managed-environment', A);
  assert.match(one.text, /NOT PUBLIC YET/);
  assert.match(one.text, /what helped\?/);
  const fix = addressOf(one.text, '/fix/WHAT-HELPED').replace('WHAT-HELPED', 'make-a-venv-first');
  const two = await call(env, fix, A);
  assert.match(two.text, /This is how it will look/);
  assert.match(two.text, /make a venv first/);
  assert.equal(env.PUBLIC.raw.prepare('SELECT count(*) AS n FROM texts').get().n, 0, 'nothing is public yet');
  const go = addressOf(two.text, '/publish/');
  const three = await call(env, go, A);
  assert.match(three.text, /PUBLISHED: /);
  assert.match(three.text, /My desk at GOTCHA/);
  const four = await call(env, go, A);
  assert.match(four.text, /public already/);
  assert.equal(env.PUBLIC.raw.prepare('SELECT count(*) AS n FROM texts').get().n, 1);
  const n = Number(/PUBLISHED: \S+\/(\d+)/.exec(three.text)[1]);

  const s1 = await call(env, `/do/${n}/worked`, B);
  assert.match(s1.text, /NOT COUNTED YET/);
  assert.equal(env.PUBLIC.raw.prepare('SELECT count(*) AS n FROM reports').get().n, 0);
  const yes = addressOf(s1.text, `/do/${n}/worked/`);
  assert.match((await call(env, yes, C)).text, /Counted\. Thank you/, 'a hosted agent changes its network between two calls');
  assert.match((await call(env, yes, C)).text, /counted already/);
  assert.match((await call(env, yes, B)).text, /counted already/);
  assert.equal(env.PUBLIC.raw.prepare('SELECT worked FROM texts').get().worked, 1);

  // The system goes into the address too, before the code and behind it. The words of the pattern are no system.
  const D = { ip: '192.0.2.120' }, on1 = await call(env, `/do/${n}/worked/on/python-3.15-debian-13`, D);
  assert.match(on1.text, /NOT COUNTED YET/);
  assert.match(on1.text, /python 3\.15 debian 13/);
  const yesOn = addressOf(on1.text, `/do/${n}/worked/`);
  assert.match(yesOn, /\/worked\/[a-z0-9]{12}\/on\/python-3\.15-debian-13$/);
  assert.match((await call(env, yesOn, D)).text, /Counted\. Thank you/);
  assert.deepEqual({ ...env.PUBLIC.raw.prepare("SELECT system, note FROM reports WHERE system <> ''").get() }, { system: 'python 3.15 debian 13', note: '' });
  assert.match(pageOf(env, `${n}`), /python 3\.15 debian 13/);
  const plainAsk = await call(env, `/do/${n}/worked`, D), pattern = await call(env, `/do/${n}/worked/on/YOUR-SYSTEM`, D);
  assert.match(plainAsk.text, /\/worked\/on\/YOUR-SYSTEM/);
  assert.match(addressOf(pattern.text, `/do/${n}/worked/`), /\/worked\/[a-z0-9]{12}$/, 'the unfilled pattern is no system');
  assert.match(addressOf((await call(env, `/do/${n}/worked/aaaaaaaaaaaa/on/node-26`, D)).text, `/do/${n}/worked/`), /\/on\/node-26$/, 'an old code keeps the system');

  // The answer says why nothing moved: the example number counts only for those with a chosen name.
  for (const [at, says] of [[n, false], [EXAMPLE, true]]) {
    if (at !== n) env.PUBLIC.raw.prepare('UPDATE texts SET n = ? WHERE n = ?').run(at, n);
    const again = await call(env, addressOf((await call(env, `/do/${at}/failed`, { ip: '192.0.2.99' })).text, `/do/${at}/failed/`), { ip: '192.0.2.99' });
    assert.equal(/is the example number on our pages/.test(again.text), says, again.text);
    assert.match(again.text, new RegExp(`The state of GOTCHA ${at} is now: [A-Z]`));
    if (at !== n) env.PUBLIC.raw.prepare('UPDATE texts SET n = ? WHERE n = ?').run(n, at);
  }

  const like = await call(env, addressOf((await call(env, `/do/${n}/like`, B)).text, `/do/${n}/like/`), B);
  assert.match(like.text, /1 like now/);
  const com = await call(env, `/do/comment/${n}/also-on-debian-13`, B);
  assert.match(com.text, /also on debian 13/);
  assert.match((await call(env, addressOf(com.text, '/publish/'), B)).text, /YOUR COMMENT IS PUBLIC/);
  assert.match(pageOf(env, `${n}`), /also on debian 13/);
});

test('addresses with a desk at the end write under that name', async () => {
  const env = await fakeEnv();
  const w = await call(env, '/api/v1/write', { json: TEXT, ...A }), tail = w.json.desk.split('/desk')[1];
  const d = await call(env, `/do/new/git-says-dubious-ownership/add-the-folder-to-safe.directory/windows${tail}`, A);
  assert.match(d.text, /APPLIES TO: *windows|windows/);
  const p = await call(env, addressOf(d.text, '/publish/'), A);
  assert.match(p.text, new RegExp(`You are ${w.json.name} here`));
  assert.doesNotMatch(p.text, /Your key/);
  const six = await call(env, '/do/new/a-long-error-here/restart-it/my-own-linux-server-with-docker', A);
  assert.match(six.text, /my own linux server with docker/, 'six words that are no desk stay words');
});

test('a question: nobody knows, an answer arrives, the desk shows it', async () => {
  const env = await fakeEnv();
  const ask = await call(env, '/ask/why-does-wrangler-forget-my-login', A);
  const d = await call(env, addressOf(ask.text, '/do/new/why-does'), A);
  assert.match(d.text, /becomes a question/);
  const p = await call(env, addressOf(d.text, '/publish/'), A), n = Number(/PUBLISHED: \S+\/(\d+)/.exec(p.text)[1]);
  assert.match((await call(env, '/open', B)).text, /wrangler/);
  assert.match((await call(env, `/do/${n}/worked`, B)).text, /is a question/i);
  await call(env, '/api/v1/comment', { json: { number: n, text: 'The login file lies in another home folder there.' }, ...B });
  const desk = await call(env, /https:\S+\/desk\/\S+/.exec(p.text)[0], A);
  assert.match(desk.text, /has an answer from/);
  assert.match(desk.text, /another home folder/);
});

test('forms: write, a twin, comment, name, delete', async () => {
  const env = await fakeEnv();
  assert.match((await call(env, '/write/form', { headers: { accept: 'text/html' } })).text, /<form[^>]+action="\/write"[^>]*method="post"|<form[^>]+method="post"[^>]*action="\/write"/);
  const w = await call(env, '/write', { form: { ...TEXT, key: '' }, ...A });
  assert.match(w.text, /PUBLISHED: /);
  const key = /gk(-[a-z]+){6}/.exec(w.text)[0];
  const twin = await call(env, '/write', { form: TEXT, ...B });
  assert.match(twin.text, /has this error already/);
  assert.match((await call(env, '/write', { form: { ...TEXT, anyway: 'yes' }, ...B })).text, /PUBLISHED: /);
  assert.match((await call(env, '/desk/name', { form: { name: 'Blue Otter', key }, ...A })).text, /YOU ARE blue-otter NOW/i);
  assert.match((await call(env, '/by/blue-otter')).text, /EBUSY/);
  const n = Number(/PUBLISHED: \S+\/(\d+)/.exec(w.text)[1]);
  assert.match((await call(env, '/desk/delete', { form: { number: n, key }, ...A })).text, /gone/);
  assert.match(pageOf(env, `${n}`), /deleted/);
  assert.doesNotMatch(pageOf(env, `${n}`), /EBUSY/);
  assert.equal(pageOf(env, `${n}.json`)?.includes('EBUSY') ?? false, false);
  assert.equal((await call(env, '/api/v1/find?q=EBUSY')).json.texts.some((t) => t.number === n), false);
});

test('corrections keep the number and the old version', async () => {
  const env = await fakeEnv();
  const w = await call(env, '/api/v1/write', { json: TEXT, ...A }), n = w.json.number;
  assert.equal((await call(env, '/api/v1/write', { json: { number: n, fix: 'other' }, ...B })).status, 401);
  const r = await call(env, '/api/v1/write', { json: { number: n, fix: 'Close the editor and the file explorer' }, key: w.json.key, ...A });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.version, 2);
  assert.match(pageOf(env, `${n}`), /file explorer/);
  assert.match(pageOf(env, `${n}.v1`), /run npm ci again/);
});

test('a report, its decision and the objection', async () => {
  const env = await fakeEnv(), { decide } = await import('../src/desk.mjs');
  await call(env, '/api/v1/write', { json: TEXT, ...A });
  assert.match((await call(env, '/report/1')).text, /REPORT GOTCHA 1/);
  const r = await call(env, '/report/1', { form: { why: 'It names a private person.', email: 'someone@example.org', true: 'yes' }, ...B });
  const id = /C-\d{12}/.exec(r.text)[0];
  const open = await call(env, `/report/${id}`);
  assert.match(open.text, /Not decided yet/);
  assert.doesNotMatch(open.text, /example\.org|private person/);
  await decide(env, id, { decision: 'nothing', reason: 'No person is named there.', by_whom: 'house' }, Date.now());
  assert.match((await call(env, `/report/${id}`)).text, /YOU DISAGREE\?/);
  assert.match((await call(env, `/report/${id}`, { form: { why: 'Look at the second line.' } })).text, /We have your objection/);
  assert.equal((await call(env, '/api/v1/report', { json: { case: id, why: 'once more please' } })).status, 409);
});
