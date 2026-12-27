// 7.1.8: the person hangs up, or starts another call, while this device's start is still on its way (src/ui/chat/call/call-start.ts,
// start-turn.ts, realtime-call.ts startLive): the late answer opens no voice and no microphone, no other voice takes over, and a
// call the PC opened for that start ends there – unless a newer start of the same chat is about to talk in it.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { startCall, joinCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { callMicrophone } from '../../../src/ui/chat/call/call-sound.ts';
import { realtimeChat, startLive, startRealtime, stopRealtime, type RealtimeDeps } from '../../../src/ui/chat/call/realtime-call.ts';
import { voiceSessions } from '../../../src/ui/lib/shell-state.ts';
import { inTurn, startingChat, startOnce } from '../../../src/ui/chat/call/start-turn.ts';
import { LOST_TEXT, RpcError } from '../../../src/ui/lib/rpc-error.ts';

const CHAT = 'ch_hangup0001';
const NEXT = 'ch_hangup0002';
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

afterEach(async () => { stopRealtime(); await flush(); });

/** This device with the real live start: each calls.start waits in `starts` until the test answers it (`now`: answered at once). */
function device(over: Partial<TalkDeps> = {}, now = false) {
  const done: string[] = [];
  const starts: Array<{ chat: string; there: boolean; answer: (callId: string, more?: object) => void; refuse: (error: Error) => void }> = [];
  const call = (async (method: string, params: { conversationId?: string; callId?: string; there?: boolean; dropped?: boolean }) => {
    if (method === 'calls.end') { done.push(`end ${params.callId}${params.dropped ? ' (nobody hung up)' : ''}`); return { ok: true }; }
    if (method === 'calls.decline') { done.push(`decline ${params.callId}`); return { ok: true }; }
    if (method !== 'calls.start') return { sdp: 'v=0' };
    done.push(`start ${params.conversationId}`);
    if (now) return { callId: params.callId };
    return new Promise((resolve, reject) => {
      starts.push({
        chat: params.conversationId!, there: params.there === true, refuse: reject,
        answer: (callId, more) => resolve({ callId, holder: 'device:dev_ben', voice: { engine: 'codex-live', transport: 'webrtc' }, ...more }),
      });
    });
  }) as unknown as TalkDeps['call'];
  const media = () => {
    const track = { kind: 'audio', enabled: true, stop: () => undefined };
    const peer = {
      localDescription: null as { sdp: string } | null, iceGatheringState: 'complete', connectionState: 'new',
      addTrack: () => ({ track, replaceTrack: async () => undefined }), getSenders: () => [],
      createDataChannel: () => ({ readyState: 'open', send: () => undefined, close: () => undefined }),
      createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
      async setLocalDescription() { this.localDescription = { sdp: 'v=0' }; },
      setRemoteDescription: async () => undefined, getStats: async () => [], close: () => undefined,
    };
    return {
      call, on: () => () => undefined, peer: () => peer as unknown as LegPeer,
      mic: async () => { done.push('microphone'); return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream; },
      audio: () => ({ srcObject: null, volume: 1, muted: false, autoplay: false, play: async () => undefined, pause: () => undefined }) as unknown as LegAudio,
      meter: () => () => 0, calls: () => [], watchCalls: () => () => undefined, now: () => 1, every: () => () => undefined, wait: async () => undefined,
    } as unknown as MediaLegDeps;
  };
  const deps: TalkDeps = {
    call,
    prepare: () => null,
    discard: () => undefined,
    engine: async () => ({ engine: 'codex-live' }),
    live: (conversationId, onEnd, output, callId, there) => startLive(conversationId, onEnd, output, callId, media(), there),
    realtime: async () => { throw new Error('no realtime model'); },
    realtimeOn: () => false,
    voice: async (_conversationId, callId) => { done.push(`voice ${callId ?? ''}`.trim()); return true; },
    microphone: async () => ({ close: () => undefined }),
    miss: () => undefined,
    error: () => undefined,
    move: async () => true,
    pause: async () => undefined,
    ...over,
  };
  return { deps, done, starts };
}

test('2.1.255: a pending End on the page or from the notice tells the phone which call was cancelled before it goes off', async (t) => {
  const events: string[] = [];
  adoptPort({ postMessage: (data: string) => {
    const message = JSON.parse(data);
    if (message.t === 'call.hungUp') events.push(startingChat.peek() === message.chat ? message.chat : 'too late');
  }, close: () => undefined } as unknown as MessagePort);
  t.after(resetNativePort);
  for (const where of [CHAT, undefined]) {
    const d = device();
    const talk = startCall(CHAT, undefined, d.deps);
    await flush();
    stopRealtime(NEXT);
    assert.deepEqual(events, [], 'not the chat this start belongs to');
    stopRealtime(where);
    d.starts[0]!.answer('call_1');
    await talk;
    assert.deepEqual(events.splice(0), [CHAT], 'the bubble must not try this one again');
    assert.deepEqual(events, []);
  }
  stopRealtime();
  assert.deepEqual(events, [], 'not a hang-up without a call');
});

test('2.1.255: End in the notice names every pending voice once, even when a newer chat is starting', async (t) => {
  const events: string[] = [];
  adoptPort({ postMessage: (data: string) => {
    const message = JSON.parse(data);
    if (message.t === 'call.hungUp') events.push(startingChat.peek() === NEXT ? message.chat : 'too late');
  }, close: () => undefined } as unknown as MessagePort);
  t.after(() => { resetNativePort(); voiceSessions.value = []; });
  voiceSessions.value = [{ id: 'a', conversationId: CHAT, phase: 'starting' }, { id: 'b', conversationId: NEXT, phase: 'starting' }];
  await inTurn(NEXT, async (still) => {
    stopRealtime(CHAT);
    assert.deepEqual(events.splice(0), [CHAT], 'End on just one chat');
    assert.ok(still());
    stopRealtime();
    assert.deepEqual(events.sort(), [CHAT, NEXT]);
    assert.ok(!still());
  });
});

test('hung up while the PC still opens the call: its late answer opens no voice and no microphone, and the call ends on the PC', async () => {
  const d = device();
  const talk = startCall(CHAT, undefined, d.deps);
  await flush();
  stopRealtime(CHAT); // nothing is shown yet: Hang up names the chat
  d.starts[0]!.answer('call_1');
  await talk;
  assert.equal(realtimeChat.peek(), null);
  assert.deepEqual(d.done, [`start ${CHAT}`, 'end call_1']);
});

test('hung up while the PC still opens the call, and the start then fails: no other voice opens the microphone', async () => {
  const d = device();
  const talk = startCall(CHAT, undefined, d.deps);
  await flush();
  stopRealtime();
  d.starts[0]!.refuse(new Error('No voice now.'));
  await talk;
  assert.deepEqual(d.done, [`start ${CHAT}`]);
});

test('hung up before the PC is asked for the call: it is not asked', async () => {
  let known: (engine: { engine: 'codex-live' }) => void = () => undefined;
  const d = device({ engine: () => new Promise((resolve) => { known = resolve; }) });
  const talk = startCall(CHAT, undefined, d.deps);
  stopRealtime();
  known({ engine: 'codex-live' });
  await flush();
  assert.deepEqual(d.done, []);
  await talk;
});

test('hung up between two asks of an answered ring: no further ask and no voice; the ring nobody took is declined, so its card does not come back (7.1.9)', async () => {
  let paused: () => void = () => undefined;
  const d = device({ pause: () => new Promise<void>((resolve) => { paused = resolve; }) });
  const talk = startCall(CHAT, 'call_ring', d.deps, true);
  await flush();
  d.starts[0]!.refuse(new Error(LOST_TEXT));
  await flush();
  stopRealtime();
  paused();
  await flush();
  await talk;
  await flush();
  assert.deepEqual(d.done, [`start ${CHAT}`, 'decline call_ring', 'end call_ring'], 'the lost ask may have taken it: it is left too');
});

test('another chat\'s call is started meanwhile: only that one talks, the first call ends on the PC', async () => {
  const d = device();
  const first = startCall(CHAT, undefined, d.deps);
  await flush();
  const second = startCall(NEXT, undefined, d.deps);
  await flush();
  d.starts[1]!.answer('call_2');
  await second;
  d.starts[0]!.answer('call_1');
  await first;
  assert.equal(realtimeChat.peek(), NEXT);
  assert.deepEqual(d.done, [`start ${CHAT}`, `start ${NEXT}`, 'microphone', 'end call_1']);
});

test('7.1.19: a newer start in the same chat overtakes one and then finds no voice: the call the first one opened is left, as one nobody hung up', async () => {
  const d = device({ voice: async () => false });
  const first = startCall(CHAT, undefined, d.deps);
  await flush();
  const second = startCall(CHAT, undefined, d.deps).catch(() => undefined);
  await flush();
  d.starts[1]!.refuse(new Error('no voice free'));
  await second;
  d.starts[0]!.answer('call_1');
  await first;
  await flush();
  assert.equal(realtimeChat.peek(), null);
  assert.deepEqual(d.done, [`start ${CHAT}`, `start ${CHAT}`, 'end call_1 (nobody hung up)']);
});

test('hung up and started again in the same chat: the first start\'s late answer leaves the call to the second, which talks in it', async () => {
  const d = device();
  const first = startCall(CHAT, undefined, d.deps);
  await flush();
  stopRealtime(CHAT);
  const second = startCall(CHAT, undefined, d.deps);
  await flush();
  d.starts[0]!.answer('call_1');
  await first;
  assert.equal(realtimeChat.peek(), null, 'the first one shows no voice');
  d.starts[1]!.answer('call_1');
  await second;
  assert.equal(realtimeChat.peek(), CHAT);
  assert.deepEqual(d.done, [`start ${CHAT}`, `start ${CHAT}`, 'microphone']);
});

test('Hang up in another chat leaves a start alone', async () => {
  const d = device();
  const talk = startCall(CHAT, undefined, d.deps);
  await flush();
  stopRealtime(NEXT);
  d.starts[0]!.answer('call_1');
  await talk;
  assert.equal(realtimeChat.peek(), CHAT);
});

test('a call runs in one chat and another chat\'s start is on its way: Hang up in the first, still shown, leaves that start alone', async () => {
  for (const engineLate of [false, true]) {
    let known: () => void = () => undefined;
    let asks = 0;
    const engine = { engine: 'codex-live' as const };
    const d = device({ engine: () => (engineLate && asks++ ? new Promise((resolve) => { known = () => resolve(engine); }) : Promise.resolve(engine)) });
    const first = startCall(CHAT, undefined, d.deps);
    await flush();
    d.starts[0]!.answer('call_1');
    await first;
    const second = startCall(NEXT, undefined, d.deps);
    await flush();
    assert.equal(realtimeChat.peek(), CHAT, 'the first chat is shown until the second one talks');
    stopRealtime(CHAT);
    known();
    await flush();
    d.starts[1]!.answer('call_2');
    await second;
    assert.equal(realtimeChat.peek(), NEXT);
    assert.deepEqual(d.done, [`start ${CHAT}`, 'microphone', 'end call_1', `start ${NEXT}`, 'microphone']);
    stopRealtime();
  }
});

test('Call, Hang up and Call again at once in one chat: the second one talks, though the first has not settled', async () => {
  const d = device();
  const ask = () => startOnce(CHAT, () => startCall(CHAT, undefined, d.deps));
  const first = ask();
  await flush();
  stopRealtime(CHAT);
  const second = ask();
  await flush();
  assert.equal(d.starts.length, 2, 'the call asked for after Hang up starts');
  await ask(); // the phone's bubble asks again: one start at a time still
  d.starts[0]!.answer('call_1');
  await first;
  await ask(); // the first one's end does not free the chat while the second is on its way
  d.starts[1]!.answer('call_1');
  await second;
  assert.equal(realtimeChat.peek(), CHAT);
  assert.deepEqual(d.done, [`start ${CHAT}`, `start ${CHAT}`, 'microphone']);
});

test('realtime voice hung up while the microphone opens: that microphone closes again', async () => {
  let give: () => void = () => undefined;
  let closed = 0;
  const deps = {
    call: async (method: string) => (method === 'calls.realtimeOpen' ? { sessionId: 'rts_1' } : { ok: true }),
    openMicrophone: () => new Promise((resolve) => { give = () => resolve({ stream: { id: 'mic' }, close: () => { closed++; } }); }),
    newOutput: () => ({ currentTime: 0, close: async () => undefined, createMediaStreamDestination: () => { throw new Error('none'); } }),
  } as unknown as RealtimeDeps;
  const start = startRealtime(CHAT, () => undefined, deps);
  await flush();
  stopRealtime(CHAT);
  give();
  await start;
  assert.equal(closed, 1);
  assert.equal(callMicrophone.peek(), null);
});

test('hung up while the PC that rang takes the answer for the voice conversation: no conversation starts, the taken call ends', async () => {
  const d = device({ engine: async () => null });
  const talk = startCall(CHAT, 'call_ring', d.deps, true);
  await flush();
  stopRealtime(CHAT);
  d.starts[0]!.answer('call_ring');
  await talk;
  assert.deepEqual(d.done, [`start ${CHAT}`, 'end call_ring']);
});

test('hung up while a join is asked for: nothing talks, and this device leaves the call again', async () => {
  for (const more of [{}, { joined: true }]) {
    const d = device();
    const join = joinCall(CHAT, 'call_room', d.deps);
    await flush();
    stopRealtime(CHAT);
    d.starts[0]!.answer('call_room', more);
    await flush();
    d.starts[1]?.answer('call_room');
    await join;
    assert.equal(realtimeChat.peek(), null);
    assert.deepEqual(d.done, [`start ${CHAT}`, 'end call_room']);
  }
});

test('the live voice fails and the person hangs up while the voice conversation starts: the call it opened ends on the PC', async () => {
  const d = device({ voice: async () => { stopRealtime(CHAT); return false; } }); // hung up while the microphone was asked for
  const talk = startCall(CHAT, undefined, d.deps);
  await flush();
  d.starts[0]!.answer('call_1', { voice: { engine: 'gpt-realtime', transport: 'socket' } });
  await talk;
  assert.deepEqual(d.done, [`start ${CHAT}`, 'end call_1']);
});

// With the id the voice conversation would TAKE that call: from the device the person moved to meanwhile, or beside another person's
// device, where it would read that person's answers aloud. Without it calls.start finds this device's own call by itself.
test('realtime voice fails after the PC opened the call: hung up meanwhile, that call ends; else the voice conversation starts without taking it', async () => {
  for (const hungUp of [true, false]) {
    let refuse: (error: Error) => void = () => undefined;
    const d = device({ engine: async () => null, realtimeOn: () => true, realtime: () => new Promise((_resolve, reject) => { refuse = reject; }) });
    const talk = startCall(CHAT, undefined, d.deps);
    await flush();
    if (hungUp) stopRealtime(CHAT);
    refuse(new RpcError({ code: 'unavailable', message: 'provider down', details: { opened: 'call_1' } }));
    await talk;
    await flush();
    assert.deepEqual(d.done, [hungUp ? 'end call_1' : 'voice']);
  }
});

test('7.1.9: the answer to a taken ring got lost with the connection and the person hung up: the ring is declined, or the call left', async () => {
  const d = device();
  const talk = startCall(CHAT, 'call_ring', d.deps);
  await flush();
  stopRealtime(CHAT);
  d.starts[0]!.refuse(new RpcError({ code: 'unavailable', message: LOST_TEXT, retryable: true } as never));
  await talk;
  await flush();
  assert.deepEqual(d.done, [`start ${CHAT}`, 'decline call_ring', 'end call_ring']);
});

test('7.1.9: the answer to a join got lost with the connection and the person hung up: this device leaves the call', async () => {
  const d = device();
  const joining = joinCall(CHAT, 'call_run', d.deps);
  await flush();
  stopRealtime(CHAT);
  d.starts[0]!.refuse(new RpcError({ code: 'unavailable', message: LOST_TEXT, retryable: true } as never));
  await joining;
  await flush();
  assert.deepEqual(d.done, [`start ${CHAT}`, 'end call_run']);
});

test('7.1.16: hung up while a Join still opens its microphone: it is closed again, and the PC is asked for nothing', async () => {
  let opens: (microphone: { close(): void }) => void = () => undefined;
  const d = device({ microphone: () => new Promise((resolve) => { opens = resolve; }) });
  const joining = joinCall(CHAT, 'call_run', d.deps);
  await flush();
  assert.deepEqual(d.done, [], 'nothing is asked before it is open');
  stopRealtime(CHAT);
  opens({ close: () => { d.done.push('closed'); } });
  await flush();
  for (const asked of d.starts) asked.answer('call_run'); // none; a start asked all the same fails below instead of waiting for ever
  await joining;
  await flush();
  assert.deepEqual(d.done, ['closed']);
});

test('7.1.9: a join the PC answered, hung up before this device knows its voice: the call is left', async () => {
  let known: (engine: { engine: 'codex-live' }) => void = () => undefined;
  const d = device({ engine: () => new Promise((resolve) => { known = resolve; }) });
  const joining = joinCall(CHAT, 'call_run', d.deps);
  await flush();
  d.starts[0]!.answer('call_run');
  await flush();
  stopRealtime(CHAT);
  known({ engine: 'codex-live' });
  await joining;
  await flush();
  assert.deepEqual(d.done, [`start ${CHAT}`, 'end call_run']);
});
