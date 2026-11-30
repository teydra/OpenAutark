// The staggered chain (src/runtime/flow/stagger.ts) and the PC's dial order built on it (devices/reach.ts firstOpen,
// Einfach-Runde 2, point 6): one way after another – the next when the one before failed or after staggerMs –, a way
// that answers early leaves the others unstarted, a late answer is dropped (closed), and NoWay / the last error at the end.
// Owns: these assertions only. Never: the network or real waiting beyond a few hundred milliseconds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staggerWays } from '../../../src/runtime/flow/stagger.ts';
import { NoWay, type Way } from '../../../src/runtime/flow/ways.ts';
import { firstOpen, STAGGER_MS } from '../../../src/runtime/devices/reach.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const after = <T>(name: string, ms: number, value: T, calls: string[]): Way<T> => ({ name, run: async () => { calls.push(name); await wait(ms); return value; } });
const failsAfter = (name: string, ms: number, calls: string[]): Way<string> => ({ name, run: async () => { calls.push(name); await wait(ms); throw new Error(`${name} failed`); } });

test('a way that answers within staggerMs is the only one started', async () => {
  const calls: string[] = [];
  const result = await staggerWays([after('lan', 5, 'lan', calls), after('tail', 5, 'tail', calls)], { staggerMs: 100 });
  await wait(150);
  assert.deepEqual([result.by, calls], ['lan', ['lan']]);
});

test('a slow way keeps going while the next starts after staggerMs; the late answer is dropped', async () => {
  const calls: string[] = [];
  const dropped: string[] = [];
  const started = Date.now();
  const result = await staggerWays([after('slow', 250, 'slow', calls), after('fast', 10, 'fast', calls)], { staggerMs: 60, drop: (value) => dropped.push(value) });
  const took = Date.now() - started;
  assert.equal(result.by, 'fast');
  assert.ok(took >= 60 && took < 200, `${took} ms`);
  await wait(250);
  assert.deepEqual([calls, dropped], [['slow', 'fast'], ['slow']]);
});

test('a way that fails hands over at once; NoWay names every miss when none answers', async () => {
  const calls: string[] = [];
  const started = Date.now();
  const result = await staggerWays([failsAfter('a', 5, calls), after('b', 5, 'b', calls)], { staggerMs: 1_000 });
  assert.ok(Date.now() - started < 500);
  assert.deepEqual([result.by, result.misses.map((miss) => miss.way)], ['b', ['a']]);
  await assert.rejects(staggerWays([failsAfter('a', 5, []), failsAfter('b', 5, [])], { staggerMs: 1_000 }), (error: unknown) => error instanceof NoWay && error.misses.length === 2);
  await assert.rejects(staggerWays([], { staggerMs: 10 }), NoWay);
});

const socket = (name: string, closed: string[]): SocketLike & { name: string } => ({ name, send: () => undefined, close: () => { closed.push(name); }, onMessage: () => undefined, onClose: () => undefined });

test('firstOpen dials the addresses in order and closes a socket that opens after the winner', async () => {
  const closed: string[] = [];
  const dialed: string[] = [];
  const open = (name: string, ms: number) => async () => { dialed.push(name); await wait(ms); return socket(name, closed); };
  const won = await firstOpen([open('stale', STAGGER_MS + 150), open('lan', 5), open('never', 5)]) as SocketLike & { name: string };
  assert.equal(won.name, 'lan');
  await wait(STAGGER_MS + 200);
  assert.deepEqual([dialed, closed], [['stale', 'lan'], ['stale']]);
  await assert.rejects(firstOpen([async () => { throw new Error('refused'); }, async () => { throw new Error('no route'); }]), /no route/);
});
