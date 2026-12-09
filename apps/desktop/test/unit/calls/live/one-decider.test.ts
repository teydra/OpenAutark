// One decider per question in a group call (GLOBAL-CALLS.md "One decider per question"; Sara's group smoke on 0.3.42): with
// the free voice (talker) the voice is the mouth and decides – it answers itself or hands the work on with <main>. The
// Gate's name rule ("Ben, wann liefern wir?") must not also wake the named agent, whose full answer then came beside the
// voice's own and disagreed with it. With another voice engine the name rule wakes the agent as before. And the voice's
// line is labelled with the agent whose row it is, not with the hub's lead.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallVoiceState } from '../../../../src/shared/model/call-live.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';

const TALKER: CallVoiceState = { ...VOICE, engine: 'talker', model: 'talker', transport: 'device-speech' };

async function named(voice: CallVoiceState) {
  const s = liveSetup();
  s.startCall();
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener: (() => { throw new Error('a name asks no model'); }) as unknown as ChatOpener });
  const sink = s.hub.attachVoice('call_1', fakeSession(), voice);
  sink.heard('Ben, wie lange backt der Strudel?', 'person-mic');
  s.timers.advance(2_000);
  await s.flush();
  return { s, ben: s.executor.calls.filter((call) => call.request.agentId === 'ag_ben') };
}

test('free voice: a name said wakes nobody – the voice decides whether it answers itself or hands the work on', async (t) => {
  const { s, ben } = await named(TALKER);
  t.after(() => stopGate(s.services));
  assert.equal(s.hub.state('call_1')?.agents.find((agent) => agent.agentId === 'ag_ben')?.role, 'in', 'he is in the call, the voice can speak as him');
  assert.deepEqual(ben, [], 'no turn of his own beside the voice\'s answer');
});

test('another voice engine: the name rule wakes the named agent as before', async (t) => {
  const { s, ben } = await named(VOICE);
  t.after(() => stopGate(s.services));
  assert.equal(ben.length, 1);
});

test('the free voice\'s line is labelled with the author of its row, not with the hub\'s lead (group call 0.3.42: Nora\'s answer showed as Manager)', () => {
  const s = liveSetup();
  const entry = s.startCall(); // Ava leads
  const sink = s.hub.attachVoice('call_1', fakeSession(), TALKER);
  sink.said('Den Puderzucker streust du erst am Schluss darauf.', { words: 8, by: 'ag_ben' });
  const line = entry.lines.findLast((one) => one.who === 'voice')!;
  assert.deepEqual([line.agentId, line.name], ['ag_ben', 'Ben']);
  assert.equal(entry.state.caption.at(-1)?.from, 'voice:ag_ben');
  assert.equal(entry.state.caption.at(-1)?.name, 'Ben');
});
