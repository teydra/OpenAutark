// 7.1.35: the live voice goes straight to its provider, even if the phone lost the PC that opened it. Taking
// that PC off the list, unlike switching routes, closes the voice too. Exercise the page's actual port and startLive.
// Owns: these assertions. Never: a real microphone, provider or phone.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { CALL_LOST } from '../../../src/shared/voice/conversation-parts.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/leg-peer.ts';
import { realtimeChat, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const CHAT = 'ch_removepc1';
afterEach(() => { stopRealtime(); resetNativePort(); });

function phone(hold?: 'calls.start' | 'calls.voiceOffer') {
  const port = { postMessage() {}, close() {} } as unknown as MessagePort;
  adoptPort(port);
  const send = (data: unknown) => port.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  const remove = (deviceId: string) => send({ t: 'pc.removed', deviceId });
  const ends: Array<string | undefined> = [];
  const mic = { opened: false, stopped: false, kind: 'audio', enabled: true, stop() { this.stopped = true; } };
  const peer = {
    closed: false, close() { this.closed = true; }, iceGatheringState: 'complete', connectionState: 'connected',
    localDescription: { type: 'offer', sdp: 'v=0' }, createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
    createDataChannel: () => ({ readyState: 'open', send() {}, close() {} }), addTrack() {}, getSenders: () => [],
    setLocalDescription: async () => {}, setRemoteDescription: async () => {},
  };
  const asked = Promise.withResolvers<void>(), reply = Promise.withResolvers<void>();
  const deps = {
    call: async (method: string) => {
      if (method === hold) { asked.resolve(); await reply.promise; }
      if (method === 'calls.start') return { callId: 'call_removed', holder: 'dev_ab/device:dev_phone' };
      if (method === 'calls.voiceOffer') return { sdp: 'v=0' };
      throw new Error(`Unexpected: ${method}`);
    },
    mic: async () => { mic.opened = true; return { getAudioTracks: () => [mic], getTracks: () => [mic] }; },
    peer: () => peer, audio: () => ({ pause() {}, play: async () => {} }), meter: () => null,
    calls: () => [], watchCalls: () => () => {}, every: () => () => {}, on: () => () => {},
    now: () => 1, wait: () => new Promise(() => {}),
  } as unknown as MediaLegDeps;
  const start = () => startLive(CHAT, (reason) => { ends.push(reason); }, null, undefined, deps);
  return { send, remove, ends, mic, peer, start, asked: asked.promise, reply: reply.resolve };
}

test('removing the live PC ends the voice at once; a drop or another PC does not', async () => {
  const p = phone();
  await p.start();
  p.send({ t: 'link.state', up: false });
  p.send({ t: 'link.state', up: true, pc: 'PC B' });
  p.remove('dev_a');
  p.remove('dev_phone');
  assert.deepEqual([p.mic.opened, p.mic.stopped, p.peer.closed], [true, false, false]);
  assert.equal(realtimeChat.value, CHAT);
  p.remove('dev_ab');
  p.remove('dev_ab');
  assert.deepEqual([p.mic.stopped, p.peer.closed, realtimeChat.value], [true, true, null]);
  assert.deepEqual(p.ends, [CALL_LOST]);
});

test('removal after End also closes the last silent connection, without another End', async () => {
  const p = phone();
  await p.start();
  stopRealtime();
  assert.equal(p.peer.closed, false);
  p.remove('dev_ab');
  assert.equal(p.peer.closed, true);
  assert.deepEqual(p.ends, []);
});

for (const hold of ['calls.start', 'calls.voiceOffer'] as const) {
  test(`removal during ${hold}: a late answer cannot start or restart the microphone`, async () => {
    const p = phone(hold);
    const started = p.start();
    await p.asked;
    p.remove('dev_ab');
    if (hold === 'calls.voiceOffer') assert.deepEqual([p.mic.stopped, p.peer.closed], [true, true]);
    p.reply();
    await started;
    assert.equal(p.mic.opened, hold === 'calls.voiceOffer');
    assert.equal(realtimeChat.value, null);
    assert.deepEqual(p.ends, [CALL_LOST]);
  });
}
