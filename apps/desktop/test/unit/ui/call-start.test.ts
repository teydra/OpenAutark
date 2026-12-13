// Calls v3 / 3.1.182 (src/ui/chat/call/call-start.ts), with scripted voices: Join is the one way in – a join that holds the
// call (the person's own call came here) starts like any call – the live voice stays live –, a microphone that fails on this
// device never ends the call, and a join leaves again only when it joined beside a holder.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinCall, startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { LiveFailed, startLive } from '../../../src/ui/chat/call/realtime-call.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { MicrophoneFailure } from '../../../src/ui/lib/microphone.ts';
import { TAKEN_OVER } from '../../../src/shared/model/call.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';

function deps(over: Partial<TalkDeps> = {}, started: { joined?: true; voice?: { engine: string; transport: string; offer: { id: string } } } = {}) {
  const done: string[] = [];
  const all: TalkDeps = {
    call: (async (method: string, params: Record<string, unknown>) => {
      done.push(`${method}${params.takeover ? ' takeover' : ''}${params.join ? ' join' : ''}`);
      return { callId: 'call_x', holder: 'device:pc', ...started };
    }) as TalkDeps['call'],
    prepare: () => { done.push('output'); return null; },
    discard: () => undefined,
    engine: async () => ({ engine: 'codex-live' }),
    live: async (_conversationId, _onEnd, _output, target) => { assert.ok(typeof target === 'object'); done.push(`live ${target.callId}`); },
    realtime: async (_conversationId, _onEnd, _output, target) => { assert.ok(typeof target === 'object'); done.push(`realtime ${target.callId}`); },
    realtimeOn: () => true,
    voice: async (_conversationId, answerId, attached) => { assert.equal(answerId, undefined); done.push(`voice ${attached?.callId}`); return true; },
    miss: (_conversationId, miss, callId) => { done.push(`miss ${miss.why} ${callId}`); },
    error: () => undefined,
    move: async () => true,
    pause: async () => undefined,
    ...over,
  };
  return { done, all };
}

const noMic: TalkDeps['live'] = async (_chat, _end, _output, target) => {
  assert.ok(typeof target === 'object');
  throw new LiveFailed('No microphone found.', target);
};
const CODEX_LIVE = { engine: 'codex-live', transport: 'webrtc', offer: { id: 'codex-live' } };
const REALTIME = { engine: 'gpt-realtime', transport: 'socket', offer: { id: 'gpt-realtime' } };

test('3.1.182: the person joins their own call on this device – the audio output is made in the tap, then it starts like any call, the live voice stays', async () => {
  const { done, all } = deps({}, { voice: CODEX_LIVE });
  await joinCall('ch_a', 'call_x', all);
  assert.deepEqual(done, ['output', 'calls.start', 'live call_x'], 'one plain calls.start: no takeover or join flag');
});

test('joining with a realtime voice takes the same call', async () => {
  const { done, all } = deps({ engine: async () => null }, { voice: REALTIME });
  await joinCall('ch_a', 'call_x', all);
  assert.deepEqual(done, ['output', 'calls.start', 'realtime call_x']);
});

test('a late realtime join refused after takeover does not request another microphone or start fallback', async () => {
  const { done, all } = deps({
    engine: async () => null,
    realtime: async () => { throw new RpcError({ code: 'conflict', message: TAKEN_OVER }); },
  }, { voice: REALTIME });
  await joinCall('ch_a', 'call_x', all);
  assert.deepEqual(done, ['output', 'calls.start']);
});

for (const chat of ['ch_room', 'ch_direct']) {
  test(`${chat}: missing input falls back on the same call, denied or busy input reaches the caller`, async () => {
    const live = deps({ live: noMic }, { voice: CODEX_LIVE });
    await joinCall(chat, 'call_x', live.all);
    assert.deepEqual(live.done, ['output', 'calls.start', 'miss No microphone found. call_x', 'voice call_x']);
    const realtime = deps({ engine: async () => null, realtime: async () => { throw new Error('No microphone found.'); } }, { voice: REALTIME });
    await joinCall(chat, 'call_x', realtime.all);
    assert.deepEqual(realtime.done, ['output', 'calls.start', 'voice call_x']);

    for (const name of ['NotAllowedError', 'NotReadableError']) {
      const cause = new DOMException('Cannot open input', name);
      const fail = async () => { throw new MicrophoneFailure(cause); };
      for (const path of [deps({ live: fail }, { voice: CODEX_LIVE }), deps({ engine: async () => null, realtime: fail }, { voice: REALTIME })]) {
        await assert.rejects(joinCall(chat, 'call_x', path.all), (error) => error === cause);
        assert.deepEqual(path.done, ['output', 'calls.start']);
      }
    }
  });
}

test('a join the runtime refuses starts nothing', async () => {
  const { done, all } = deps({ call: (async () => { throw new Error('The call already ended.'); }) as TalkDeps['call'] });
  await assert.rejects(joinCall('ch_a', 'call_x', all), /already ended/);
  assert.deepEqual(done, ['output']);
});

test('join: a device that cannot talk leaves again – never one that holds the call', async () => {
  const cannot: TalkDeps['voice'] = async () => false;
  const beside = deps({ voice: cannot }, { joined: true });
  await joinCall('ch_a', 'call_x', beside.all);
  assert.deepEqual(beside.done, ['output', 'calls.start', 'calls.end']);
  const holder = deps({ voice: cannot });
  await joinCall('ch_a', 'call_x', holder.all);
  assert.deepEqual(holder.done, ['output', 'calls.start']);
});

// A group call with several agents: the device has no rule of its own – it follows what the runtime answers to calls.start.

test('join in a group: the runtime names ChatGPT Live and this device holds the audio → the live leg, not the voice conversation', async () => {
  const live = deps({}, { voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', live.all);
  assert.deepEqual(live.done, ['output', 'calls.start', 'live call_x']);
});

test('join in a group: beside another device\'s voice, or with the free voice named, it stays in the voice conversation', async () => {
  const beside = deps({}, { joined: true, voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', beside.all);
  assert.deepEqual(beside.done, ['output', 'calls.start', 'voice call_x']);
  const free = deps({}, { voice: { engine: 'talker', transport: 'device-speech', offer: { id: 'talker' } } });
  await joinCall('ch_group_of_five', 'call_x', free.all);
  assert.deepEqual(free.done, ['output', 'calls.start', 'voice call_x']);
});

test('join in a group: a live leg that cannot connect says why and falls to the voice conversation, never silently', async () => {
  const miss = deps({ live: async () => { throw new Error('Voice offline'); } }, { voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', miss.all);
  assert.deepEqual(miss.done, ['output', 'calls.start', 'miss Voice offline call_x', 'voice call_x']);
});

test('a live start without an ID releases only its own new call when final fallback fails', async () => {
  for (const opened of [true, undefined] as const) {
    for (const result of [false, 'reject', true] as const) {
      const started = { callId: 'call_x', holder: '/device:pc', opened };
      const requests: unknown[] = [];
      const call = (async (method: string, params: unknown) => { requests.push([method, params]); return started; }) as TalkDeps['call'];
      const unexpected = () => assert.fail('No media leg without a microphone');
      const media: MediaLegDeps = {
        call, mic: async () => null, on: unexpected, peer: unexpected, audio: unexpected, meter: unexpected,
        calls: unexpected, watchCalls: unexpected, now: unexpected, every: unexpected, wait: unexpected,
      };
      const { all } = deps({
        call,
        live: (chat, end, output, target) => startLive(chat, end, output, target, media),
        voice: async (_chat, answerId, attachment) => {
          assert.equal(answerId, undefined);
          assert.equal(attachment, started);
          if (result === 'reject') throw new Error('Fallback failed');
          return result;
        },
      });
      const starting = startCall('ch_a', undefined, all);
      if (result === 'reject') await assert.rejects(starting, /Fallback failed/);
      else await starting;
      assert.deepEqual(requests, [['calls.start', { conversationId: 'ch_a' }],
        ...(opened && result !== true ? [['calls.end', { callId: 'call_x' }]] : [])]);
    }
  }
});
