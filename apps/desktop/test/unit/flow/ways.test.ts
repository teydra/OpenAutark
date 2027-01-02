// The one chain (src/runtime/flow/ways.ts, Einfach-Runde 29.11.2026): order, skip with a reason, an error that ends the
// chain, soft misses, the per-way and the total limit, the caller's stop, and what NoWay carries.
// Owns: these assertions only. Never: the network or real waiting beyond a few tens of milliseconds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NoWay, tryWays, type Way } from '../../../src/runtime/flow/ways.ts';

const answers = <T>(name: string, value: T, calls?: string[]): Way<T> => ({ name, run: async () => { calls?.push(name); return value; } });
const fails = (name: string, error: unknown, calls?: string[]): Way<string> => ({ name, run: async () => { calls?.push(name); throw error; } });
/** A way that never answers and ignores its signal. */
const hangs = (name: string, calls?: string[]): Way<string> => ({ name, run: () => { calls?.push(name); return new Promise<string>(() => undefined); } });

test('the first way that answers wins; later ways are not tried', async () => {
  const calls: string[] = [];
  const result = await tryWays([fails('a', new Error('no'), calls), answers('b', 'from b', calls), answers('c', 'from c', calls)]);
  assert.deepEqual([result.value, result.by, calls], ['from b', 'b', ['a', 'b']]);
  assert.equal(result.misses.length, 1);
  assert.equal(result.misses[0].way, 'a');
});

test('movesOn false ends the chain and throws that very error', async () => {
  const calls: string[] = [];
  const stop = new Error('ends it');
  await assert.rejects(
    tryWays([fails('a', stop, calls), answers('b', 'from b', calls)], { movesOn: (error) => error !== stop }),
    (error: unknown) => error === stop,
  );
  assert.deepEqual(calls, ['a']);
});

test('totalMs is shared: a later way gets what is left, and none is tried once it is spent', async () => {
  const calls: string[] = [];
  const slow: Way<string> = { name: 'slow', run: () => { calls.push('slow'); return new Promise<string>((resolve) => setTimeout(() => resolve('late'), 25)).then(() => { throw new Error('failed late'); }); } };
  const result = await tryWays([slow, hangs('b', calls), answers('c', 'from c', calls)], { totalMs: 600, perWayMs: 100 }); // margins for a loaded test run
  assert.deepEqual([result.by, calls], ['c', ['slow', 'b', 'c']]);
  const started = Date.now();
  await assert.rejects(tryWays([hangs('a', calls), hangs('b', calls), answers('c', 'x', calls)], { totalMs: 40 }), (error: unknown) => {
    assert.ok(error instanceof NoWay);
    assert.deepEqual(error.misses.map((miss) => miss.way), ['a', 'b', 'c'], 'the later ways are missed, not run');
    return true;
  });
  assert.ok(Date.now() - started < 1000, 'one 40 ms budget, not one per way');
  assert.equal(calls.filter((name) => name === 'c').length, 1, 'only the first chain reached c');
});

test('the caller stopping a way that ignores its signal throws the stop reason after the grace, and tries no further way', async () => {
  const calls: string[] = [];
  const control = new AbortController();
  const reason = new Error('person pressed stop');
  const pending = tryWays([hangs('a', calls), answers('b', 'x', calls)], { signal: control.signal });
  setTimeout(() => control.abort(reason), 10);
  await assert.rejects(pending, (error: unknown) => error === reason);
  assert.deepEqual(calls, ['a']);
  await assert.rejects(tryWays([answers('c', 'x', calls)], { signal: control.signal }), (error: unknown) => error === reason, 'already aborted: nothing runs');
  assert.deepEqual(calls, ['a']);
});

test('a way that answers after the caller stopped: the stop stands', async () => {
  const control = new AbortController();
  const reason = new Error('stop');
  const way: Way<string> = { name: 'a', run: async () => { control.abort(reason); return 'late answer'; } };
  await assert.rejects(tryWays([way, answers('b', 'x')], { signal: control.signal }), (error: unknown) => error === reason);
});
