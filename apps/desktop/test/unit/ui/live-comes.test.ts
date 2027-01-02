// When the live voice takes over from a meeting's voice conversation (src/ui/chat/call/live-comes.ts), with scripted calls and a
// scripted clock: once the first agent is in, in a gap, and once only for each time the room gets its first agent.
// Owns: these assertions only. Never: a voice or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { AGAIN_MS, LOOK_MS, PATIENCE_MS, watchLiveComes, type LiveComesDeps } from '../../../src/ui/chat/call/live-comes.ts';

type Call = ReturnType<LiveComesDeps['states']>[number];
type Role = Call['agents'][number]['role'];
const room = (...roles: Role[]): Call => ({ callId: 'call_a', conversationId: 'ch_a', state: 'running', agents: roles.map((role, at) => ({ id: `ag_${at}`, role })) as unknown as Call['agents'] });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup(first: Call[], over: Partial<LiveComesDeps> = {}) {
  const calls = signal<Call[]>(first);
  const f = { calls, went: [] as boolean[], answers: [] as boolean[], talks: true, starts: false, ready: true, waits: false /* for a reply */, end: () => undefined as void };
  let clock = 0;
  let tick: (() => void) | undefined;
  f.end = watchLiveComes({
    states: () => calls.value, meeting: () => true, talks: () => f.talks, starts: () => f.starts,
    ready: (_id, patient) => f.ready && !(patient && f.waits),
    go: async (_id, patient) => { f.went.push(patient); return f.answers.shift() ?? true; },
    now: () => clock, every: (_ms, fn) => { tick = fn; return () => { tick = undefined; }; }, ...over,
  });
  /** Time goes on; the watch looks as often as it asked to. */
  const pass = async (ms: number) => { for (let gone = 0; gone < ms; gone += LOOK_MS) { clock += LOOK_MS; tick?.(); await flush(); } };
  return { f, pass, watching: () => tick !== undefined };
}

test('the first agent comes into the meeting this device talks in: the live voice takes over, once', async () => {
  const { f, pass, watching } = setup([room('out')]);
  await pass(LOOK_MS);
  assert.equal(watching(), false, 'nothing is looked at while the room has no agent');
  f.calls.value = [room('in')];
  await pass(LOOK_MS);
  assert.deepEqual(f.went, [true]);
  f.calls.value = [room('in', 'listening')];
  await pass(5_000);
  assert.deepEqual(f.went, [true], 'a second agent changes nothing');
  assert.equal(watching(), false);
  f.end();
});

test('an agent that only listens is enough; a room that had one when this page first saw it is left as it is', async () => {
  const first = setup([room()]);
  first.f.calls.value = [room('listening')];
  await first.pass(LOOK_MS);
  assert.equal(first.f.went.length, 1);
  const old = setup([room('in')]);
  await old.pass(LOOK_MS);
  assert.equal(old.f.went.length, 0);
  first.f.end(); old.f.end();
});

test('a line under way is waited for; a reply that never comes only for a while', async () => {
  const { f, pass } = setup([room()]);
  f.ready = false;
  f.calls.value = [room('in')];
  await pass(PATIENCE_MS * 2);
  assert.deepEqual(f.went, [], 'somebody still talks');
  f.ready = true;
  await pass(LOOK_MS);
  assert.deepEqual(f.went, [false]);
  f.end();
  const reply = setup([room()]);
  reply.f.waits = true;
  reply.f.calls.value = [room('in')];
  await reply.pass(PATIENCE_MS - LOOK_MS);
  assert.deepEqual(reply.f.went, []);
  await reply.pass(LOOK_MS);
  assert.deepEqual(reply.f.went, [false]);
  reply.f.end();
});

test('"not now" is asked again after a rest, not with every look', async () => {
  const { f, pass } = setup([room()]);
  f.answers.push(false);
  f.calls.value = [room('in')];
  await pass(AGAIN_MS);
  assert.equal(f.went.length, 1);
  await pass(LOOK_MS * 2);
  assert.equal(f.went.length, 2);
  f.end();
});

test('nothing takes over when the agent left again, the call ended, or this device does not talk there – a start under way is waited for', async () => {
  for (const change of ['left', 'ended', 'silent'] as const) {
    const { f, pass, watching } = setup([room()]);
    f.ready = false;
    f.calls.value = [room('in')];
    await pass(LOOK_MS);
    if (change === 'left') f.calls.value = [room('out')];
    if (change === 'ended') f.calls.value = [];
    if (change === 'silent') f.talks = false;
    f.ready = true;
    await pass(LOOK_MS);
    assert.deepEqual([f.went.length, watching()], [0, false], change);
    f.end();
  }
  const { f, pass } = setup([room()]);
  f.talks = false; f.starts = true;
  f.calls.value = [room('in')];
  await pass(LOOK_MS * 3);
  assert.equal(f.went.length, 0);
  f.talks = true; f.starts = false;
  await pass(LOOK_MS);
  assert.equal(f.went.length, 1);
  f.end();
});

test('a live voice that left by itself is not called back by the agent that stayed; one that comes into the empty room again is a new reason', async () => {
  const { f, pass } = setup([room()]);
  f.calls.value = [room('in')];
  await pass(LOOK_MS);
  f.calls.value = [room('listening')];
  await pass(5_000);
  assert.equal(f.went.length, 1);
  f.calls.value = [room('out')];
  f.calls.value = [room('in')];
  await pass(LOOK_MS);
  assert.equal(f.went.length, 2);
  f.end();
});

test('a chat that is no meeting keeps its voice', async () => {
  const { f, pass } = setup([room()], { meeting: () => false });
  f.calls.value = [room('in')];
  await pass(LOOK_MS);
  assert.equal(f.went.length, 0);
  f.end();
});
