// A named question reaches the Gate through the chat row before the free voice answers it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { CallTalker } from '../../../../src/runtime/calls/talker.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { liveSetup } from '../live-fixture.ts';
import { fakeVoice } from '../voice-fake.ts';

test('no voice attached: the floor picks Ben and the talker answers without waking a second turn', async (t) => {
  const s = liveSetup();
  const voice = fakeVoice(() => '<as name="Ava">Am Freitag.');
  const talker = new CallTalker({ services: () => s.services, voice: voice.opener, calls: Object.assign(s.log, { join: () => {} }) });
  const luna = fakeVoice(() => '{"live":true,"bids":[]}');
  wireGate(s.services, { log: s.log, talker } as unknown as CallParts, { opener: luna.opener });
  t.after(() => { stopGate(s.services); talker.stop(); s.live.stop(); });
  const entry = s.startCall();
  talker.heard(s.chats.send({
    conversationId: s.call, body: 'Ben, wann liefern wir?', authorId: 'human', authorKind: 'human', silent: true,
    speech: { source: 'endpoint', live: true }, meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } },
  }));
  await s.flush();
  assert.equal(entry.state.voice, undefined);
  const spoken = s.chats.messages(s.call, { limit: 10 }).filter((line) => line.meta.call?.voice === 'talker');
  assert.deepEqual(spoken.map((line) => line.authorId), ['ag_ben']);
  assert.deepEqual(s.executor.calls.map((turn) => turn.request.agentId), [], 'no full turn beside the spoken answer');
});
