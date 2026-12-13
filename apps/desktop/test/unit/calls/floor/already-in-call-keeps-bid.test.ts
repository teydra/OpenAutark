// The listener pass can bid for an agent who joined before the question.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';
import { fakeVoice } from '../voice-fake.ts';

test('Ben is already in the call: his bid waits while Ava speaks and gets the next turn', async (t) => {
  const s = liveSetup();
  const entry = s.startCall();
  s.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  const luna = fakeVoice((input) => JSON.stringify({
    live: true, bids: input.includes('The person now says') ? [{ agentId: 'Ben', about: 'the delivery date' }] : [],
  }));
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener: luna.opener });
  t.after(() => { stopGate(s.services); s.live.stop(); });
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Wann liefern wir?', 'person-mic');
  sink.answerStarted();
  await s.flush();
  assert.deepEqual(entry.state.floor?.queue.map((bid) => bid.agentId), ['ag_ben']);
  sink.answerDone();
  await s.flush();
  assert.equal(entry.state.floor?.next?.agentId, 'ag_ben');
  assert.equal(entry.state.floor?.next?.why, 'bid');
  assert.deepEqual(entry.state.floor?.queue, []);
});
