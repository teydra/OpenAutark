// The one chain (src/runtime/flow/ways.ts, Einfach-Runde 29.11.2026): order, skip with a reason, an error that ends the
// chain, soft misses, the per-way and the total limit, the caller's stop, and what NoWay carries.
// Owns: these assertions only. Never: the network or real waiting beyond a few tens of milliseconds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missOf, NoWay, tryWays, type Way } from '../../../src/runtime/flow/ways.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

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

test('a way that cannot run is skipped with its reason and never run', async () => {
  const calls: string[] = [];
  const skipped: Way<string> = { name: 'a', skip: () => 'not set up', run: async () => { calls.push('a'); return 'x'; } };
  const result = await tryWays([skipped, answers('b', 'from b', calls)]);
  assert.deepEqual([result.by, calls], ['b', ['b']]);
  assert.deepEqual(result.misses, [{ way: 'a', skipped: 'not set up' }]);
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

test('accept false is a soft miss: the next way is tried, the first soft answer is the answer when none is accepted', async () => {
  const calls: string[] = [];
  const empty = (name: string, value: string): Way<string> => answers(name, value, calls);
  const accept = (value: string) => value !== '';
  const taken = await tryWays([empty('a', ''), empty('b', 'found')], { accept });
  assert.deepEqual([taken.value, taken.by], ['found', 'b']);
  calls.length = 0;
  const soft = await tryWays([empty('a', ''), fails('x', new Error('no'), calls), empty('b', '')], { accept });
  assert.deepEqual([soft.value, soft.by, calls], ['', 'a', ['a', 'x', 'b']], 'every way was tried, the first soft answer returned');
  await assert.rejects(tryWays([fails('x', new Error('no'))], { accept }), NoWay, 'a soft answer is needed to be spared the NoWay');
});

test('perWayMs ends a way that ignores its signal and moves on', async () => {
  const calls: string[] = [];
  const started = Date.now();
  const result = await tryWays([hangs('slow', calls), answers('fast', 'done', calls)], { perWayMs: 30 });
  assert.deepEqual([result.by, calls], ['fast', ['slow', 'fast']]);
  assert.ok(Date.now() - started < 1000);
  assert.match(String(missOf(result.misses, 'slow')), /slow did not answer within/);
});

test('a way gets a signal that aborts at its limit', async () => {
  let aborted = false;
  const watcher: Way<string> = { name: 'w', run: (signal) => new Promise<string>((_, reject) => signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); })) };
  await assert.rejects(tryWays([watcher], { perWayMs: 20 }), NoWay);
  assert.equal(aborted, true);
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

test('a way that ends in its own words after the caller stopped: those words are the answer, no next way', async () => {
  const control = new AbortController();
  const own = new Error('Stopped. The provider may already have made and charged it.');
  const calls: string[] = [];
  const way: Way<string> = { name: 'a', run: (signal) => new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(own))) };
  const pending = tryWays([way, answers('b', 'x', calls)], { signal: control.signal });
  setTimeout(() => control.abort(new Error('stop')), 10);
  await assert.rejects(pending, (error: unknown) => error === own);
  assert.deepEqual(calls, [], 'no next way after a stop');
});

test('a way that answers after the caller stopped: the stop stands', async () => {
  const control = new AbortController();
  const reason = new Error('stop');
  const way: Way<string> = { name: 'a', run: async () => { control.abort(reason); return 'late answer'; } };
  await assert.rejects(tryWays([way, answers('b', 'x')], { signal: control.signal }), (error: unknown) => error === reason);
});

test('NoWay names every miss; its cause is the last error; missOf finds a way\'s own error', async () => {
  const first = new Error('first');
  const last = new Error('last');
  const skipped: Way<string> = { name: 's', skip: () => 'off', run: async () => 'x' };
  await assert.rejects(tryWays([fails('a', first), skipped, fails('b', last), skipped]), (error: unknown) => {
    assert.ok(error instanceof NoWay);
    assert.deepEqual(error.misses.map((miss) => [miss.way, miss.skipped]), [['a', undefined], ['s', 'off'], ['b', undefined], ['s', 'off']]);
    assert.equal(error.cause, last);
    assert.equal(missOf(error.misses, 'a'), first);
    assert.equal(missOf(error.misses, 's'), undefined, 'a skipped way has no error');
    assert.equal(missOf(error.misses, 'nobody'), undefined);
    return true;
  });
  await assert.rejects(tryWays([]), (error: unknown) => error instanceof NoWay && error.cause === undefined && error.misses.length === 0);
});

// 3.4.73: the one place that writes the route log (media/generate-route.ts, voice/transcribe.ts pass `log`).
const logTo = (lines: string[]) => ({ info: (message: string) => { lines.push(message); }, line: (way: string) => `thing via ${way}` });

test('log: one line per way that ran – answered, or failed with its code only; a skipped way writes nothing', async () => {
  const lines: string[] = [];
  const skipped: Way<string> = { name: 'off', skip: () => 'not set up', run: async () => 'never' };
  const result = await tryWays([skipped, fails('bad', new WorkforceError('unavailable', 'private provider words')), fails('odd', new Error('secret detail')), answers('good', 'ok')], { log: logTo(lines) });
  assert.equal(result.by, 'good');
  assert.deepEqual(lines, ['thing via bad failed (unavailable)', 'thing via odd failed (internal)', 'thing via good']);
});

test('log: a way that hits its limit and ignores its signal is logged failed (timeout) before the next way\'s line', async () => {
  const lines: string[] = [];
  const result = await tryWays([hangs('slow'), answers('fast', 'done')], { perWayMs: 30, log: logTo(lines) });
  assert.equal(result.by, 'fast');
  assert.deepEqual(lines, ['thing via slow failed (timeout)', 'thing via fast']);
});

test('log: a way that answers after its limit is not logged a second time', async () => {
  const lines: string[] = [];
  const late: Way<string> = { name: 'late', run: () => new Promise((resolve) => setTimeout(() => resolve('too late'), 60)) };
  await tryWays([late, answers('fast', 'done')], { perWayMs: 20, log: logTo(lines) });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(lines, ['thing via late failed (timeout)', 'thing via fast']);
});
