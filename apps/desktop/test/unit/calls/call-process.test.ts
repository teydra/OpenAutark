// 7.1.25: the same phone can reconnect with its call still running, or after Android killed the whole app.
// The real PhoneLinks, RPC server, CallLog and synced rows of two-pcs.ts; only the network and time are played.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legOf, relinkLegs } from '../../../src/runtime/calls/call-members.ts';
import { world } from './two-pcs.ts';

const first = '6eced090-97db-4c69-8e61-6688947a5778';
const fresh = 'ecd8d2c2-aa97-4aeb-97ed-f694d16a1e8e';

async function silent(t: { after(fn: () => void): void }) {
  const p = await world({ run: first });
  t.after(p.stop);
  const { callId } = await p.phone.call('calls.start', { conversationId: p.chat.id, stay: 'first' });
  assert.deepEqual(p.running(p.a), [callId]);
  return { ...p, callId };
}

test('a silent call survives a redial from the same phone process, even with its page on another PC', async (t) => {
  const p = await silent(t);
  await p.phone.break(p.a);
  await p.time.to(5);
  await p.phone.open(p.a, first);
  assert.equal(p.phone.page, p.b);
  await p.time.to(35);
  assert.deepEqual(p.running(p.a), [p.callId]);
  await p.phone.break(p.a);
  await p.time.to(66);
  assert.deepEqual(p.running(p.a), []);
});

test('the restarted service cannot keep a dead call alive by linking again in the grace', async (t) => {
  const p = await silent(t);
  await p.phone.break(p.a);
  await p.time.to(5);
  await p.phone.open(p.a, fresh);
  await p.time.to(20);
  await p.phone.break(p.a);
  await p.phone.open(p.a, fresh);
  await p.time.to(29);
  assert.deepEqual(p.running(p.a), [p.callId]);
  await p.time.to(31);
  assert.deepEqual(p.running(p.a), []);
  assert.deepEqual(p.running(p.b), []);
  assert.equal(p.record(p.a, p.callId).lost, true);
});

test('a restart on an overlapping channel of the same RPC connection starts the grace only once', async (t) => {
  const p = await silent(t);
  await p.phone.open(p.a, fresh);
  await p.time.to(17);
  await p.phone.open(p.a, fresh);
  await p.time.to(29);
  assert.deepEqual(p.running(p.a), [p.callId]);
  await p.time.to(31);
  assert.deepEqual(p.running(p.a), []);
});

test('a late marker from an older channel cannot undo the silent redial of a running call', async (t) => {
  const p = await silent(t);
  const old = await p.phone.open(p.a);
  const current = await p.phone.open(p.a, first);
  old.fromPhone({ t: 'callRun', run: fresh });
  current.fromPhone({ t: 'callRun', run: fresh }); // only the first marker of a channel counts
  await p.time.to(31);
  assert.deepEqual(p.running(p.a), [p.callId]);
});

test('the new process can explicitly join again; neither the old grace nor its own next redial ends that stay', async (t) => {
  const p = await silent(t);
  await p.phone.break(p.b);
  await p.phone.break(p.a);
  await p.time.to(5);
  await p.phone.open(p.a, fresh);
  const { callId } = await p.phone.call('calls.start', { conversationId: p.chat.id, stay: 'next' });
  assert.equal(callId, p.callId);
  await p.time.to(31);
  assert.deepEqual(p.running(p.a), [callId]);
  await p.phone.break(p.a);
  await p.phone.open(p.a, fresh);
  await p.time.to(62);
  assert.deepEqual(p.running(p.a), [callId]);
});

test('a holder who left while others stayed cannot leave again on a service restart', () => {
  const { signal } = new AbortController();
  relinkLegs([], signal, first);
  const holder = legOf({ key: 'phone', name: 'Phone', personId: 'one' }, signal,
    () => assert.fail('already left'), { set: () => assert.fail('no second grace'), clear: () => {} });
  holder.off(); // holderOut: its place stays in the map until the others leave too
  relinkLegs([holder], signal, fresh);
});
