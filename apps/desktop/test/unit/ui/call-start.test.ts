// Calls v3 (src/ui/chat/call/call-start.ts), with scripted voices: Move call here moves and then starts like any call – the
// live voice stays live –, a microphone that fails on this device never ends the call, and a join leaves again only when it
// joined beside a holder.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinCall, moveCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { LiveFailed } from '../../../src/ui/chat/call/realtime-call.ts';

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
    live: async (_conversationId, _onEnd, _output, callId) => { done.push(`live ${callId}`); },
    realtime: async (_conversationId, _onEnd, _output, callId) => { done.push(`realtime ${callId}`); },
    realtimeOn: () => true,
    voice: async (_conversationId, callId) => { done.push(`voice ${callId ?? ''}`.trim()); return true; },
    miss: (_conversationId, miss, callId) => { done.push(`miss ${miss.why} ${callId}`); },
    error: () => undefined,
    ...over,
  };
  return { done, all };
}

const noMic = async () => { throw new LiveFailed('Permission denied', 'call_x'); };

test('move: the audio output is made in the tap, the call moves, then it starts like any call – the live voice stays', async () => {
  const { done, all } = deps();
  await moveCall('ch_a', 'call_x', all);
  assert.deepEqual(done, ['output', 'calls.start takeover', 'live call_x']);
});

test('move with realtime voice takes the same call', async () => {
  const { done, all } = deps({ engine: async () => null });
  await moveCall('ch_a', 'call_x', all);
  assert.deepEqual(done, ['output', 'calls.start takeover', 'realtime call_x']);
});

test('move with a microphone that fails here: the miss is said, the free voice tries, the call is never ended', async () => {
  const voice: TalkDeps['voice'] = async () => false; // the voice conversation shows its own error and says no
  const live = deps({ live: noMic, voice });
  await moveCall('ch_a', 'call_x', live.all);
  assert.deepEqual(live.done, ['output', 'calls.start takeover', 'miss Permission denied call_x']);
  const realtime = deps({ engine: async () => null, realtime: async () => { throw new Error('no microphone'); }, voice });
  await moveCall('ch_a', 'call_x', realtime.all);
  assert.deepEqual(realtime.done, ['output', 'calls.start takeover']);
});

test('a move the runtime refuses starts nothing', async () => {
  const { done, all } = deps({ call: (async () => { throw new Error('The call already ended.'); }) as TalkDeps['call'] });
  await assert.rejects(moveCall('ch_a', 'call_x', all), /already ended/);
  assert.deepEqual(done, ['output']);
});

test('join: a device that cannot talk leaves again – never one that holds the call (a failed move tried again)', async () => {
  const cannot: TalkDeps['voice'] = async () => false;
  const beside = deps({ voice: cannot }, { joined: true });
  await joinCall('ch_a', 'call_x', beside.all);
  assert.deepEqual(beside.done, ['output', 'calls.start join', 'calls.end']);
  const holder = deps({ voice: cannot });
  await joinCall('ch_a', 'call_x', holder.all);
  assert.deepEqual(holder.done, ['output', 'calls.start join']);
});

// A group call with several agents: the device has no rule of its own – it follows what the runtime answers to calls.start.
const CODEX_LIVE = { engine: 'codex-live', transport: 'webrtc', offer: { id: 'codex-live' } };

test('join in a group: the runtime names ChatGPT Live and this device holds the audio → the live leg, not the voice conversation', async () => {
  const live = deps({}, { voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', live.all);
  assert.deepEqual(live.done, ['output', 'calls.start join', 'live call_x']);
});

test('join in a group: beside another device\'s voice, or with the free voice named, it stays in the voice conversation', async () => {
  const beside = deps({}, { joined: true, voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', beside.all);
  assert.deepEqual(beside.done, ['output', 'calls.start join', 'voice']);
  const free = deps({}, { voice: { engine: 'talker', transport: 'chat', offer: { id: 'talker' } } });
  await joinCall('ch_group_of_five', 'call_x', free.all);
  assert.deepEqual(free.done, ['output', 'calls.start join', 'voice']);
});

test('join in a group: a live leg that cannot connect says why and falls to the voice conversation, never silently', async () => {
  const miss = deps({ live: noMic }, { voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', miss.all);
  assert.deepEqual(miss.done, ['output', 'calls.start join', 'miss Permission denied call_x', 'voice call_x']);
});
