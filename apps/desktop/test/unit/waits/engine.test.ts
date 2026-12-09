// The one wait engine (waits/engine.ts): met early, not in time with how long, stopped by the call's signal, a read that
// timed out read again, and a listening probe.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitLine, waitUntil } from '../../../src/runtime/waits/engine.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const BOUNDED = { timeout: 10_000 };

test('met early: answers the moment the probe sees it, with how long it took', BOUNDED, async () => {
  let looks = 0;
  const waited = await waitUntil({ everyMs: 10, check: async () => (++looks < 3 ? undefined : 'there') }, { timeoutMs: 5_000 });
  assert.deepEqual([waited.met, waited.seen, looks], [true, 'there', 3]);
  assert.ok(waited.afterMs < 2_000, `${waited.afterMs}`);
  assert.match(waitLine(waited), /^Waited \d+(\.\d)? s: it came – there\.$/);
  assert.match(waitLine({ met: true, afterMs: 2_300, seen: '\nblock' }), /^Waited 2\.3 s: it came\.\nblock$/);
});

test('not in time: met false after about timeoutMs, also when a read never returns', BOUNDED, async () => {
  const waited = await waitUntil({ everyMs: 20, check: async () => undefined }, { timeoutMs: 150 });
  assert.equal(waited.met, false);
  assert.ok(waited.afterMs >= 140 && waited.afterMs < 2_000, `${waited.afterMs}`);
  assert.equal(waitLine({ met: false, afterMs: 15_000 }), 'Waited 15 s: it did not come in time.');
  assert.equal((await waitUntil({ everyMs: 20, check: () => new Promise(() => {}) }, { timeoutMs: 100 })).met, false);
});

test('without a probe it just waits that long', BOUNDED, async () => {
  const waited = await waitUntil(undefined, { timeoutMs: 100 });
  assert.equal(waited.met, true);
  assert.ok(waited.afterMs >= 90, `${waited.afterMs}`);
});

test('stopped by the signal: throws its reason, while reading and while just waiting', BOUNDED, async () => {
  for (const probe of [{ everyMs: 10, check: async () => undefined }, undefined]) {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new WorkforceError('cancelled', 'Stopped.')), 50);
    await assert.rejects(waitUntil(probe, { timeoutMs: 5_000, signal: stop.signal }), /Stopped|abort/i);
  }
});

test('a read that timed out is read again; another error ends the wait', BOUNDED, async () => {
  let looks = 0;
  const waited = await waitUntil({ everyMs: 5, check: async () => { if (++looks === 1) throw new WorkforceError('timeout', 'slow'); return ''; } }, { timeoutMs: 2_000 });
  assert.deepEqual([waited.met, looks, 'seen' in waited], [true, 2, false]);
  await assert.rejects(waitUntil({ everyMs: 5, check: async () => { throw new WorkforceError('unavailable', 'no screen'); } }, { timeoutMs: 2_000 }), /no screen/);
});

test('a listening probe: asked once with the time it has, and again only after a whole bounded listen', BOUNDED, async () => {
  const asked: number[] = [];
  const heard = await waitUntil({ until: async (_signal, ms) => { asked.push(ms); return 'a line'; } }, { timeoutMs: 3_000 });
  assert.deepEqual([heard.seen, asked.length], ['a line', 1]);
  assert.ok(asked[0]! > 2_900);
  let listens = 0;
  const listen = (signal: AbortSignal) => new Promise<string | undefined>((resolve) => { listens++; signal.addEventListener('abort', () => resolve(undefined), { once: true }); });
  assert.equal((await waitUntil({ until: listen, maxMs: 60 }, { timeoutMs: 150 })).met, false);
  assert.ok(listens >= 2 && listens <= 3, `${listens}`);
  let gaveUp = 0;
  assert.equal((await waitUntil({ maxMs: 5_000, until: async () => { gaveUp++; return undefined; } }, { timeoutMs: 8_000 })).met, false);
  assert.equal(gaveUp, 1, 'one that gives up at once is not asked in a loop');
});

test('an answer after the deadline is too late: a listener that says yes at 200 ms of a 100 ms wait did not make it', BOUNDED, async () => {
  let at = 0; // fake clock (Felix's case): the listener answers when the clock stands at 200 ms
  const clock = { now: () => at, sleep: async () => {}, deadline: () => new AbortController().signal };
  const waited = await waitUntil({ until: async () => { at = 200; return 'a line'; } }, { timeoutMs: 100, clock });
  assert.deepEqual([waited.met, 'seen' in waited], [false, false]);
  // and with the real clock: told at the deadline by the wait's one signal, a listener that still answers 30 ms later is late
  const told: boolean[] = [];
  const late = (signal: AbortSignal) => new Promise<string | undefined>((resolve) => signal.addEventListener('abort', () => { told.push(signal.aborted); setTimeout(() => resolve('late'), 30); }, { once: true }));
  const started = Date.now();
  assert.equal((await waitUntil({ until: late }, { timeoutMs: 100 })).met, false);
  assert.deepEqual(told, [true]);
  assert.ok(Date.now() - started < 1_000, `${Date.now() - started}`);
});
