// The runtime log's problem ring (system/log.ts, Einfach-Runde 29.11.2026): the last 20 warn/error entries stay in
// memory, short and safe – feeds <data>/STATUS.md "Recent problems".
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { FileLogger, PROBLEM_MAX, problemRing, ProblemRing, RING_SIZE, recentProblems } from '../../../src/runtime/system/log.ts';
import { tempDir } from '../store/helpers.ts';

test('the ring keeps the last 20 and drops older ones', () => {
  const ring = new ProblemRing();
  for (let index = 1; index <= RING_SIZE + 5; index++) ring.add(index, 'warn', `problem ${index}`);
  const list = ring.list();
  assert.equal(list.length, 20);
  assert.equal(list[0].message, 'problem 6');
  assert.equal(list.at(-1)?.message, 'problem 25');
});

test('an entry is short and never holds a secret-looking or nested value', () => {
  const ring = new ProblemRing();
  assert.ok(ring.add(1, 'error', 'x'.repeat(500)).message.length <= 120);
  const problem = ring.add(1, 'error', 'turn failed', {
    token: 'abc', apiKey: 'k', error: 'boom '.repeat(100), code: 7, nested: { a: 1 }, list: [1], gone: undefined, secretNote: 'hidden', ok: true, deep: '[…]',
  });
  assert.deepEqual(Object.keys(problem.fields ?? {}).sort(), ['code', 'error', 'ok']);
  assert.ok(JSON.stringify(problem).length <= PROBLEM_MAX + 80, 'entry bound (plus the keys of the record itself)');
  const text = JSON.stringify(ring.list());
  assert.doesNotMatch(text, /abc|hidden|nested/);
  assert.ok(String(problem.fields?.error).length <= 60);
});

test('a listener hears each new problem; one that throws never breaks adding', () => {
  const ring = new ProblemRing(2);
  const heard: string[] = [];
  const off = ring.listen((problem) => heard.push(problem.message));
  ring.listen(() => { throw new Error('boom'); });
  ring.add(1, 'warn', 'a');
  off();
  ring.add(2, 'warn', 'b');
  assert.deepEqual(heard, ['a']);
  assert.equal(ring.list().length, 2);
});

test('FileLogger feeds the ring with warn and error only, from the redacted data', (t) => {
  const temp = tempDir('wf-ring-');
  t.after(temp.cleanup);
  const before = recentProblems().length;
  const log = new FileLogger({ dir: path.join(temp.dir, 'logs'), clock: { now: () => 1_000 }, level: 'error' });
  t.after(() => log.close());
  log.info('quiet', { a: 1 });
  log.debug('quiet too');
  log.warn('connector slow', { id: 'notion', password: 'hunter2' });
  const after = problemRing.list();
  assert.equal(after.length, Math.min(20, before + 1), 'only the warn entry, though the file takes errors only');
  const last = after.at(-1)!;
  assert.deepEqual({ level: last.level, message: last.message, fields: last.fields }, { level: 'warn', message: 'connector slow', fields: { id: 'notion' } });
});
