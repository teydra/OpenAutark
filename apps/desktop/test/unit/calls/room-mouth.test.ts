// A delayed device offer and an engine that answers even after cancellation. Real live hub and VoiceCalls.
// Owns: Leave while opening an agent's own mouth. Never: a real room, account or audio leg.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StopSignal } from '../../../src/shared/flow/pending.ts';
import { MOUTH, type LiveVoiceEngine } from '../../../src/shared/model/call-live.ts';
import type { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { fakeConnect } from './fake-socket.ts';
import { fakeSession, liveSetup } from './live-fixture.ts';
import { plan } from './voices-fixture.ts';

const id = 'call_1', ben = 'ag_ben', leg = 'pc';

async function room() {
  const s = liveSetup();
  Object.assign(s.services, {
    settings: { get: () => ({ profile: { name: 'Test' }, voice: { realtime: 'off', vocabulary: [] }, calls: {} }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  s.db.run(`UPDATE conversations SET settings = json_set(settings, '$.room', json('true'), '$.roomEntry', 'open') WHERE id = ?`, [s.call]);
  Object.assign(s.log, {
    running: () => [{ callId: id, conversationId: s.call }],
    holder: () => leg, who: (key: string) => key,
  });
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const sessions: ReturnType<typeof fakeSession>[] = [];
  let opening: StopSignal | undefined;
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, _events, media, signal) => {
    const session = fakeSession();
    sessions.push(session);
    if (media.offer === 'slow') { opening = signal; await wait; }
    return { session, answer: 'v=0 answer' };
  } });
  const voice = new VoiceCalls({
    services: () => s.services, log: s.log as unknown as CallLog, hub: () => s.hub, timers: s.timers,
    fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine,
  });
  const controls: unknown[] = [];
  s.services.bus.on('calls.voiceControl', ({ event }) => controls.push(event));
  const entry = s.startCall(id);
  const join = () => s.hub.setRole(id, ben, 'in', 'person');
  const leave = () => s.hub.setRole(id, ben, 'out', `agent:${ben}`);
  const mouth = (offer: string) => voice.connect(id, leg, offer, { agentId: ben });
  join();
  await voice.connect(id, leg, 'shared');
  return { voice, entry, hub: s.hub, join, leave, mouth, release, sessions, controls, aborted: () => opening?.aborted };
}

test('Leave cancels a pending mouth immediately; a late answer cannot replace a new seat', async (t) => {
  const w = await room();
  t.after(() => w.voice.stop());
  const shared = w.voice.sessionOf(id);
  const old = w.mouth('slow');
  assert.equal(w.aborted(), false);
  w.leave();
  assert.equal(w.aborted(), true);
  assert.deepEqual(w.controls, [{ type: MOUTH, agentId: ben, open: false }]);
  assert.equal(w.entry.voices.has(ben), false);
  await assert.rejects(w.mouth('late offer'), /needs approval/, 'the preflight admission check already sees the departure');
  assert.equal(w.sessions.length, 2, 'a stale offer did not open an engine');
  w.join();
  await w.mouth('new seat');
  const current = w.voice.sessionOf(id, ben);
  assert.ok(current);
  w.release();
  await assert.rejects(old);
  assert.deepEqual(w.sessions[1].said, ['close']);
  assert.equal(w.voice.sessionOf(id, ben), current);
  assert.equal(w.entry.voices.get(ben), current);
  assert.equal(w.voice.sessionOf(id), shared);
  assert.equal(w.controls.length, 1, 'no late close for the new seat');
});

test('attachment rechecks the seat even before the hub delivers the change', async (t) => {
  const w = await room();
  t.after(() => w.voice.stop());
  w.hub.onChange = () => () => {}; // hold back the roster notification
  const old = w.mouth('slow');
  w.leave();
  assert.equal(w.aborted(), false);
  w.release();
  await assert.rejects(old, /no longer in the call/);
  assert.deepEqual(w.sessions[1].said, ['close']);
  assert.equal(w.entry.voices.has(ben), false);
  assert.equal(w.voice.sessionOf(id, ben), undefined);
  assert.ok(w.voice.sessionOf(id));
});
