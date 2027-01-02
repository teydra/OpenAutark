// Calls v3 / 3.1.182 (src/ui/chat/call/call-start.ts), with scripted voices: Join is the one way in – a join that holds the
// call (the person's own call came here) starts like any call – the live voice stays live –, a microphone that fails on this
// device never ends the call, and a join leaves again only when it joined beside a holder. 7.1.6: a live voice whose PC is
// gone says so and starts no other voice.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALL_ENDED, TAKEN_OVER } from '../../../src/shared/model/call.ts';
import { VOICE_LEFT } from '../../../src/shared/model/call-voice-keys.ts';
import { CALL_LOST, ON_OTHER_DEVICE } from '../../../src/shared/voice/conversation-parts.ts';
import { goLive, joinCall, startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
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
    voice: async (_conversationId, callId, goesOn) => { done.push(['voice', callId, goesOn && 'goes on'].filter(Boolean).join(' ')); return true; },
    microphone: async () => ({ close: () => undefined }),
    miss: (_conversationId, miss, callId) => { done.push(`miss ${miss.why} ${callId}`); },
    error: () => undefined,
    move: async () => true,
    pause: async () => undefined,
    ...over,
  };
  return { done, all };
}

const noMic = async () => { throw new LiveFailed('Permission denied', 'call_x'); };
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

test('a join that holds the call with a microphone that fails here: the miss is said, the free voice tries, the call is never ended', async () => {
  const voice: TalkDeps['voice'] = async () => false; // the voice conversation shows its own error and says no
  const live = deps({ live: noMic, voice }, { voice: CODEX_LIVE });
  await joinCall('ch_a', 'call_x', live.all);
  assert.deepEqual(live.done, ['output', 'calls.start', 'miss Permission denied call_x']);
  const realtime = deps({ engine: async () => null, realtime: async () => { throw new Error('no microphone'); }, voice }, { voice: REALTIME });
  await joinCall('ch_a', 'call_x', realtime.all);
  assert.deepEqual(realtime.done, ['output', 'calls.start']);
});

test('7.1.6: a live voice that ends by itself goes on in the voice conversation – one whose PC is gone says so and opens no microphone again', async () => {
  const after = async (reason: string | undefined) => {
    const said: string[] = [];
    let end: (reason?: string) => void = () => undefined;
    const { done, all } = deps({ live: async (_conversationId, onEnd) => { end = onEnd; }, error: (error, title, stays) => { said.push(`${title}: ${(error as Error).message}${stays ? ' (stays)' : ''}`); } }, { voice: CODEX_LIVE });
    await joinCall('ch_a', 'call_x', all);
    end(reason);
    return [...said, ...done.slice(2)];
  };
  assert.deepEqual(await after('The voice is gone.'), ['Live voice ended: The voice is gone.', 'voice goes on']);
  assert.deepEqual(await after(CALL_LOST), [`Call ended: ${CALL_LOST} (stays)`]);
  assert.deepEqual(await after(TAKEN_OVER), []);
  assert.deepEqual(await after(undefined), []);
  assert.deepEqual(await after(VOICE_LEFT), ['voice goes on'], '2.1.211: the voice left a meeting by itself – nothing is shown, and this device stays in it');
});

test('2.1.211: a realtime voice that hung up ends quietly – no error, no new call; one that left a meeting goes on in the voice conversation', async () => {
  const after = async (reason: string) => {
    const said: string[] = [];
    let end: (reason?: string) => void = () => undefined;
    const { done, all } = deps({ engine: async () => null, realtime: async (_conversationId, onEnd) => { end = onEnd; }, error: (error) => { said.push((error as Error).message); } }, { voice: REALTIME });
    await joinCall('ch_a', 'call_x', all);
    end(reason);
    return [...said, ...done.slice(2)];
  };
  assert.deepEqual(await after(CALL_ENDED), []);
  assert.deepEqual(await after(VOICE_LEFT), ['voice goes on']);
  assert.deepEqual(await after('The voice is gone.'), ['The voice is gone.', 'voice goes on']);
});

test('a join the runtime refuses starts nothing', async () => {
  const { done, all } = deps({ call: (async () => { throw new Error('The call already ended.'); }) as TalkDeps['call'] });
  await assert.rejects(joinCall('ch_a', 'call_x', all), /already ended/);
  assert.deepEqual(done, ['output']);
});

/** A microphone that says when it opens and closes. */
const probe = (done: string[]): TalkDeps['microphone'] => async () => { done.push('microphone'); return { close: () => { done.push('closed'); } }; };

test('7.1.16: a Join opens the microphone before it asks for the sound, and closes it before the voice opens its own', async () => {
  const own = deps({}, { voice: CODEX_LIVE });
  await joinCall('ch_a', 'call_x', { ...own.all, microphone: probe(own.done) });
  assert.deepEqual(own.done, ['output', 'microphone', 'calls.start', 'closed', 'live call_x']);
  const beside = deps({}, { joined: true });
  await joinCall('ch_a', 'call_x', { ...beside.all, microphone: probe(beside.done) });
  assert.deepEqual(beside.done, ['output', 'microphone', 'calls.start', 'closed', 'voice']);
});

test('7.1.16: a Join on a device whose microphone does not open asks for nothing and says why', async () => {
  const { done, all } = deps({ discard: () => { done.push('no output'); }, microphone: async () => { throw new Error('No microphone here.'); } });
  await assert.rejects(joinCall('ch_a', 'call_x', all), /No microphone here/);
  assert.deepEqual(done, ['output', 'no output']);
});

test('7.1.16: a refused Join leaves no microphone open', async () => {
  const { done, all } = deps({ call: (async () => { throw new Error('The call already ended.'); }) as TalkDeps['call'] });
  await assert.rejects(joinCall('ch_a', 'call_x', { ...all, microphone: probe(done) }), /already ended/);
  assert.deepEqual(done, ['output', 'microphone', 'closed']);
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

test('join in a group: beside another device\'s voice it stays in the voice conversation', async () => {
  const beside = deps({}, { joined: true, voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', beside.all);
  assert.deepEqual(beside.done, ['output', 'calls.start', 'voice']);
});

test('7.1.11: Call that finds another device in the call does as Join does: no word of a voice that failed, and it leaves when it cannot talk', async () => {
  const live: TalkDeps['live'] = async () => { throw new LiveFailed('This device is in the call beside another one.', 'call_x', true); };
  const beside = deps({ live });
  await startCall('ch_a', undefined, beside.all);
  assert.deepEqual(beside.done, ['output', 'voice'], 'without the id of the call: with it, it reads out what the other device says');
  const mute = deps({ live, voice: async () => false });
  await startCall('ch_a', undefined, mute.all);
  assert.deepEqual(mute.done, ['output', 'calls.end']);
});

test('7.1.14: Call while the person\'s own other device has their sound opens no voice here: it says so, and this device stays in the call as it was', async () => {
  const said: string[] = [];
  const { done, all } = deps({
    live: async () => { throw new LiveFailed(ON_OTHER_DEVICE, 'call_x', true, true); },
    error: (error, title) => { said.push(`${title}: ${(error as Error).message}`); },
  });
  await startCall('ch_a', undefined, all);
  assert.deepEqual([done, said], [['output'], [`Conversation could not start: ${ON_OTHER_DEVICE}`]]);
});

test('7.1.16: Call without a call\'s id says that the live voice did not start once another voice talks – and nothing of it when none opens here', async () => {
  const engine: TalkDeps['engine'] = async () => ({ miss: { engine: 'codex-live', why: 'no live voice' } });
  const talks = deps({ engine, realtimeOn: () => false });
  await startCall('ch_a', undefined, talks.all);
  assert.deepEqual(talks.done, ['output', 'voice', 'miss no live voice undefined']);
  const elsewhere = deps({ engine, realtimeOn: () => false, voice: async () => false }); // the person's other device has their sound: the voice conversation said so
  await startCall('ch_a', undefined, elsewhere.all);
  assert.deepEqual(elsewhere.done, ['output']);
});

test('join in a group: a live leg that cannot connect says why and falls to the voice conversation, never silently', async () => {
  const miss = deps({ live: noMic }, { voice: CODEX_LIVE });
  await joinCall('ch_group_of_five', 'call_x', miss.all);
  assert.deepEqual(miss.done, ['output', 'calls.start', 'miss Permission denied call_x', 'voice call_x']);
});

// ---- the live voice takes over from the voice conversation (3.1.146)
const gives = (done: string[], callId: string | undefined = 'call_x') => () => { done.push('handed over'); return callId; };

test('3.1.146: the live voice takes the running call – the engine is asked first, no new call starts', async () => {
  const { done, all } = deps({ engine: async () => { done.push('engine'); return { engine: 'codex-live' }; } } as Partial<TalkDeps>);
  assert.equal(await goLive('ch_a', gives(done), all), true);
  assert.deepEqual(done, ['engine', 'output', 'handed over', 'live call_x']);
  const realtime = deps({ engine: async () => null });
  assert.equal(await goLive('ch_a', gives(realtime.done), realtime.all), true);
  assert.deepEqual(realtime.done, ['output', 'handed over', 'realtime call_x']);
});

test('3.1.146: with no live voice to be had the conversation is not touched; an engine nobody can ask is asked again later', async () => {
  const none = deps({ engine: async () => null, realtimeOn: () => false });
  assert.equal(await goLive('ch_a', gives(none.done), none.all), true);
  assert.deepEqual(none.done, []);
  const away = deps({ engine: async () => { throw new Error('The connection was lost.'); } });
  assert.equal(await goLive('ch_a', gives(away.done), away.all), false);
  assert.deepEqual(away.done, []);
});

test('3.1.146: a line under way keeps its voice – the sound that was made ready is given back', async () => {
  const { done, all } = deps({ discard: () => { done.push('no output'); } } as Partial<TalkDeps>);
  assert.equal(await goLive('ch_a', () => undefined, all), false);
  assert.deepEqual(done, ['output', 'no output']);
});

test('3.1.146: a live voice that does not start gives the call back to the voice conversation; when that fails too, this device leaves', async () => {
  const back = deps({ live: noMic });
  assert.equal(await goLive('ch_a', gives(back.done), back.all), true);
  assert.deepEqual(back.done.slice(0, 2), ['output', 'handed over']);
  assert.ok(back.done.some((line) => line.startsWith('voice call_x')), back.done.join(', '));
  assert.ok(!back.done.includes('calls.end'));
  const silent = deps({ live: noMic, voice: async () => false });
  assert.equal(await goLive('ch_a', gives(silent.done), silent.all), true);
  assert.equal(silent.done.at(-1), 'calls.end');
});
