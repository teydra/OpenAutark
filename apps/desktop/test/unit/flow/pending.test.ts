// The one request/answer block (shared/flow/pending.ts, Einfach-Runde 2 point 28): a request ends exactly once – answered,
// refused, at its deadline, by its caller's stop or by close() – and a late answer finds nothing. Manual timers.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingCalls } from '../../../src/shared/flow/pending.ts';

function manualTimers() {
  let next = 0;
  const due = new Map<number, () => void>();
  return {
    timers: { set: (run: () => void) => { const id = ++next; due.set(id, run); return id; }, clear: (handle: unknown) => { due.delete(handle as number); } },
    fire: () => { const runs = [...due.values()]; due.clear(); for (const run of runs) run(); },
    count: () => due.size,
  };
}

test('ids count up, an answer ends its request once, a late answer is dropped and told', async () => {
  const sent: Array<string | number> = [];
  const late: Array<string | number> = [];
  const calls = pendingCalls<string>({ lateAnswer: (id) => late.push(id) });
  const first = calls.call<string>((id) => sent.push(id), { meta: 'a' });
  const second = calls.call<string>((id) => sent.push(id), { meta: 'b' });
  assert.deepEqual(sent, [1, 2]);
  assert.equal(calls.metaOf(2), 'b');
  assert.equal(calls.answer(2, 'two'), true);
  assert.equal(await second, 'two');
  assert.equal(calls.answer(2, 'again'), false, 'answered once');
  assert.deepEqual(late, [2]);
  calls.refuse(1, new Error('no'));
  await assert.rejects(first, /no/);
  assert.equal(calls.size, 0);
});

test('a deadline rejects with the channel\'s error, clears nothing else, and `expired` hears it after the reject', async () => {
  const t = manualTimers();
  const order: string[] = [];
  const calls = pendingCalls<string>({
    timers: t.timers, deadline: 1000,
    timeout: (meta, ms) => new Error(`${meta} after ${ms}`),
    expired: (_id, meta) => order.push(`expired ${meta} (${calls.waiting().map((w) => w.meta).join(',')} left)`),
  });
  const slow = calls.call((_id) => {}, { meta: 'tree' });
  const none = calls.call((_id) => {}, { meta: 'forever', deadline: 0 });
  assert.equal(t.count(), 1, 'deadline 0: no timer');
  slow.catch((error: Error) => order.push(error.message));
  t.fire();
  await assert.rejects(slow, /tree after 1000/);
  assert.deepEqual(order, ['expired tree (forever left)', 'tree after 1000']);
  calls.close(new Error('closed'));
  await assert.rejects(none, /closed/);
});

test('a stop ends the request with the channel\'s error and its wire step only when it was sent; a send that throws ends it at once', async () => {
  const t = manualTimers();
  const cancels: Array<[unknown, boolean]> = [];
  const calls = pendingCalls<string>({ timers: t.timers, deadline: 5000 });
  const stop = new AbortController();
  const running = calls.call((_id) => {}, { meta: 'x', signal: stop.signal, stopped: (id, _meta, sent) => { cancels.push([id, sent]); return new Error('cancelled'); } });
  stop.abort();
  await assert.rejects(running, /cancelled/);
  assert.equal(t.count(), 0, 'its timer is gone');
  await assert.rejects(calls.call((_id) => {}, { meta: 'y', signal: stop.signal, stopped: (id, _meta, sent) => { cancels.push([id, sent]); return new Error('cancelled'); } }), /cancelled/);
  assert.deepEqual(cancels, [[1, true], [2, false]], 'a stopped caller that never sent sends no cancel');
  await assert.rejects(calls.call(() => { throw new Error('pipe closed'); }, { meta: 'z' }), /pipe closed/);
  assert.equal(calls.size, 0);
  assert.equal(t.count(), 0);
});

test('close ends every waiting request (per meta, or only some), and settled hears each end', async () => {
  const ended: string[] = [];
  const calls = pendingCalls<{ device: string }>({ settled: (meta) => ended.push(meta.device) });
  const a = calls.call((_id) => {}, { meta: { device: 'phone-a' }, id: 'pu_1' });
  const b = calls.call((_id) => {}, { meta: { device: 'phone-b' }, id: 'pu_2' });
  await assert.rejects(calls.call((_id) => {}, { meta: { device: 'phone-a' }, id: 'pu_1' }), /already waits/);
  calls.close((meta) => new Error(`${meta.device} offline`), (meta) => meta.device === 'phone-a');
  await assert.rejects(a, /phone-a offline/);
  assert.equal(calls.size, 1);
  calls.close(new Error('shutdown'));
  await assert.rejects(b, /shutdown/);
  assert.deepEqual(ended, ['phone-a', 'phone-b']);
});
