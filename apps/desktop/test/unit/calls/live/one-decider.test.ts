// A name said in a group call ("Ben, wann liefern wir?"): the Gate's name rule wakes the named agent.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallVoiceState } from '../../../../src/shared/model/call-live.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';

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

test('another voice engine: the name rule wakes the named agent as before', async (t) => {
  const { s, ben } = await named(VOICE);
  t.after(() => stopGate(s.services));
  assert.equal(ben.length, 1);
});
