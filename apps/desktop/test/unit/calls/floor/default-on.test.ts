// The meeting floor is on by default (0.3.55; F3 on 0.3.53: 0 of 119 cut voices were another agent's). One home for the
// default: FLOOR_SETTINGS_DEFAULT, read by the floor's mode (live-wiring.ts) and by Settings (call-keys.ts). A profile that set
// calls.floor.mode keeps it; a call with one agent has no floor and no Luna ask; a gate with no model to ask (none usable, or
// paid use off) lets the call's floor go – today's floor-off call, one log line for the call, no ask after it.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { WorkforceError } from '../../../../src/shared/errors.ts';
import { FLOOR_SETTINGS_DEFAULT } from '../../../../src/shared/model/call-floor.ts';
import type { CallRecord } from '../../../../src/shared/model/call.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';

type Calls = { floor?: { mode?: 'on' | 'off' } } | undefined;

/** A group call (Ava lead, Ben listening) with a wired Gate; `calls` is the profile's calls section as it is stored. */
function groupCall(calls: Calls, say: (input: string) => Promise<{ text: string }>) {
  const s = liveSetup();
  s.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, ...(calls ? { calls } : {}) }) } as unknown as RuntimeServices['settings'];
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const note = (message: string, data?: Record<string, unknown>) => { lines.push({ message, ...(data ? { data } : {}) }); };
  s.services.log = { info: note, warn: note, error: note, debug: () => undefined } as unknown as RuntimeServices['log'];
  let asks = 0;
  const opener = (() => ({ open: () => {}, close: () => {}, say: async ({ input }: { input: string }) => { asks += 1; return say(input); } })) as unknown as ChatOpener;
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener });
  const entry = s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const role = (agentId: string) => entry.state.agents.find((agent) => agent.agentId === agentId)?.role;
  return { s, entry, sink, lines, asks: () => asks, role };
}

const quiet = async () => ({ text: '{"live":true,"bids":[]}' });

test('default on: a profile with no calls section has a floor in a group call; the default has one home', async (t) => {
  assert.equal(FLOOR_SETTINGS_DEFAULT.mode, 'on');
  const c = groupCall(undefined, quiet);
  t.after(() => stopGate(c.s.services));
  assert.ok(c.entry.state.floor, 'Ava and Ben: the call has its floor');
  const empty = groupCall({}, quiet);
  t.after(() => stopGate(empty.s.services));
  assert.ok(empty.entry.state.floor, 'a calls section without floor reads as the default');
});

test('a profile that set the mode keeps it: off has no floor, on has one', async (t) => {
  const off = groupCall({ floor: { mode: 'off' } }, quiet);
  t.after(() => stopGate(off.s.services));
  assert.equal(off.entry.state.floor, undefined);
  const on = groupCall({ floor: { mode: 'on' } }, quiet);
  t.after(() => stopGate(on.s.services));
  assert.ok(on.entry.state.floor);
});

test('one agent: with the default on there is no floor, no floor input and no Luna ask – a sentence and an answer pass as before', async (t) => {
  const s = liveSetup();
  s.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as RuntimeServices['settings'];
  let asks = 0;
  const opener = (() => ({ open: () => {}, close: () => {}, say: async () => { asks += 1; return { text: '{"live":true,"bids":[]}' }; } })) as unknown as ChatOpener;
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener });
  const now = s.clock.now();
  s.log.records.set('call_1', { id: 'call_1', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: 'ag_ava', answeredAt: now, until: now + 45_000 } } as unknown as CallRecord);
  s.log.start(s.work, 'call_1'); // the chat `work` has Ava only
  t.after(() => stopGate(s.services));
  const entry = s.hub.entry('call_1')!;
  let inputs = 0;
  const floor = s.hub.floor!;
  const input = floor.input.bind(floor);
  floor.input = (...args) => { inputs += 1; input(...args); };
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Wann liefern wir?', 'person-mic');
  await s.flush();
  sink.answerStarted();
  sink.said('Am Freitag.', { words: 2 });
  sink.answerDone();
  await s.flush();
  assert.equal(entry.state.floor, undefined);
  assert.deepEqual([inputs, asks, entry.state.voice?.mode], [0, 0, 'live']);
});

test('the gate has no model (unavailable, paid use off): the call lets its floor go, says so once, asks no more, keeps the voice and still brings in a named agent', async (t) => {
  const c = groupCall(undefined, async () => { throw new WorkforceError('unavailable', 'Paid use is off.', { details: { reason: 'paid_fallback_off' } }); });
  t.after(() => stopGate(c.s.services));
  assert.ok(c.entry.state.floor);
  const seq = c.entry.state.seq;
  c.sink.heard('Wann liefern wir?', 'person-mic');
  await c.s.flush();
  assert.equal(c.asks(), 1);
  assert.equal(c.entry.state.floor, undefined, 'today\'s floor-off call');
  assert.ok(c.entry.state.seq > seq, 'the screens get the state');
  assert.equal(c.entry.state.voice?.mode, 'live', 'the lead keeps speaking');
  c.sink.answerStarted();
  c.sink.said('Am Freitag.', { words: 2 });
  c.sink.answerDone();
  c.sink.heard('Und der Server?', 'person-mic');
  await c.s.flush();
  assert.equal(c.asks(), 1, 'no ask after the first failure');
  assert.equal(c.lines.filter((line) => line.message.startsWith('gate: no model')).length, 1, 'one line for the call');
  assert.equal(c.lines.filter((line) => line.message === 'gate: luna failed').length, 0, 'not one per ask');
  c.sink.heard('Ben, kannst du helfen?', 'person-mic');
  await c.s.flush();
  assert.equal(c.role('ag_ben'), 'in', 'a name said still brings its agent in');
});

test('a failed ask that is not "no model" keeps the floor and is logged as before', async (t) => {
  const c = groupCall(undefined, async () => { throw new Error('boom'); });
  t.after(() => stopGate(c.s.services));
  c.sink.heard('Wann liefern wir?', 'person-mic');
  await c.s.flush();
  assert.ok(c.entry.state.floor);
  assert.equal(c.lines.filter((line) => line.message === 'gate: luna failed').length, 1);
});

test('no model fits the gate (unavailable, setup): the call lets its floor go once', async (t) => {
  const c = groupCall(undefined, async () => { throw new WorkforceError('unavailable', 'No connected model is suitable.', { details: { setup: true } }); });
  t.after(() => stopGate(c.s.services));
  c.sink.heard('Wann liefern wir?', 'person-mic');
  await c.s.flush();
  assert.equal(c.entry.state.floor, undefined);
  assert.equal(c.lines.filter((line) => line.message.startsWith('gate: no model')).length, 1);
});

test('a plain "unavailable" (a provider blip) keeps the floor, logs the failed ask and asks again next time', async (t) => {
  const c = groupCall(undefined, async () => { throw new WorkforceError('unavailable', 'Claude Code stopped unexpectedly.'); });
  t.after(() => stopGate(c.s.services));
  c.sink.heard('Wann liefern wir?', 'person-mic');
  await c.s.flush();
  assert.ok(c.entry.state.floor, 'the floor stays');
  assert.equal(c.lines.filter((line) => line.message.startsWith('gate: no model')).length, 0);
  assert.equal(c.lines.filter((line) => line.message === 'gate: luna failed').length, 1);
  c.sink.heard('Und der Server?', 'person-mic');
  await c.s.flush();
  assert.equal(c.asks(), 2, 'the next moment asks again');
});
