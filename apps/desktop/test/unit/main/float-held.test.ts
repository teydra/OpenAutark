// Einfach-Runde 29.11.2026: the float bar's held audio (src/main/float-held.ts): heard again in order at againIn(tries,
// PACE.send), stops at the first failure, a sent piece is not heard, dispose stops the timer.
// Owns: these assertions only. Never: RPC or Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeldAudio } from '../../../src/main/float-held.ts';
import { againIn, PACE } from '../../../src/shared/flow/again.ts';

function rig(hear: (wav: Buffer) => Promise<string>) {
  const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
  const heard: string[] = [];
  let busy = false;
  const held = new HeldAudio({
    later: (ms, fn) => { const timer = { ms, fn, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
    hear, busy: () => busy, heard: (words) => heard.push(words), settled: () => {}, log: () => {},
  });
  return { held, timers, heard, setBusy: (value: boolean) => { busy = value; } };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('held audio is heard in order; the first failure stops the round and doubles the wait; a heard piece resets the tries', async () => {
  const fails = new Set([1]);
  const r = rig(async (wav) => { if (fails.has(wav[0]!)) throw new Error('away'); return `w${wav[0]}`; });
  r.held.add(Buffer.from([0])); r.held.add(Buffer.from([1])); r.held.add(Buffer.from([2]));
  assert.equal(r.timers.at(-1)!.ms, againIn(1, PACE.send));
  r.timers.at(-1)!.fn(); await tick();
  assert.deepEqual(r.heard, ['w0']);
  assert.equal(r.held.list.length, 2);
  assert.equal(r.timers.at(-1)!.ms, againIn(1, PACE.send), 'tries restarted after a heard piece');
  r.timers.at(-1)!.fn(); await tick();
  assert.equal(r.timers.at(-1)!.ms, againIn(2, PACE.send));
  fails.clear();
  r.timers.at(-1)!.fn(); await tick();
  assert.deepEqual(r.heard, ['w0', 'w1', 'w2']);
  assert.equal(r.held.list.length, 0);
  const count = r.timers.length;
  await tick();
  assert.equal(r.timers.length, count, 'nothing held, no timer');
});

test('a sent piece goes, the rest stays; a busy post makes the retry wait; dispose cancels the timer', async () => {
  const r = rig(async () => 'x');
  const a = Buffer.from([1]); const b = Buffer.from([2]);
  r.held.add(a); r.held.add(b);
  r.held.sent([a]);
  assert.deepEqual(r.held.list, [b]);
  r.setBusy(true);
  r.timers.at(-1)!.fn(); await tick();
  assert.deepEqual(r.heard, []);
  assert.equal(r.timers.at(-1)!.cancelled, false);
  r.held.sent([b]);
  assert.equal(r.timers.at(-1)!.cancelled, true);
  r.held.add(a);
  r.held.dispose();
  assert.equal(r.timers.at(-1)!.cancelled, true);
  r.held.add(b);
  assert.equal(r.timers.at(-1)!.cancelled, true, 'a disposed list sets no new timer');
});
