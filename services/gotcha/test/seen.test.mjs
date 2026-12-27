// How long people looked: two sums a day, and nothing about who it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';
import { COMMANDS } from '../jobs/house.mjs';
import { saveReads } from '../jobs/reads.mjs';
import { publish } from '../src/publish.mjs';

const rows = async (env) => (await env.PUBLIC.prepare('SELECT * FROM counts ORDER BY text').all()).results.map((r) => ({ ...r }));

test('watch time: sums add up, nonsense and a held-back number change nothing', async () => {
  const env = await fakeEnv(), write = (title) => call(env, '/api/v1/write', { json: { title, got: 'it stops at once', fix: 'start it a second time' } });
  const a = (await write('error 4711 in the blue printer driver')).json.number, b = (await write('socket hang up while the parrot sings')).json.number;
  await COMMANDS.hide(env, String(b));
  const send = (body, more = {}) => call(env, '/api/v1/seen', { method: 'POST', body, headers: { 'content-type': 'text/plain;charset=UTF-8' }, ...more });
  const same = (r) => { assert.equal(r.status, 204); assert.equal(r.text, ''); };
  const state = async () => JSON.stringify(await env.PUBLIC.prepare('SELECT state, worked, failed, gone, changed FROM texts WHERE n = ?').bind(a).first()), before = await state();

  for (const [n, s] of [[a, 42], [a, 3], [0, 1800]]) same(await send(JSON.stringify({ n, s })));
  const today = (await rows(env))[0].day, good = [{ text: 0, day: today, reads: 0, ai_reads: 0, human_opens: 1, human_seconds: 1800 }, { text: a, day: today, reads: 0, ai_reads: 0, human_opens: 2, human_seconds: 45 }];
  assert.deepEqual(await rows(env), good);

  const bad = [[a, 2], [a, 1801], [a, 4.5], [a, '42'], [`${a}`, 42], [-1, 42], [a + 0.5, 42], [99999, 42], [b, 42], [null, 42], [a, null]].map(([n, s]) => JSON.stringify({ n, s }));
  for (const body of [...bad, '', 'null', '[]', '7', '{"n":', 'n=1&s=42', 'x'.repeat(300000)]) same(await send(body));
  same(await call(env, `/api/v1/seen?n=${a}&s=42`));
  assert.deepEqual(await rows(env), good);
  assert.equal(await state(), before);

  await saveReads(env, today, new Map([[a, { reads: 9, ai: 3 }]]));
  assert.deepEqual((await rows(env))[1], { ...good[1], reads: 9, ai_reads: 3 });
  await publish(env, a);
  const file = JSON.parse(new TextDecoder().decode(env.PAGES.files.get(`${a}.json`).body));
  assert.deepEqual([file.human_opens, file.human_seconds], [2, 45]);
});

test('watch time asks the database once and looks at no key', async () => {
  const env = await fakeEnv({ SECRET: null });
  let asked = 0;
  const db = env.PUBLIC, prepare = db.prepare.bind(db);
  env.PUBLIC = { prepare: (sql) => { asked++; return prepare(sql); } };
  assert.equal((await call(env, '/api/v1/seen', { method: 'POST', body: '{"n":0,"s":10}', key: 'gk-a-b-c-d-e-f' })).status, 204);
  assert.equal(asked, 1);
});
