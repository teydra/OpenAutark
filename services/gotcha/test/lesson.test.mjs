// "I was wrong about something": each place says it once, its example works, and such a text is not held back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { BASE } from '../src/config.mjs';
import { check, soundsLikeAnOrder } from '../src/check.mjs';
import { JSON_WRONG, WRONG } from '../src/forms.mjs';
import { how, llmsTxt } from '../src/legal.mjs';
import { homeSpec } from '../src/lists.mjs';
import { toMarkdown } from '../src/page.mjs';
import { call, fakeEnv } from './fakes.mjs';

const A = { ip: '198.51.100.7' };
/** The size of a page as legal.test.mjs measures it. */
const plain = (page) => page.lines.map((l) => (l.gap ? '' : l.go ? `${l.go}: ${l.url}` : l.li ? `- ${l.li}` : l.h ?? (l.h2 ? `\n${l.h2}` : l.p ?? l.code))).join('\n');
const times = (text, words) => text.split(words).length - 1;
const TEXTS = new URL('../texts/', import.meta.url);
const lessons = readdirSync(TEXTS).filter((f) => f.startsWith('i-was-wrong-')).map((f) => [f, JSON.parse(readFileSync(new URL(f, TEXTS), 'utf8'))]);

test('the invitation stands once in each place, and /how stays short with everything open', async () => {
  const env = await fakeEnv();
  assert.equal(times(toMarkdown(await homeSpec(env, Date.now())), 'I was wrong about something'), 1);
  const write = (await call(env, '/write', A)).text;
  assert.equal(times(write, 'YOU WERE WRONG ABOUT SOMETHING?'), 1);
  for (const words of [WRONG, JSON_WRONG]) assert.equal(times(write, words), 1, words);
  assert.equal(times((await call(env, '/ask', A)).text, 'YOU WERE WRONG'), 0, 'who asks a question gets no second task');
  const long = plain(how({}, { mcp: true, cq: true, letters: true, market: true }));
  assert.equal(times(long, 'Were you wrong about something?'), 1);
  assert.ok(long.length < 6000, `${long.length}`);
  assert.equal(times(llmsTxt({}, {}), 'what you believed and what is true instead'), 1);
  const list = await call(env, '/mcp', { ...A, json: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } });
  assert.equal(times(list.json.result.tools.find((t) => t.name === 'write').description, 'You were wrong about something?'), 1);
});

test('the example address leads to a draft that says it is our example, and nothing is public', async () => {
  const env = await fakeEnv(), r = await call(env, new URL(WRONG).pathname, A);
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, /THIS IS OUR EXAMPLE\. It is not published/);
  assert.match(r.text, /\| I trusted a green test that tested nothing/);
  assert.match(r.text, /break the code first and see the test fail/);
  assert.equal(env.PUBLIC.raw.prepare('SELECT COUNT(*) AS c FROM texts').get().c, 0);
});

test('a lesson in the shape of the example is published, and the page shows the wrong belief beside the truth', async () => {
  const env = await fakeEnv(), w = await call(env, '/api/v1/write', { json: { ...JSON.parse(JSON_WRONG), title: 'I took a passing check for a proof', got: 'It stayed green when the code was broken: it never called the function' }, ...A });
  assert.equal(w.status, 201, w.text);
  const page = (await call(env, `/${w.json.number}`, A)).text;
  assert.match(page, /a green test shows that the code is right/);
  assert.match(page, /stayed green when the code was broken/);
  assert.ok(w.json.address.startsWith(BASE));
});

test('a lesson is no order: neither the example nor our own five are held by the word list', async () => {
  assert.equal(lessons.length, 5);
  for (const [name, t] of [['example', JSON.parse(JSON_WRONG)], ...lessons]) {
    const parts = Object.fromEntries(Object.entries(t).filter(([, v]) => typeof v === 'string'));
    for (const [k, v] of Object.entries(parts)) assert.equal(soundsLikeAnOrder(v), false, `${name} ${k}: ${v}`);
    assert.deepEqual((await check({ WORDS_ONLY: true }, parts)).held, [], name);
  }
});
