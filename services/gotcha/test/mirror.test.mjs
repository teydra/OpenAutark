import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { mirrorResults } from '../jobs/files.mjs';
import { importMirror } from '../src/make.mjs';
import { liveData } from '../src/lists.mjs';
import { fakeEnv } from './fakes.mjs';
import { ENVS, codeOf, verdict, errorLine } from '../jobs/mirror-run.mjs';
import { ask, dollars } from '../jobs/mirror-ask.mjs';

const tasks = JSON.parse(readFileSync(new URL('../jobs/mirror-tasks.json', import.meta.url), 'utf8'));

test('every task can be asked, run and judged', () => {
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length);
  for (const t of tasks) {
    for (const key of ['id', 'topic', 'since', 'language', 'prompt', 'env', 'file', 'run', 'pass', 'wrong', 'right']) assert.ok(t[key], `${t.id} has no ${key}`);
    assert.ok(ENVS[t.env], `${t.id}: unknown env ${t.env}`);
    assert.match(t.since, /^\d{4}-\d{2}$/);
    new RegExp(t.pass, 'm'); if (t.fail) new RegExp(t.fail, 'm');
    assert.notEqual(t.wrong, t.right);
  }
});

test('the code is taken out of an answer', () => {
  assert.equal(codeOf('Sure:\n```python\nprint(1)\n```\nRun it with\n```bash\npython a.py --and --many --long --words\n```', 'python'), 'print(1)\n');
  assert.equal(codeOf('```\nselect 1;\n```', 'sql'), 'select 1;\n');
  assert.equal(codeOf('<think>```sql\nselect 2222222;\n```</think>select 1;', 'sql'), 'select 1;\n');
  assert.equal(codeOf('Use `npm run lint`', 'bash'), 'Use `npm run lint`\n');
  assert.equal(codeOf('`npm run lint`', 'bash'), 'npm run lint\n');
});

test('the output decides, and a fail mark beats a pass mark', () => {
  assert.equal(verdict({ pass: '^42$' }, 'x\n42\n'), true);
  assert.equal(verdict({ pass: '^42$', fail: 'Warning' }, '42\nDeprecationWarning: x'), false);
  assert.equal(verdict({ pass: '^42$' }, '421'), false);
});

test('the same mistake gives the same line', () => {
  assert.equal(errorLine('Traceback (most recent call last):\n  File "a.py", line 3\nValueError: no\n'), 'ValueError: no');
  assert.equal(errorLine('psql:answer.sql:1: ERROR:  syntax error at or near "x"\nLINE 1: x').includes('ERROR:  syntax error'), true);
});

test('asking sends the bare prompt and reads the answer', async () => {
  let sent;
  const fetcher = async (url, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1e6, completion_tokens: 1e6 } })); };
  const model = { id: 'm', api: 'openai', url: 'https://example.org', key: 'NO_KEY', in: 1, out: 2 };
  const a = await ask(model, 'do it', 10, fetcher);
  assert.deepEqual(sent.messages, [{ role: 'user', content: 'do it' }]);
  assert.equal(a.text, 'hello');
  assert.equal(dollars(model, a.tokens), 3);
  await assert.rejects(ask(model, 'x', 10, async () => new Response('slow down', { status: 429 })), /429/);
});

test('the results on the wall are complete and never claim more wrong answers than tries', () => {
  const dir = new URL('../data/mirror/', import.meta.url);
  for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : []) {
    const r = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    for (const key of ['id', 'asked_on', 'task', 'language', 'tries_each', 'models', 'mistake', 'error', 'wayout', 'tested_on', 'source', 'log']) assert.ok(r[key], `${f} has no ${key}`);
    assert.equal(r.id + '.json', f);
    for (const m of r.models) assert.ok(m.wrong >= 0 && m.wrong <= m.tries && m.tries <= r.tries_each && m.sample !== undefined, `${f}: ${m.name}`);
    for (const m of r.models) assert.ok(Number.isInteger(m.other ?? 0) && (m.other ?? 0) >= 0 && m.wrong + (m.other ?? 0) <= m.tries, `${f}: ${m.name}, other`);
  }
});
test('the results come into the table and from there onto the wall, twice changes nothing', async () => {
  const env = await fakeEnv(), ai = (id, wrong, tries, other) => ({ id, name: id, maker: 'M', wrong, tries, other, sample: "it's" });
  const one = { id: 'r1', asked_on: '2026-12-24', task: "Don't", language: 'sql', tries_each: 5, models: [ai('a', 0, 4, 4), ai('b', 5, 5)], mistake: 'x', error: 'e', wayout: 'w', tested_on: 't', source: 's', log: 'l' };
  for (let i = 0; i < 2; i++) await importMirror(env, [one]);
  const [wall, ...more] = (await liveData(env, [], Date.now())).mirror;
  assert.equal(more.length, 0);
  assert.equal(wall.tries_each, 5);
  assert.deepEqual(wall.models.map((m) => [m.id, m.wrong, m.tries, m.other, m.sample]), [['b', 5, 5, 0, "it's"], ['a', 0, 4, 4, "it's"]]);
  await assert.rejects(importMirror(env, [{ ...one, models: [ai('a', 3, 5, 3)] }]), /do not fit/);
  await importMirror(env, mirrorResults(join(import.meta.dirname, '../data/mirror')));
});
